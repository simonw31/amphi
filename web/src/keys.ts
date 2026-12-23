import { useRef, type MouseEvent as ReactMouseEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";

/**
 * Touche qui appartient à une saisie composée (accent, clavier d'une autre langue) : ↵ et Échap la valident ou
 * l'annulent, et ne doivent rien déclencher d'autre. WebKit envoie ↵ après la fin de la composition, avec le code 229.
 */
export function composing(e: KeyboardEvent | ReactKeyboardEvent) {
  const native = "nativeEvent" in e ? e.nativeEvent : e;
  return native.isComposing || native.keyCode === 229;
}

/** Vrai si la frappe vise un champ de saisie ou une fenêtre ouverte par-dessus : pas un raccourci de l'écran. */
export function typingElsewhere(e: KeyboardEvent, layers = ".overlay, .palette-backdrop, .np-backdrop, .context-menu, .ob") {
  const target = e.target as HTMLElement | null;
  if (e.defaultPrevented || composing(e)) return true;
  if (target?.isContentEditable || target?.closest?.("input:not([type='checkbox']), textarea, select, [contenteditable='true']")) return true;
  return Boolean(document.querySelector(layers));
}

/**
 * Survol réel. Quand une liste s'ouvre ou défile sous une souris immobile, le navigateur envoie quand même des
 * survols : la sélection sauterait alors sous le pointeur au lieu de suivre les flèches.
 */
export function useRealHover() {
  const last = useRef<{ x: number; y: number } | null>(null);
  return (e: ReactMouseEvent) => {
    const before = last.current;
    last.current = { x: e.screenX, y: e.screenY };
    return Boolean(before && (before.x !== e.screenX || before.y !== e.screenY));
  };
}
