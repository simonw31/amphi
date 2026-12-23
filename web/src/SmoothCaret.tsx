import { useEffect, useRef } from "react";

/**
 * Curseur de texte de l'éditeur : un trait fin qui glisse d'une position à l'autre
 * et clignote doucement au repos (le curseur natif de WebKit est masqué dans .bn-editor).
 */
/** Rectangle d'un caractère du nœud texte, entre deux positions. */
function charRect(node: Text, from: number, to: number): DOMRect | null {
  const r = document.createRange();
  r.setStart(node, from);
  r.setEnd(node, to);
  const rects = [...r.getClientRects()].filter((x) => x.height > 0);
  return rects.length ? rects[rects.length - 1] : null;
}

/** Dernier nœud texte non vide dans un élément (pour se caler sur le caractère qui précède le curseur). */
function lastText(node: Node | null): Text | null {
  if (!node) return null;
  if (node.nodeType === Node.TEXT_NODE) return (node as Text).data.length ? (node as Text) : null;
  for (let child = node.lastChild; child; child = child.previousSibling) {
    const found = lastText(child);
    if (found) return found;
  }
  return null;
}

function firstText(node: Node | null): Text | null {
  if (!node) return null;
  if (node.nodeType === Node.TEXT_NODE) return (node as Text).data.length ? (node as Text) : null;
  for (let child = node.firstChild; child; child = child.nextSibling) {
    const found = firstText(child);
    if (found) return found;
  }
  return null;
}

/**
 * Où dessiner le curseur. WebKit ne donne pas toujours de rectangle pour une position vide
 * (juste après du gras, un lien, au début d'un nœud texte) : on se cale alors sur le caractère voisin.
 */
export function caretPoint(range: Range, box: Element): { x: number; mid: number } | null {
  const direct = [...range.getClientRects()].find((r) => r.height > 0);
  if (direct) return { x: direct.left, mid: direct.top + direct.height / 2 };

  const { startContainer: node, startOffset: offset } = range;
  // Caractère juste avant le curseur : son bord droit.
  let before: DOMRect | null = null;
  if (node.nodeType === Node.TEXT_NODE && offset > 0) before = charRect(node as Text, offset - 1, offset);
  else if (node.nodeType !== Node.TEXT_NODE && offset > 0) {
    const prev = node.childNodes[offset - 1];
    const text = lastText(prev);
    if (text) before = charRect(text, text.data.length - 1, text.data.length);
    else if (prev instanceof Element) before = prev.getBoundingClientRect();
  }
  if (before && before.height > 0) return { x: before.right, mid: before.top + before.height / 2 };

  // Sinon le caractère juste après : son bord gauche.
  let after: DOMRect | null = null;
  if (node.nodeType === Node.TEXT_NODE && offset < (node as Text).data.length) after = charRect(node as Text, offset, offset + 1);
  else if (node.nodeType !== Node.TEXT_NODE) {
    const text = firstText(node.childNodes[offset] ?? null);
    if (text) after = charRect(text, 0, 1);
  }
  if (after && after.height > 0) return { x: after.left, mid: after.top + after.height / 2 };

  // Ligne vraiment vide : début de la zone de texte, au milieu de la première ligne.
  if (box.textContent?.length) return null;
  const style = getComputedStyle(box);
  const r = box.getBoundingClientRect();
  const line = parseFloat(style.lineHeight) || (parseFloat(style.fontSize) || 16) * 1.5;
  return { x: r.left + parseFloat(style.paddingLeft || "0"), mid: r.top + parseFloat(style.paddingTop || "0") + line / 2 };
}

export function SmoothCaret() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const caret = ref.current;
    if (!caret) return;
    document.documentElement.classList.add("smooth-caret");
    let pending = false;
    let rest = 0;
    let shown = false;
    let keyboardUntil = 0;
    // `input` compte aussi : dictée, clavier emoji et accents en appui long n'envoient pas toujours de touche.
    const onKey = () => {
      keyboardUntil = performance.now() + 160;
    };

    // La page peut bouger sans que la sélection change (image chargée, bloc inséré plus haut, barre latérale animée,
    // retrait d'une puce, police, feuilles) : on suit la taille de la ligne, de la page et de la zone qui défile.
    // Le rappel arrive après la mise en page et avant le dessin : le trait ne prend pas une image de retard.
    let watched: Element[] = [];
    const layout = new ResizeObserver(() => !scrolling && place(true));
    const watch = (elements: (Element | null)[]) => {
      const next = elements.filter((el): el is Element => Boolean(el));
      if (next.length === watched.length && next.every((el, i) => el === watched[i])) return;
      layout.disconnect();
      watched = next;
      next.forEach((el) => layout.observe(el));
    };

    const hide = () => {
      if (!shown) return;
      shown = false;
      caret.classList.remove("on", "rest");
    };

    const lineBox = (node: Node | null) => {
      const el = node instanceof Element ? node : node?.parentElement;
      return el?.closest(".bn-inline-content, td, th, pre, code") ?? el;
    };

    /** `moved` : la page a bougé sous le curseur (ni frappe ni clic) ; le trait la suit sans glisser. */
    const place = (moved = false) => {
      pending = false;
      const sel = document.getSelection();
      const active = document.activeElement as HTMLElement | null;
      const editor = active?.closest?.(".bn-editor");
      if (!sel || !sel.rangeCount || !sel.isCollapsed || !editor || !editor.contains(sel.anchorNode) || !document.hasFocus()) return hide();
      // Champ de saisie dans un bloc (données d'un graphique, code d'un schéma) : il garde son curseur natif.
      if (active!.matches("input, textarea, select")) return hide();

      const box = lineBox(sel.anchorNode);
      if (!box) return hide();
      const style = getComputedStyle(box);
      const size = parseFloat(style.fontSize) || 16;
      const height = Math.round(size * 1.18);

      const measured = caretPoint(sel.getRangeAt(0), box);
      if (!measured) {
        // Position introuvable : le curseur natif reprend la main plutôt qu'un trait au mauvais endroit.
        document.documentElement.classList.add("caret-native");
        return hide();
      }
      document.documentElement.classList.remove("caret-native");
      const { x, mid } = measured;

      // Hors de la zone visible (sous la barre du haut, par exemple) : rien à montrer.
      const scroller = editor.closest(".scroll, .side-scroll, .split-pane");
      watch([box, box.closest(".bn-block-content"), editor.closest(".page"), scroller]);
      const view = (scroller ?? document.body).getBoundingClientRect();
      if (mid < view.top + 4 || mid > view.bottom - 4) return hide();

      const first = !shown;
      const transform = `translate3d(${Math.round(x * 2) / 2 - 1}px, ${Math.round(mid - height / 2)}px, 0)`;
      // Rien n'a bougé pour le trait : son battement continue.
      if (moved && !first && transform === caret.style.transform && caret.style.height === `${height}px`) return;
      shown = true;
      caret.style.height = `${height}px`;
      // Au clavier, le trait suit la frappe sans délai ; il ne glisse qu'au clic de souris.
      caret.classList.toggle("instant", first || moved || performance.now() < keyboardUntil);
      caret.style.transform = transform;
      caret.classList.add("on");
      // Pendant la frappe le trait reste plein ; il se met à clignoter après une courte pause.
      caret.classList.remove("rest");
      window.clearTimeout(rest);
      rest = window.setTimeout(() => caret.classList.add("rest"), 550);
    };

    // Calculé juste après la mise à jour du texte (micro-tâche), sans attendre l'image suivante.
    const schedule = () => {
      if (pending || scrolling) return;
      pending = true;
      queueMicrotask(() => place());
    };

    // Pendant un défilement, WebKit fait glisser la page avant que le JavaScript ne suive : tout ce qui est placé
    // à la main (ce curseur, la poignée des blocs) aurait une image de retard et tremblerait. On les cache le temps
    // du geste, on coupe les survols (moins de dessins), puis tout revient à sa place dès l'arrêt.
    let scrolling = false;
    let settle = 0;
    const onScroll = (event: Event) => {
      const target = event.target;
      const area = target instanceof Element ? target : document.documentElement;
      if (!area.querySelector?.(".bn-editor")) return;
      // La page suit la frappe (Entrée ou retour à la ligne en bas de l'écran) : le trait reste visible et la suit.
      if (!scrolling && performance.now() < keyboardUntil) return place(true);
      if (!scrolling) {
        scrolling = true;
        document.documentElement.classList.add("is-scrolling");
        caret.classList.add("instant");
      }
      window.clearTimeout(settle);
      settle = window.setTimeout(() => {
        scrolling = false;
        document.documentElement.classList.remove("is-scrolling");
        place();
      }, 140);
    };

    // Arrivée d'une page (elle glisse de quelques pixels) : une animation ne change aucune taille, on la suit
    // image par image, puis on recale à la fin. Durée bornée : une animation annulée n'envoie pas toujours de fin.
    let follow = 0;
    const onAnimation = (event: Event) => {
      if (!(event.target instanceof Element) || !event.target.querySelector(".bn-editor")) return;
      cancelAnimationFrame(follow);
      place(true);
      if (event.type === "animationend") return;
      const until = performance.now() + 600;
      const step = () => {
        place(true);
        if (performance.now() < until) follow = requestAnimationFrame(step);
      };
      follow = requestAnimationFrame(step);
    };

    document.addEventListener("animationstart", onAnimation);
    document.addEventListener("animationend", onAnimation);
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("input", onKey, true);
    document.addEventListener("selectionchange", schedule);
    document.addEventListener("input", schedule, true);
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    document.addEventListener("focusin", schedule);
    document.addEventListener("focusout", schedule);
    document.addEventListener("mouseup", schedule);
    window.addEventListener("resize", schedule);
    window.addEventListener("blur", hide);
    window.addEventListener("focus", schedule);
    return () => {
      layout.disconnect();
      window.clearTimeout(rest);
      window.clearTimeout(settle);
      document.documentElement.classList.remove("smooth-caret", "caret-native", "is-scrolling");
      cancelAnimationFrame(follow);
      document.removeEventListener("animationstart", onAnimation);
      document.removeEventListener("animationend", onAnimation);
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("input", onKey, true);
      document.removeEventListener("selectionchange", schedule);
      document.removeEventListener("input", schedule, true);
      document.removeEventListener("scroll", onScroll, { capture: true });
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
