// Export fidèle des pages : Word (.docx construit bloc par bloc), PDF et HTML (rendu imprimable), Markdown.
// Les graphiques, schémas et formules deviennent des images nettes pour Word et Google Docs.

import { BODY_W } from "./pageGeometry";
import { createElement } from "react";
import katex from "katex";
import { BlockNoteEditor } from "@blocknote/core";
import { boardAsBlocks, parseBoard } from "./boardData";
import { call, type PageMeta } from "./bridge";
import { ChartView, parseChartData, type ChartKind } from "./Chart";
import { renderMermaidSVG } from "./extraBlocks";
import { schema } from "./schema";

export type ExportPage = { id: string; title: string; icon: string; blocks: any[]; depth: number };

// Largeur utile d'une page A4 (marges de 2 cm), la même que la vue « Mise en page ».
export const PAGE_WIDTH = Math.round(BODY_W);

export const TEXT_COLORS: Record<string, string> = {
  gray: "787774", brown: "9F6B53", red: "D44C47", orange: "D9730D", yellow: "CB912F",
  green: "448361", blue: "337EA9", purple: "9065B0", pink: "C14C8A",
};
export const BG_COLORS: Record<string, string> = {
  gray: "F1F1EF", brown: "F4EEEE", red: "FDEBEC", orange: "FBECDD", yellow: "FBF3DB",
  green: "EDF3EC", blue: "E7F3F8", purple: "F6F3F9", pink: "FAF1F5",
};
export const CALLOUT_TONES: Record<string, { bg: string; border: string }> = {
  blue: { bg: "EAF2FE", border: "2F7CF6" },
  purple: { bg: "F1EDFF", border: "7C5CFF" },
  yellow: { bg: "FDF4E3", border: "E8A33D" },
  green: { bg: "EAF6EF", border: "1F9D55" },
  gray: { bg: "F2F2F0", border: "A3A29D" },
  red: { bg: "FDECEC", border: "E5484D" },
};

// ---------------------------------------------------------------------------
// Collecte des pages

/** Titres actuels des pages, pour les liens « @ » : une page renommée depuis sort sous son nouveau nom. */
const titles = new Map<string, string>();

/** Lien vers une page ou un document : son nom, en texte. Vide pour tout autre contenu. */
export function refLabel(item: any): string {
  const p = item.props ?? {};
  if (item.type === "pageLink") return titles.get(p.pageId) || p.title || "Sans titre";
  if (item.type === "fileRef") return `${p.name ?? ""}${Number(p.page) > 0 ? ` · p. ${p.page}` : ""}`;
  return "";
}

/** La page (blocs déjà à jour si elle est ouverte) et, si demandé, toutes ses sous-pages dans l'ordre. */
export async function collectPages(rootId: string, withChildren: boolean, pages: PageMeta[], live?: { id: string; blocks: any[] }): Promise<ExportPage[]> {
  const out: ExportPage[] = [];
  pages.forEach((p) => titles.set(p.id, p.title));
  const visit = async (id: string, depth: number) => {
    const meta = pages.find((p) => p.id === id);
    let blocks: any[] = [];
    if (live?.id === id) blocks = live.blocks;
    else {
      const page = await call<{ content: string } | null>("getPage", { id });
      try {
        const parsed = JSON.parse(page?.content || "[]");
        // Un tableau blanc devient son texte (titres, étiquettes) pour l'export et les agents.
        blocks = Array.isArray(parsed) ? parsed : boardAsBlocks(parseBoard(page?.content));
      } catch {
        blocks = [];
      }
    }
    out.push({ id, title: meta?.title || "Sans titre", icon: meta?.icon ?? "", blocks, depth });
    if (!withChildren) return;
    for (const child of pages.filter((p) => p.parentId === id).sort((a, b) => a.sort - b.sort)) await visit(child.id, depth + 1);
  };
  await visit(rootId, 0);
  return out;
}

// ---------------------------------------------------------------------------
// Rendu des blocs spéciaux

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

let cssCache = "";
const appCss = () => (cssCache ||= collectCss());

/** HTML d'un graphique, d'un schéma ou d'une formule (SVG / KaTeX), en thème clair. */
export async function specialHTML(block: any): Promise<string> {
  if (block.type === "chart") {
    const p = block.props;
    const { renderToStaticMarkup } = await import("react-dom/server");
    return renderToStaticMarkup(createElement(ChartView, { kind: p.kind as ChartKind, title: p.title, unit: p.unit, data: parseChartData(p.data) }));
  }
  if (block.type === "diagram") {
    try {
      return `<div class="diagram-svg">${await renderMermaidSVG(block.props.code)}</div>`;
    } catch {
      return `<pre>${escapeHtml(block.props.code)}</pre>`;
    }
  }
  if (block.type === "math") {
    try {
      return `<div class="math-render">${katex.renderToString(block.props.latex, { displayMode: true, throwOnError: false })}</div>`;
    } catch {
      return `<pre>${escapeHtml(block.props.latex)}</pre>`;
    }
  }
  return "";
}

/** Image PNG d'un bloc spécial (rendu par le moteur de l'app, hors écran). */
export async function rasterize(block: any): Promise<{ data: Uint8Array; width: number; height: number } | null> {
  const html = await specialHTML(block);
  if (!html) return null;
  const width = block.type === "math" ? 520 : PAGE_WIDTH;
  const result = await call<{ png: string; width: number; height: number } | null>("rasterize", {
    html: `<style>${appCss()}\n:root{color-scheme:light}</style><div class="export-raster">${html}</div>`,
    width,
  });
  if (!result?.png) return null;
  return { data: base64ToBytes(result.png), width: result.width, height: result.height };
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function loadImage(url: string): Promise<{ data: Uint8Array; width: number; height: number; type: "png" | "jpg" | "gif" } | null> {
  try {
    const blob = await (await fetch(url)).blob();
    const data = new Uint8Array(await blob.arrayBuffer());
    const bitmap = await createImageBitmap(blob);
    const type = blob.type.includes("png") ? "png" : blob.type.includes("gif") ? "gif" : "jpg";
    return { data, width: bitmap.width, height: bitmap.height, type };
  } catch {
    return null;
  }
}

export function fit(width: number, height: number, max = PAGE_WIDTH) {
  const w = Math.min(width, max);
  return { width: Math.round(w), height: Math.round((height * w) / width) };
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

export function inlineText(content: any): string {
  if (!Array.isArray(content)) return "";
  return content.map((c) => (c.type === "text" ? c.text : refLabel(c) || inlineText(c.content))).join("");
}

// ---------------------------------------------------------------------------
// Word (le générateur, lourd, n'est chargé qu'au moment d'exporter)

export async function buildDocx(pages: ExportPage[]): Promise<string> {
  const { buildDocxFile } = await import("./docxBuilder");
  return buildDocxFile(pages);
}

// ---------------------------------------------------------------------------
// PDF / HTML

function inlineHTML(content: any): string {
  if (!Array.isArray(content)) return "";
  return content
    .map((item: any) => {
      if (item.type === "link") return `<a href="${escapeHtml(item.href)}">${inlineHTML(item.content)}</a>`;
      if (item.type !== "text") return escapeHtml(refLabel(item));
      const s = item.styles ?? {};
      let html = escapeHtml(item.text).replace(/\n/g, "<br>");
      if (s.code) html = `<code>${html}</code>`;
      if (s.bold) html = `<strong>${html}</strong>`;
      if (s.italic) html = `<em>${html}</em>`;
      if (s.underline) html = `<u>${html}</u>`;
      if (s.strike) html = `<s>${html}</s>`;
      const style = [TEXT_COLORS[s.textColor] && `color:#${TEXT_COLORS[s.textColor]}`, BG_COLORS[s.backgroundColor] && `background:#${BG_COLORS[s.backgroundColor]}`].filter(Boolean).join(";");
      return style ? `<span style="${style}">${html}</span>` : html;
    })
    .join("");
}

/** Alignement et couleurs choisis pour un bloc ou une cellule. */
function lookHTML(p: any): string {
  const style = [
    p.textAlignment && p.textAlignment !== "left" && `text-align:${p.textAlignment}`,
    TEXT_COLORS[p.textColor] && `color:#${TEXT_COLORS[p.textColor]}`,
    BG_COLORS[p.backgroundColor] && `background:#${BG_COLORS[p.backgroundColor]}`,
  ]
    .filter(Boolean)
    .join(";");
  return style ? ` style="${style}"` : "";
}

async function blocksToHTML(blocks: any[], raster = false): Promise<string> {
  let html = "";
  let list: string | null = null;
  const close = () => {
    if (list) html += `</${list}>`;
    list = null;
  };
  for (const block of blocks) {
    const p = block.props ?? {};
    const kids = block.children?.length ? await blocksToHTML(block.children, raster) : "";
    const listTag = block.type === "bulletListItem" ? "ul" : block.type === "numberedListItem" ? "ol" : block.type === "checkListItem" ? "ul class=\"checks\"" : null;
    if (listTag) {
      if (list !== listTag) {
        close();
        html += listTag === "ol" && p.start > 1 ? `<ol start="${Number(p.start)}">` : `<${listTag}>`;
        list = listTag;
      }
      const check = block.type === "checkListItem" ? `<span class="check">${p.checked ? "☑" : "☐"}</span> ` : "";
      html += `<li${lookHTML(p)}>${check}${inlineHTML(block.content)}${kids}</li>`;
      continue;
    }
    close();
    switch (block.type) {
      case "pageBreak":
        html += `<div class="forced-break"></div>`;
        break;
      case "heading":
        html += `<h${Math.min(6, (p.level ?? 1) + 1)}${lookHTML(p)}>${inlineHTML(block.content)}</h${Math.min(6, (p.level ?? 1) + 1)}>`;
        break;
      case "quote":
        html += `<blockquote${lookHTML(p)}>${inlineHTML(block.content)}</blockquote>`;
        break;
      case "codeBlock":
        html += `<pre class="export-code"><span class="lang">${escapeHtml(p.language ?? "")}</span>${escapeHtml(inlineText(block.content))}</pre>`;
        break;
      case "callout": {
        if (raster) {
          // Google Docs garde les tableaux colorés : l'encadré devient une case de couleur.
          const tone = CALLOUT_TONES[p.tone] ?? CALLOUT_TONES.blue;
          html += `<table style="width:100%;border-collapse:collapse"><tr><td style="background:#${tone.bg};border-left:4px solid #${tone.border};padding:8px 12px">${p.icon ?? "💡"} ${inlineHTML(block.content)}</td></tr></table>`;
        } else {
          html += `<div class="callout tone-${p.tone ?? "blue"}"><span class="callout-icon">${p.icon ?? "💡"}</span><div class="callout-text">${inlineHTML(block.content)}</div></div>`;
        }
        break;
      }
      case "table": {
        const header = block.content?.headerRows ?? 0;
        const headerCols = block.content?.headerCols ?? 0;
        html += "<table class=\"export-table\">";
        (block.content?.rows ?? []).forEach((row: any, r: number) => {
          html += "<tr>";
          for (const [c, cell] of row.cells.entries()) {
            const content = Array.isArray(cell) ? cell : cell.content ?? [];
            const props = Array.isArray(cell) ? {} : cell.props ?? {};
            const tag = r < header || c < headerCols ? "th" : "td";
            const attrs = `${props.colspan > 1 ? ` colspan="${props.colspan}"` : ""}${props.rowspan > 1 ? ` rowspan="${props.rowspan}"` : ""}${lookHTML(props)}`;
            html += `<${tag}${attrs}>${inlineHTML(content)}</${tag}>`;
          }
          html += "</tr>";
        });
        html += "</table>";
        break;
      }
      case "image": {
        if (!p.url) break;
        let src = p.url;
        try {
          const blob = await (await fetch(p.url)).blob();
          src = await new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.readAsDataURL(blob);
          });
        } catch {
          // l'image reste référencée par son adresse
        }
        html += `<figure><img src="${src}"${p.previewWidth ? ` style="max-width:${p.previewWidth}px"` : ""}>${p.caption ? `<figcaption>${escapeHtml(p.caption)}</figcaption>` : ""}</figure>`;
        break;
      }
      case "chart":
      case "diagram":
      case "math": {
        if (raster) {
          const image = await rasterize(block);
          if (image) {
            const size = fit(image.width, image.height);
            let binary = "";
            for (let i = 0; i < image.data.length; i += 0x8000) binary += String.fromCharCode(...image.data.subarray(i, i + 0x8000));
            html += `<p style="text-align:center"><img src="data:image/png;base64,${btoa(binary)}" width="${size.width}" height="${size.height}"></p>`;
            break;
          }
        }
        html += `<div class="export-special">${await specialHTML(block)}</div>`;
        break;
      }
      case "file":
        html += `<p>📎 ${escapeHtml(p.name ?? "Fichier")}</p>`;
        break;
      default:
        if (Array.isArray(block.content)) {
          html += `<p${lookHTML(p)}>${inlineHTML(block.content) || "&nbsp;"}</p>`;
        }
    }
    if (kids) html += `<div class="export-children">${kids}</div>`;
  }
  close();
  return html;
}

const PRINT_CSS = `
  :root { color-scheme: light; }
  html, body { background: #fff; color: #1f1f1d; height: auto; overflow: visible; }
  body { font-family: -apple-system, "Helvetica Neue", sans-serif; font-size: 11pt; line-height: 1.5; margin: 0; user-select: text; }
  h1 { font-size: 24pt; margin: 0 0 12pt; letter-spacing: -0.01em; }
  h2 { font-size: 18pt; margin: 18pt 0 7pt; }
  h3 { font-size: 15pt; margin: 15pt 0 6pt; }
  h4 { font-size: 13pt; margin: 12pt 0 5pt; }
  h5, h6 { font-size: 11.5pt; margin: 10pt 0 4pt; }
  p { margin: 0 0 6pt; }
  ul, ol { margin: 0 0 6pt; padding-left: 20pt; }
  ul.checks { list-style: none; padding-left: 4pt; }
  blockquote { margin: 6pt 0; padding: 2pt 10pt; border-left: 3px solid #d0cfca; color: #5a5955; font-style: italic; }
  code { font-family: Menlo, monospace; font-size: 9.5pt; background: #f2f2f0; padding: 0 3px; border-radius: 3px; }
  .export-code { font-family: Menlo, monospace; font-size: 9pt; background: #f6f8fa; border-radius: 6px; padding: 10px 12px; white-space: pre-wrap; break-inside: avoid; }
  .export-code .lang { display: block; font-size: 7.5pt; font-weight: 700; color: #8a8985; text-transform: uppercase; margin-bottom: 4px; }
  .export-table { width: 100%; border-collapse: collapse; margin: 6pt 0 10pt; font-size: 10pt; break-inside: avoid; }
  .export-table th, .export-table td { border: 1px solid #d9d8d4; padding: 4pt 6pt; vertical-align: top; text-align: left; }
  .export-table th { background: #f2f2f0; }
  figure { margin: 8pt 0; text-align: center; break-inside: avoid; }
  figure img { max-width: 100%; border-radius: 6px; }
  figcaption { font-size: 9pt; color: #787774; }
  .export-special { margin: 8pt 0; break-inside: avoid; }
  .export-special .chart { border: 1px solid #e4e3df; border-radius: 10px; padding: 10px 12px; }
  .callout { break-inside: avoid; margin: 6pt 0; }
  .export-children { margin-left: 16pt; }
  .page-break { break-before: page; }
  .forced-break { break-after: page; height: 0; }
`;

/** Page HTML autonome (PDF, HTML) : mise en page soignée, schémas et formules inclus. */
export async function buildPrintHTML(pages: ExportPage[], raster = false): Promise<string> {
  let body = "";
  for (const [i, page] of pages.entries()) {
    body += `<section${i > 0 ? ' class="page-break"' : ""}><h1>${page.icon ? `${page.icon} ` : ""}${escapeHtml(page.title)}</h1>${await blocksToHTML(page.blocks, raster)}</section>`;
  }
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${escapeHtml(pages[0]?.title ?? "Amphi")}</title><style>${appCss()}\n${PRINT_CSS}</style></head><body>${body}</body></html>`;
}

// ---------------------------------------------------------------------------
// Markdown

let mdParser: BlockNoteEditor<any, any, any> | null = null;

/** Markdown portable : graphiques, schémas et formules en blocs ```chart, ```mermaid et ```math (réimportables). */
export function buildMarkdown(pages: ExportPage[]): string {
  return pages.map((page) => `${"#".repeat(Math.min(6, page.depth + 1))} ${page.icon ? `${page.icon} ` : ""}${page.title}\n\n${blocksMarkdown(page.blocks)}`).join("\n\n");
}

/** Markdown de quelques blocs (les blocs propres à Amphi deviennent des blocs de code étiquetés). */
export function blocksMarkdown(blocks: any[]): string {
  mdParser ??= BlockNoteEditor.create({ schema });
  const portable = (blocks: any[]): any[] =>
    blocks.map((b) => {
      const children = b.children?.length ? portable(b.children) : [];
      if (b.type === "chart") return { type: "codeBlock", props: { language: "chart" }, content: JSON.stringify({ kind: b.props.kind, title: b.props.title, unit: b.props.unit, data: b.props.data }) };
      if (b.type === "diagram") return { type: "codeBlock", props: { language: "mermaid" }, content: b.props.code };
      if (b.type === "math") return { type: "codeBlock", props: { language: "math" }, content: b.props.latex };
      if (b.type === "pageBreak") return { type: "divider" };
      if (b.type === "callout") return { type: "quote", content: [{ type: "text", text: `${b.props.icon} `, styles: {} }, ...(b.content ?? [])], children };
      return { ...b, children };
    });
  return mdParser.blocksToMarkdownLossy(portable(blocks));
}
