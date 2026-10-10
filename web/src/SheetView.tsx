import "./sheet.css";
import { useEffect, useRef, useState } from "react";
import { MARGIN, PAGE_H, PAGE_W } from "./pageGeometry";
import { useRelayout } from "./relayout";

/** Écart entre deux feuilles, comme dans Word. */
const GAP = 28;
const PITCH = PAGE_H + GAP;

/**
 * Vue « Mise en page » : la page devient une suite de feuilles A4 avec leurs marges.
 * Un bloc qui déborderait en bas d'une feuille passe en haut de la suivante (comme à l'impression),
 * et un « Saut de page » force la suite sur une nouvelle feuille.
 *
 * On ne touche pas aux éléments de l'éditeur (ProseMirror les surveille) : les décalages passent
 * par une feuille de style générée, qui cible chaque bloc par son identifiant.
 */
export function Sheets({ container, title }: { container: HTMLElement | null; title: string }) {
  const [count, setCount] = useState(1);
  const style = useRef<HTMLStyleElement | null>(null);

  useEffect(() => {
    const el = document.createElement("style");
    el.setAttribute("data-sheet", "");
    document.head.appendChild(el);
    style.current = el;
    document.documentElement.classList.add("sheet-on");
    return () => {
      el.remove();
      document.documentElement.classList.remove("sheet-on");
    };
  }, []);

  /** Décalages posés au dernier calcul (identifiant du bloc → pixels ajoutés au-dessus). */
  const offsets = useRef(new Map<string, number>());
  const pagesRef = useRef(1);
  useRelayout(container, true, () => {
    const page = container;
    const sheet = style.current;
    if (!page || !sheet) return;
    // Une seule lecture de la mise en page, aucune écriture tant que rien ne change : la frappe et le défilement
    // restent légers, et la page ne « saute » jamais. Les blocs sont des contextes de formatage autonomes (sheet.css),
    // donc un décalage ajouté au-dessus d'un bloc le pousse, lui et tous les suivants, d'exactement ce décalage.
    const blocks = [...page.querySelectorAll<HTMLElement>(".bn-editor > .bn-block-group > .bn-block-outer")];
    const box = page.getBoundingClientRect();
    const ratio = box.width / PAGE_W || 1;
    const rects = blocks.map((b) => b.getBoundingClientRect());
    // Comme dans Word, un titre ne reste pas seul en bas d'une feuille : il part avec le bloc qui le suit
    // (un bloc ne se coupe jamais entre deux feuilles), sauf si ce bloc est plus haut qu'une feuille.
    const bodyHeight = PAGE_H - 2 * MARGIN;
    const keepWithNext = (block: HTMLElement, next: DOMRect | undefined) => {
      if (!next || !block.querySelector(':scope > .bn-block > [data-content-type="heading"]')) return 0;
      const h = next.height / ratio;
      return h <= bodyHeight / 2 ? h : 0;
    };
    const previous = offsets.current;
    const next = new Map<string, number>();
    let applied = 0; // décalages déjà en place au-dessus du bloc courant (lui compris)
    let shift = 0; // décalages du nouveau calcul
    let forceNext = false;
    let bottom = MARGIN;
    blocks.forEach((block, i) => {
      const id = block.getAttribute("data-id") ?? "";
      applied += previous.get(id) ?? 0;
      const natural = (rects[i].top - box.top) / ratio - applied;
      const height = rects[i].height / ratio;
      const top = natural + shift;
      const index = Math.floor(top / PITCH);
      const bodyTop = index * PITCH + MARGIN;
      const bodyBottom = index * PITCH + PAGE_H - MARGIN;
      let target = top;
      if (forceNext) target = (index + 1) * PITCH + MARGIN;
      else if (top < bodyTop - 0.5) target = bodyTop; // tombé dans la marge du haut (ou l'écart entre feuilles)
      else if (top + height + keepWithNext(block, rects[i + 1]) > bodyBottom && height <= PAGE_H - 2 * MARGIN && top > bodyTop + 1)
        target = (index + 1) * PITCH + MARGIN;
      const extra = Math.round((target - top) * 10) / 10;
      if (extra > 0.5 && id) {
        next.set(id, extra);
        shift += extra;
      } else target = top;
      forceNext = Boolean(block.querySelector(':scope > .bn-block > [data-content-type="pageBreak"]'));
      bottom = Math.max(bottom, target + height);
    });
    const css = [...next]
      .map(([id, px]) => `.sheet-mode .bn-block-outer[data-id="${CSS.escape(id)}"]{margin-top:${px.toFixed(1)}px !important}`)
      .join("\n");
    if (css !== sheet.textContent) sheet.textContent = css;
    offsets.current = next;
    const pages = Math.max(1, Math.ceil((bottom + MARGIN) / PITCH));
    if (pages !== pagesRef.current) {
      pagesRef.current = pages;
      setCount(pages);
    }
  });

  return (
    <div className="sheets" aria-hidden style={{ height: count * PITCH - GAP }}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="sheet" style={{ top: i * PITCH, height: PAGE_H }}>
          {i > 0 && <span className="sheet-head">{title}</span>}
          <span className="sheet-foot">
            {i + 1} / {count}
          </span>
        </div>
      ))}
    </div>
  );
}
