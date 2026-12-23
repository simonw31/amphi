import { useCallback, useEffect, useRef, useState } from "react";
import { call } from "./bridge";
import { CourseModel } from "./prediction";
import { caretPoint } from "./SmoothCaret";

const models = new Map<string, { model: CourseModel; at: number }>();

/** Une seule suggestion visible dans toute l'app (écran divisé compris). */
let hideOther: (() => void) | null = null;

/** Modèle du cours (notes de la page parente et de ses sous-pages, plus un peu de toutes les notes), mis en cache 2 min. */
async function modelFor(rootId: string): Promise<CourseModel> {
  const cached = models.get(rootId);
  if (cached && Date.now() - cached.at < 600_000) return cached.model;
  const [course, all] = await Promise.all([call<string>("corpus", { rootId }), call<string>("corpus", {})]);
  const model = new CourseModel();
  // Le vocabulaire du cours compte double.
  await model.learnGently(course, 2);
  await model.learnGently(all);
  models.set(rootId, { model, at: Date.now() });
  return model;
}

/** Où dessiner la suggestion, et avec quelle police : celle du texte au curseur (titre, gras, feuille réduite…). */
type Spot = { x: number; mid: number; font: { fontFamily: string; fontSize: string; fontWeight: string; fontStyle: string; letterSpacing: string } };

let measure: CanvasRenderingContext2D | null = null;
function widthOf(text: string, { fontStyle, fontWeight, fontSize, fontFamily }: Spot["font"]): number {
  measure ??= document.createElement("canvas").getContext("2d");
  if (!measure) return 0;
  measure.font = `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`;
  return measure.measureText(text).width;
}

/** Texte du bloc avant le curseur, si l'on peut y suggérer une suite ; `spot` mesure la place (plus coûteux, à la demande). */
function textBeforeCaret(root: HTMLElement | null): { text: string; spot(suggestion: string): Spot | null } | null {
  const selection = window.getSelection();
  if (!selection?.rangeCount || !selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const node = range.startContainer;
  const element = node instanceof Element ? node : node.parentElement;
  const inline = element?.closest(".bn-inline-content");
  if (!inline || !root?.contains(inline) || element?.closest('[data-content-type="codeBlock"]')) return null;
  // Menu « / » ou « @ » ouvert : Tab et Entrée lui appartiennent.
  if (document.querySelector(".bn-suggestion-menu")) return null;
  // Rien après le curseur dans le bloc : on ne suggère qu'en fin de ligne.
  const after = document.createRange();
  after.setStart(range.endContainer, range.endOffset);
  after.setEnd(inline, inline.childNodes.length);
  if (after.toString().trim()) return null;
  const before = document.createRange();
  before.setStart(inline, 0);
  before.setEnd(range.startContainer, range.startOffset);
  return {
    text: before.toString(),
    spot: (suggestion) => {
      const at = caretPoint(range, inline);
      if (!at) return null;
      // Le fantôme est posé hors de la page : il faut la taille réelle, zoom de la feuille compris.
      const page = inline.closest<HTMLElement>(".page");
      const zoom = page?.offsetWidth ? page.getBoundingClientRect().width / page.offsetWidth : 1;
      // Dans du gras, l'élément qui porte le style est autour du caractère précédent, pas du bloc.
      const style = getComputedStyle(node.nodeType === Node.TEXT_NODE ? node.parentElement! : inline);
      const px = (value: string) => `${(parseFloat(value) || 0) * zoom}px`;
      const font = { fontFamily: style.fontFamily, fontSize: px(style.fontSize), fontWeight: style.fontWeight, fontStyle: style.fontStyle, letterSpacing: px(style.letterSpacing) };
      // Pas la place jusqu'au bord du texte : une suggestion qui déborde sur la marge ou le volet voisin gêne plus qu'elle n'aide.
      const right = (inline.closest(".bn-block-content") ?? inline).getBoundingClientRect().right;
      return at.x + widthOf(suggestion, font) <= right ? { x: at.x, mid: at.mid, font } : null;
    },
  };
}

/**
 * Texte fantôme de prédiction. Renvoie `accept()` (à appeler sur Tab) : vrai si une suggestion a été insérée.
 */
export function useGhost(rootId: string, enabled: boolean, insert: (text: string) => void, container: () => HTMLElement | null) {
  const [ghost, setGhost] = useState<({ text: string } & Spot) | null>(null);
  const model = useRef<CourseModel | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const composing = useRef(false);

  useEffect(() => {
    model.current = null;
    if (!enabled) return;
    let alive = true;
    modelFor(rootId).then((m) => alive && (model.current = m));
    return () => {
      alive = false;
    };
  }, [rootId, enabled]);

  const update = useCallback(() => {
    window.clearTimeout(timer.current);
    setGhost(null);
    if (!enabled) return;
    // Seulement quand on marque une pause : pendant la frappe, rien ne clignote ni ne se superpose.
    timer.current = window.setTimeout(() => {
      // Accent ou caractère composé en cours : le texte n'est pas encore définitif.
      if (composing.current) return;
      const at = textBeforeCaret(container());
      const suggestion = at && model.current?.suggest(at.text);
      const spot = suggestion && at.spot(suggestion);
      if (!spot) return setGhost(null);
      hideOther?.();
      hideOther = () => setGhost(null);
      setGhost({ text: suggestion, ...spot });
    }, 380);
  }, [enabled]);

  useEffect(() => {
    const hide = () => setGhost(null);
    // Toute touche efface la suggestion tout de suite (Tab est traité avant, par l'éditeur).
    const onKey = (e: KeyboardEvent) => e.key !== "Tab" && e.key !== "Shift" && setGhost(null);
    const onCompose = (e: Event) => void (composing.current = e.type === "compositionstart");
    document.addEventListener("compositionstart", onCompose, true);
    document.addEventListener("compositionend", onCompose, true);
    document.addEventListener("compositionend", update);
    window.addEventListener("resize", hide);
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("selectionchange", update);
    document.addEventListener("scroll", hide, true);
    window.addEventListener("blur", hide);
    document.addEventListener("focusout", hide);
    return () => {
      document.removeEventListener("compositionstart", onCompose, true);
      document.removeEventListener("compositionend", onCompose, true);
      document.removeEventListener("compositionend", update);
      window.removeEventListener("resize", hide);
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("selectionchange", update);
      document.removeEventListener("scroll", hide, true);
      window.removeEventListener("blur", hide);
      document.removeEventListener("focusout", hide);
      window.clearTimeout(timer.current);
    };
  }, [update]);

  const accept = useCallback(() => {
    if (!ghost) return false;
    insert(ghost.text);
    setGhost(null);
    return true;
  }, [ghost, insert]);

  const element = ghost ? (
    <span className="ghost-text" style={{ left: ghost.x, top: ghost.mid, ...ghost.font }} aria-hidden>
      {ghost.text}
      <kbd>⇥</kbd>
    </span>
  ) : null;

  return { accept, dismiss: () => setGhost(null), element, visible: Boolean(ghost) };
}
