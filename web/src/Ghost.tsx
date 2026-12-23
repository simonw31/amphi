import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { call } from "./bridge";
import { CourseModel } from "./prediction";
import { caretPoint } from "./SmoothCaret";

const models = new Map<string, { model: CourseModel; at: number }>();

/** Une seule suggestion visible dans toute l'app (écran divisé compris). */
let hideOther: (() => void) | null = null;

/** Modèle du cours (notes de la page parente et de ses sous-pages, plus un peu de toutes les notes), mis en cache 10 min. */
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

/** Menus et bulles qui s'ouvrent près du texte : tant qu'il y en a un, pas de suggestion (Tab et Entrée lui appartiennent aussi). */
const OPEN_LAYER =
  ".bn-suggestion-menu, .bn-grid-suggestion-menu, .bn-formatting-toolbar, .bn-link-toolbar, .bn-menu-dropdown, .bn-panel, .ai-menu, .context-menu, .dropdown, .overlay, .palette-backdrop";

/** Vrai si autre chose que la page est posé là où la suggestion s'affiche (fenêtre, carte d'IA, bouton, volet voisin…). */
function covered(box: DOMRect, editor: Element): boolean {
  const y = box.top + box.height / 2;
  return [box.left + 1, (box.left + box.right) / 2, box.right - 1].some((x) => {
    const top = document.elementFromPoint(x, y);
    return !top || !(editor.contains(top) || top.contains(editor));
  });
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
  // On n'écrit plus dans cette page (titre, palette, autre volet), ou un menu est ouvert : rien à suggérer.
  if (!root.contains(document.activeElement) || document.querySelector(OPEN_LAYER)) return null;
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
  const layer = useRef<HTMLSpanElement>(null);
  // Efface la suggestion et celle qui se préparait : elle ne revient qu'à la frappe ou au clic suivant.
  const hide = useCallback(() => {
    window.clearTimeout(timer.current);
    setGhost(null);
  }, []);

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
      hideOther = hide;
      setGhost({ text: suggestion, ...spot });
    }, 380);
  }, [enabled]);

  useEffect(() => {
    // Toute touche efface la suggestion tout de suite (Tab est traité avant, par l'éditeur).
    const onKey = (e: KeyboardEvent) => e.key !== "Tab" && e.key !== "Shift" && hide();
    const onCompose = (e: Event) => void (composing.current = e.type === "compositionstart");
    document.addEventListener("compositionstart", onCompose, true);
    document.addEventListener("compositionend", onCompose, true);
    document.addEventListener("compositionend", update);
    // La page qui défile pour suivre la frappe efface la suggestion affichée, pas celle qui se prépare.
    const onMove = () => setGhost(null);
    window.addEventListener("resize", onMove);
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("selectionchange", update);
    document.addEventListener("scroll", onMove, true);
    window.addEventListener("blur", hide);
    document.addEventListener("focusout", hide);
    return () => {
      document.removeEventListener("compositionstart", onCompose, true);
      document.removeEventListener("compositionend", onCompose, true);
      document.removeEventListener("compositionend", update);
      window.removeEventListener("resize", onMove);
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("selectionchange", update);
      document.removeEventListener("scroll", onMove, true);
      window.removeEventListener("blur", hide);
      document.removeEventListener("focusout", hide);
      hide();
    };
  }, [update, hide]);

  // Suggestion affichée : elle s'efface dès qu'un menu ou une bulle s'ouvre, ou que le texte bouge sous elle.
  // Vérifié avant le premier dessin, puis à chaque changement de la page (rien ne tourne sans suggestion).
  useLayoutEffect(() => {
    if (!ghost) return;
    const check = () => {
      const page = container();
      const spot = textBeforeCaret(page)?.spot(ghost.text);
      const editor = page?.querySelector(".bn-editor");
      const box = layer.current?.getBoundingClientRect();
      if (!spot || !editor || !box || Math.abs(spot.x - ghost.x) > 1 || Math.abs(spot.mid - ghost.mid) > 1 || covered(box, editor)) hide();
    };
    check();
    const changes = new MutationObserver(check);
    changes.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style"] });
    const sizes = new ResizeObserver(check);
    const page = container();
    if (page) sizes.observe(page);
    return () => {
      changes.disconnect();
      sizes.disconnect();
    };
  }, [ghost, hide]);

  const accept = useCallback(() => {
    if (!ghost) return false;
    insert(ghost.text);
    setGhost(null);
    return true;
  }, [ghost, insert]);

  // Posé hors de la page : dans une feuille réduite (« zoom »), sa position serait réduite une deuxième fois,
  // et il irait se dessiner sur un autre texte ou sur la barre latérale.
  const element = ghost
    ? createPortal(
        <span className="ghost-text" ref={layer} style={{ left: ghost.x, top: ghost.mid, ...ghost.font }} aria-hidden>
          {ghost.text}
          <kbd>⇥</kbd>
        </span>,
        document.body,
      )
    : null;

  return { accept, dismiss: hide, element, visible: Boolean(ghost) };
}
