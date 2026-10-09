import { call } from "./bridge";

export type ExportFormat = "pdf" | "docx" | "html" | "md" | "onedrive" | "google";

async function toDataUrl(src: string): Promise<string> {
  const blob = await (await fetch(src)).blob();
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(blob);
  });
}

/** Copie les styles calculés dans le SVG pour qu'il s'affiche hors de l'app (Word, Google Docs). */
function inlineSvgStyles(source: SVGElement, target: SVGElement) {
  const props = ["fill", "fill-opacity", "stroke", "stroke-width", "opacity", "font-size", "font-family", "font-weight"];
  const sources = [source, ...source.querySelectorAll("*")];
  const targets = [target, ...target.querySelectorAll("*")];
  sources.forEach((el, i) => {
    const computed = getComputedStyle(el);
    const style = props.map((p) => `${p}:${computed.getPropertyValue(p)}`).join(";");
    (targets[i] as Element).setAttribute("style", style);
  });
}

async function svgToPng(svg: SVGElement, clone: SVGElement): Promise<string | null> {
  const rect = svg.getBoundingClientRect();
  if (!rect.width) return null;
  inlineSvgStyles(svg, clone);
  clone.setAttribute("width", String(rect.width));
  clone.setAttribute("height", String(rect.height));
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  const data = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(clone))}`;
  const image = new Image();
  await new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = reject;
    image.src = data;
  }).catch(() => null);
  const canvas = document.createElement("canvas");
  canvas.width = rect.width * 2;
  canvas.height = rect.height * 2;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(2, 2);
  ctx.drawImage(image, 0, 0, rect.width, rect.height);
  return canvas.toDataURL("image/png");
}

function collectCss(): string {
  let css = "";
  for (const sheet of [...document.styleSheets]) {
    try {
      css += [...sheet.cssRules].map((r) => r.cssText).join("\n");
    } catch {
      // feuille inaccessible
    }
  }
  return css;
}

const PRINT_CSS = `
  html, body { background: #fff !important; color: #1f1f1d !important; height: auto !important; overflow: visible !important; }
  body { font-family: -apple-system, "Helvetica Neue", sans-serif; font-size: 11.5pt; margin: 0; padding: 0; }
  h1.export-title { font-size: 24pt; margin: 0 0 14pt; }
  .bn-editor { padding: 0 !important; }
  .bn-block-outer { break-inside: avoid; }
  img, svg { max-width: 100%; }
  .chart-edit, .block-edit, .chart-table-toggle, .bn-side-menu, button { display: none !important; }
`;

/**
 * HTML autonome de la page : images en data URL, et pour Word/Google Docs graphiques et schémas convertis en images.
 */
export async function buildExportHTML(editorEl: HTMLElement, title: string, forWord: boolean): Promise<string> {
  const clone = editorEl.cloneNode(true) as HTMLElement;
  clone.removeAttribute("contenteditable");
  clone.querySelectorAll("[contenteditable]").forEach((el) => el.removeAttribute("contenteditable"));
  clone.querySelectorAll(".chart-edit, .block-edit, .chart-table-toggle, .block-editor, .chart-editor, .chart-tip").forEach((el) => el.remove());

  const images = [...clone.querySelectorAll("img")];
  await Promise.all(
    images.map(async (img) => {
      if (img.src.startsWith("data:")) return;
      try {
        img.src = await toDataUrl(img.src);
      } catch {
        img.remove();
      }
    }),
  );

  if (forWord) {
    const originals = [...editorEl.querySelectorAll("svg")].filter((s) => !s.closest("button"));
    const copies = [...clone.querySelectorAll("svg")].filter((s) => !s.closest("button"));
    await Promise.all(
      originals.map(async (svg, i) => {
        const copy = copies[i];
        if (!copy || svg.getBoundingClientRect().width < 60) return copy?.remove();
        const png = await svgToPng(svg, copy.cloneNode(true) as SVGElement);
        if (!png) return;
        const img = document.createElement("img");
        img.src = png;
        img.width = Math.round(svg.getBoundingClientRect().width);
        copy.replaceWith(img);
      }),
    );
  }

  const css = forWord ? "" : collectCss() + PRINT_CSS;
  const escaped = title.replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[c]!);
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${escaped}</title><style>${css}</style></head><body><h1 class="export-title">${escaped}</h1>${clone.outerHTML}</body></html>`;
}

/** Exporte la page affichée. Renvoie un message pour l'utilisateur. */
export async function exportPage(format: ExportFormat, editorEl: HTMLElement | null, title: string, markdown: string): Promise<string | null> {
  if (!editorEl) return "Ouvre une page en mode document pour l'exporter.";
  const name = title || "Sans titre";
  if (format === "google") {
    const html = await buildExportHTML(editorEl, name, true);
    await call("copyRichHTML", { html, plain: markdown });
    await call("openURL", { url: "https://docs.new" });
    return "Page copiée : colle-la (⌘V) dans le document Google qui s'ouvre.";
  }
  const html = format === "md" ? "" : await buildExportHTML(editorEl, name, format === "docx" || format === "onedrive");
  const path = await call<string | null>("exportDocument", {
    format: format === "onedrive" ? "docx" : format,
    title: name,
    html,
    markdown: `# ${name}\n\n${markdown}`,
    destination: format === "onedrive" ? "onedrive" : "ask",
  });
  if (!path) return null;
  return format === "onedrive" ? "Document Word enregistré dans OneDrive › Amphi" : "Export terminé";
}
