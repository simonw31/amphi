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

  const last = useRef("");
  useRelayout(container, true, () => {
    const page = container;
    const sheet = style.current;
    if (!page || !sheet) return;
    // Mesure sans décalages, puis calcul de tous les décalages d'un coup (pas d'image intermédiaire).
    const previous = sheet.textContent ?? "";
    sheet.textContent = "";
    const ratio = page.getBoundingClientRect().width / PAGE_W || 1;
    const blocks = [...page.querySelectorAll<HTMLElement>(".bn-editor > .bn-block-group > .bn-block-outer")];
    const rules: string[] = [];
    const topOf = (el: HTMLElement) => (el.getBoundingClientRect().top - page.getBoundingClientRect().top) / ratio;
    let forceNext = false;
    let bottom = MARGIN;
    for (const block of blocks) {
      const id = block.getAttribute("data-id");
      const height = block.getBoundingClientRect().height / ratio;
      // Position réelle, avec les décalages déjà posés au-dessus (les marges voisines fusionnent en CSS).
      let top = topOf(block);
      const index = Math.floor(top / PITCH);
      const bodyTop = index * PITCH + MARGIN;
      const bodyBottom = index * PITCH + PAGE_H - MARGIN;
      let target = top;
      if (forceNext) target = (index + 1) * PITCH + MARGIN;
      else if (top < bodyTop - 0.5) target = bodyTop; // tombé dans la marge du haut (ou l'écart entre feuilles)
      else if (top + height > bodyBottom && height <= PAGE_H - 2 * MARGIN && top > bodyTop + 1) target = (index + 1) * PITCH + MARGIN;
      if (Math.abs(target - top) > 0.5 && id) {
        const selector = `.sheet-mode .bn-block-outer[data-id="${CSS.escape(id)}"]`;
        let margin = (parseFloat(getComputedStyle(block).marginTop) || 0) + target - top;
        // Deux passes : la seconde rattrape ce que la fusion des marges a absorbé.
        for (let pass = 0; pass < 2; pass++) {
          sheet.textContent = [...rules, `${selector}{margin-top:${margin.toFixed(1)}px !important}`].join("\n");
          top = topOf(block);
          if (Math.abs(target - top) <= 0.5) break;
          margin += target - top;
        }
        rules.push(`${selector}{margin-top:${margin.toFixed(1)}px !important}`);
      }
      forceNext = Boolean(block.querySelector(':scope > .bn-block > [data-content-type="pageBreak"]'));
      bottom = Math.max(bottom, target + height);
    }
    const css = rules.join("\n");
    sheet.textContent = css;
    const pages = Math.max(1, Math.ceil((bottom + MARGIN) / PITCH));
    if (css !== previous || last.current !== String(pages)) {
      last.current = String(pages);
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
