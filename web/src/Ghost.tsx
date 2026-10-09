import { useCallback, useEffect, useRef, useState } from "react";
import { call } from "./bridge";
import { CourseModel } from "./prediction";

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
  model.learn(course);
  model.learn(course);
  model.learn(all);
  models.set(rootId, { model, at: Date.now() });
  return model;
}

function textBeforeCaret(root: HTMLElement | null): { text: string; rect: DOMRect } | null {
  const selection = window.getSelection();
  if (!selection?.rangeCount || !selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const node = range.startContainer;
  const element = node instanceof Element ? node : node.parentElement;
  const inline = element?.closest(".bn-inline-content");
  if (!inline || !root?.contains(inline) || element?.closest('[data-content-type="codeBlock"]')) return null;
  // Rien après le curseur dans le bloc : on ne suggère qu'en fin de ligne.
  const after = document.createRange();
  after.setStart(range.endContainer, range.endOffset);
  after.setEnd(inline, inline.childNodes.length);
  if (after.toString().trim()) return null;
  const before = document.createRange();
  before.setStart(inline, 0);
  before.setEnd(range.startContainer, range.startOffset);
  let rect = range.getBoundingClientRect();
  if (!rect.height) rect = inline.getBoundingClientRect();
  return { text: before.toString(), rect };
}

/**
 * Texte fantôme de prédiction. Renvoie `accept()` (à appeler sur Tab) : vrai si une suggestion a été insérée.
 */
export function useGhost(rootId: string, enabled: boolean, insert: (text: string) => void, container: () => HTMLElement | null) {
  const [ghost, setGhost] = useState<{ text: string; x: number; y: number; h: number } | null>(null);
  const model = useRef<CourseModel | null>(null);
  const timer = useRef<number | undefined>(undefined);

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
      const at = textBeforeCaret(container());
      const suggestion = at && model.current?.suggest(at.text);
      if (!at || !suggestion || !at.rect.height) return setGhost(null);
      hideOther?.();
      hideOther = () => setGhost(null);
      setGhost({ text: suggestion, x: at.rect.right, y: at.rect.top, h: at.rect.height });
    }, 380);
  }, [enabled]);

  useEffect(() => {
    const hide = () => setGhost(null);
    // Toute touche efface la suggestion tout de suite (Tab est traité avant, par l'éditeur).
    const onKey = (e: KeyboardEvent) => e.key !== "Tab" && e.key !== "Shift" && setGhost(null);
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("selectionchange", update);
    document.addEventListener("scroll", hide, true);
    window.addEventListener("blur", hide);
    document.addEventListener("focusout", hide);
    return () => {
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
    <span className="ghost-text" style={{ left: ghost.x, top: ghost.y, lineHeight: `${ghost.h}px` }} aria-hidden>
      {ghost.text}
      <kbd>⇥</kbd>
    </span>
  ) : null;

  return { accept, dismiss: () => setGhost(null), element, visible: Boolean(ghost) };
}
