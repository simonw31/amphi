import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

/**
 * Défilement d'une conversation : un nouvel élément est amené à l'écran, puis la vue suit le texte qui s'écrit.
 * Dès qu'on remonte pour relire, elle ne bouge plus ; revenir en bas la fait suivre de nouveau.
 */
export function useFollow(scroller: RefObject<HTMLElement | null>, count: number, progress: string) {
  const follow = useRef(true);
  const first = useRef(true);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let last = el.scrollTop;
    const onScroll = () => {
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 40) follow.current = true;
      else if (el.scrollTop < last - 1) follow.current = false;
      last = el.scrollTop;
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [scroller]);

  // Arrivée : en bas sans animation ; nouvel élément : on glisse jusqu'à lui.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    follow.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: first.current ? "auto" : "smooth" });
    first.current = false;
  }, [scroller, count]);

  const seen = useRef(progress);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (seen.current === progress) return;
    seen.current = progress;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [scroller, progress]);
}
