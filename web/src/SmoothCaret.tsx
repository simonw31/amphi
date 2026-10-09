import { useEffect, useRef } from "react";

/**
 * Curseur de texte de l'éditeur : un trait fin qui glisse d'une position à l'autre
 * et clignote doucement au repos (le curseur natif de WebKit est masqué dans .bn-editor).
 */
export function SmoothCaret() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const caret = ref.current;
    if (!caret) return;
    document.documentElement.classList.add("smooth-caret");
    let pending = false;
    let rest = 0;
    let shown = false;

    const hide = () => {
      if (!shown) return;
      shown = false;
      caret.classList.remove("on", "rest");
    };

    const lineBox = (node: Node | null) => {
      const el = node instanceof Element ? node : node?.parentElement;
      return el?.closest(".bn-inline-content, td, th, pre, code") ?? el;
    };

    const place = () => {
      pending = false;
      const sel = document.getSelection();
      const active = document.activeElement as HTMLElement | null;
      const editor = active?.closest?.(".bn-editor");
      if (!sel || !sel.rangeCount || !sel.isCollapsed || !editor || !editor.contains(sel.anchorNode) || !document.hasFocus()) return hide();

      const box = lineBox(sel.anchorNode);
      if (!box) return hide();
      const style = getComputedStyle(box);
      const size = parseFloat(style.fontSize) || 16;
      const height = Math.round(size * 1.18);

      let x: number;
      let mid: number;
      const rect = [...sel.getRangeAt(0).getClientRects()].find((r) => r.height > 0);
      if (rect) {
        x = rect.left;
        mid = rect.top + rect.height / 2;
      } else {
        // Ligne vide : début de la zone de texte, au milieu de la première ligne.
        const r = box.getBoundingClientRect();
        const line = parseFloat(style.lineHeight) || size * 1.5;
        x = r.left + parseFloat(style.paddingLeft || "0");
        mid = r.top + parseFloat(style.paddingTop || "0") + line / 2;
      }

      // Hors de la zone visible (sous la barre du haut, par exemple) : rien à montrer.
      const view = editor.closest(".scroll, .side-pane, .split-pane")?.getBoundingClientRect() ?? document.body.getBoundingClientRect();
      if (mid < view.top + 4 || mid > view.bottom - 4) return hide();

      const first = !shown;
      shown = true;
      caret.style.height = `${height}px`;
      caret.classList.toggle("instant", first);
      caret.style.transform = `translate3d(${Math.round(x * 2) / 2 - 1}px, ${Math.round(mid - height / 2)}px, 0)`;
      caret.classList.add("on");
      // Pendant la frappe le trait reste plein ; il se met à clignoter après une courte pause.
      caret.classList.remove("rest");
      window.clearTimeout(rest);
      rest = window.setTimeout(() => caret.classList.add("rest"), 550);
    };

    // Calculé juste après la mise à jour du texte (micro-tâche), sans attendre l'image suivante.
    const schedule = () => {
      if (pending) return;
      pending = true;
      queueMicrotask(place);
    };

    document.addEventListener("selectionchange", schedule);
    document.addEventListener("input", schedule, true);
    document.addEventListener("scroll", schedule, { capture: true, passive: true });
    document.addEventListener("focusin", schedule);
    document.addEventListener("focusout", schedule);
    document.addEventListener("mouseup", schedule);
    window.addEventListener("resize", schedule);
    window.addEventListener("blur", hide);
    window.addEventListener("focus", schedule);
    return () => {
      window.clearTimeout(rest);
      document.documentElement.classList.remove("smooth-caret");
      document.removeEventListener("selectionchange", schedule);
      document.removeEventListener("input", schedule, true);
      document.removeEventListener("scroll", schedule, { capture: true });
      document.removeEventListener("focusin", schedule);
      document.removeEventListener("focusout", schedule);
      document.removeEventListener("mouseup", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("blur", hide);
      window.removeEventListener("focus", schedule);
    };
  }, []);

  return <div className="smooth-caret-bar" ref={ref} aria-hidden />;
}
