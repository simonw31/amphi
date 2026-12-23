import { useEffect, useRef } from "react";

// Une fenêtre s'ouvre par-dessus les notes (palette, réglages, renommage…) : le clavier va dedans, et à la
// fermeture le curseur revient exactement où il était. Sans cela, on tapait dans le vide après Échap.

const NOTE = ".scroll .bn-editor, .side-pane .bn-editor, .scroll .page-title, .side-pane .page-title, .board-title";
let lastNote: HTMLElement | null = null;
document.addEventListener("focusin", (e) => {
  const el = e.target as HTMLElement | null;
  if (el?.matches?.(NOTE)) lastNote = el;
});

/** Le champ actif, ou la dernière note écrite si le focus est sur un bouton ou nulle part. */
function currentField(): HTMLElement | null {
  const active = document.activeElement as HTMLElement | null;
  if (active?.matches("input, textarea, select") || active?.isContentEditable) return active;
  return lastNote?.isConnected ? lastNote : null;
}

function giveBack(el: HTMLElement) {
  // Éditeur de notes : ProseMirror remet aussi la sélection (l'élément garde une référence à son éditeur).
  const view = (el as any).editor?.view;
  if (view?.dom === el && !view.isDestroyed) view.focus();
  else el.focus({ preventScroll: true });
}

/** `open` : au moins une fenêtre est ouverte. */
export function useOverlayFocus(open: boolean) {
  const origin = useRef<HTMLElement | null>(null);
  const was = useRef(false);
  // Pendant le rendu, avant que la fenêtre ne prenne le focus.
  if (open && !was.current) origin.current = currentField();
  was.current = open;

  useEffect(() => {
    if (!open) return;
    // Certaines fenêtres se chargent à la première ouverture : sans attendre, plus rien ne se tape dans la note derrière.
    const writing = document.activeElement as HTMLElement | null;
    if (writing?.matches(NOTE)) writing.blur();
    // La fenêtre n'a pas de champ à elle (réglages, historique) : le clavier quitte quand même la note.
    let tries = 0;
    let timer = window.setTimeout(function enter() {
      const active = document.activeElement;
      if (active && active !== document.body && active !== origin.current && !active.matches(NOTE)) return;
      const dialog = [...document.querySelectorAll<HTMLElement>(".overlay [role='dialog'], .np-panel, .ob")].pop();
      if (dialog) {
        dialog.tabIndex = -1;
        dialog.focus({ preventScroll: true });
      } else if (tries++ < 40) timer = window.setTimeout(enter, 50);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      window.setTimeout(() => {
        if (was.current) return;
        const active = document.activeElement;
        if (active && active !== document.body) return;
        const el = origin.current;
        if (el?.isConnected) giveBack(el);
      }, 0);
    };
  }, [open]);
}
