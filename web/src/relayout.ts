import { useEffect, useRef } from "react";

/**
 * Recalcule la position d'éléments posés par-dessus la page uniquement quand la mise en page change
 * (frappe, redimensionnement, défilement), regroupé sur une image. Rien ne tourne quand `active` est faux.
 */
export function useRelayout(
  container: HTMLElement | null,
  active: boolean,
  measure: () => void,
  options: { scroll?: boolean; key?: string } = {},
) {
  const latest = useRef(measure);
  latest.current = measure;

  useEffect(() => {
    if (!container || !active) return;
    let frame = 0;
    let fallback = 0;
    const run = () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(fallback);
      frame = 0;
      fallback = 0;
      latest.current();
    };
    // Sur l'image suivante ; si la fenêtre est cachée (pas d'images), une minuterie prend le relais.
    const schedule = () => {
      if (frame || fallback) return;
      frame = requestAnimationFrame(run);
      fallback = window.setTimeout(run, 150);
    };
    schedule();
    const resize = new ResizeObserver(schedule);
    resize.observe(container);
    const mutations = new MutationObserver(schedule);
    mutations.observe(container, { childList: true, subtree: true, characterData: true });
    window.addEventListener("resize", schedule);
    if (options.scroll) document.addEventListener("scroll", schedule, { capture: true, passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(fallback);
      resize.disconnect();
      mutations.disconnect();
      window.removeEventListener("resize", schedule);
      if (options.scroll) document.removeEventListener("scroll", schedule, { capture: true });
    };
  }, [container, active, options.scroll, options.key]);
}
