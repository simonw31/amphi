// Export fidèle des pages : Word (.docx construit bloc par bloc), PDF et HTML (rendu imprimable), Markdown.
// Les graphiques, schémas et formules deviennent des images nettes pour Word et Google Docs.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import katex from "katex";
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  Packer,
  PageBreak,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type ParagraphChild,
} from "docx";
import { BlockNoteEditor } from "@blocknote/core";
import { call, type PageMeta } from "./bridge";
import { ChartView, parseChartData, type ChartKind } from "./Chart";
import { renderMermaidSVG } from "./extraBlocks";
import { schema } from "./schema";

export type ExportPage = { id: string; title: string; icon: string; blocks: any[]; depth: number };

const PAGE_WIDTH = 600; // px utiles sur une page A4 (≈ 15,9 cm)

const TEXT_COLORS: Record<string, string> = {
  gray: "787774", brown: "9F6B53", red: "D44C47", orange: "D9730D", yellow: "CB912F",
  green: "448361", blue: "337EA9", purple: "9065B0", pink: "C14C8A",
};
const BG_COLORS: Record<string, string> = {
  gray: "F1F1EF", brown: "F4EEEE", red: "FDEBEC", orange: "FBECDD", yellow: "FBF3DB",
  green: "EDF3EC", blue: "E7F3F8", purple: "F6F3F9", pink: "FAF1F5",
};
const CALLOUT_TONES: Record<string, { bg: string; border: string }> = {
  blue: { bg: "EAF2FE", border: "2F7CF6" },
  purple: { bg: "F1EDFF", border: "7C5CFF" },
  yellow: { bg: "FDF4E3", border: "E8A33D" },
  green: { bg: "EAF6EF", border: "1F9D55" },
  gray: { bg: "F2F2F0", border: "A3A29D" },
  red: { bg: "FDECEC", border: "E5484D" },
};

// ---------------------------------------------------------------------------
// Collecte des pages

/** La page (blocs déjà à jour si elle est ouverte) et, si demandé, toutes ses sous-pages dans l'ordre. */
export async function collectPages(rootId: string, withChildren: boolean, pages: PageMeta[], live?: { id: string; blocks: any[] }): Promise<ExportPage[]> {
  const out: ExportPage[] = [];
  const visit = async (id: string, depth: number) => {
    const meta = pages.find((p) => p.id === id);
    let blocks: any[] = [];
    if (live?.id === id) blocks = live.blocks;
    else {
      const page = await call<{ content: string } | null>("getPage", { id });
      try {
        blocks = JSON.parse(page?.content || "[]");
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
async function rasterize(block: any): Promise<{ data: Uint8Array; width: number; height: number } | null> {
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

async function loadImage(url: string): Promise<{ data: Uint8Array; width: number; height: number; type: "png" | "jpg" | "gif" } | null> {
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

function fit(width: number, height: number, max = PAGE_WIDTH) {
  const w = Math.min(width, max);
  return { width: Math.round(w), height: Math.round((height * w) / width) };
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

function inlineText(content: any): string {
  if (!Array.isArray(content)) return "";
  return content.map((c) => (c.type === "text" ? c.text : inlineText(c.content))).join("");
}

// ---------------------------------------------------------------------------
// Word

function runs(content: any, base: { bold?: boolean; italics?: boolean; font?: string; size?: number; color?: string } = {}): ParagraphChild[] {
  if (!Array.isArray(content)) return [];
  const out: ParagraphChild[] = [];
  for (const item of content) {
    if (item.type === "link") {
      out.push(new ExternalHyperlink({ link: item.href, children: runs(item.content, { ...base, color: "2F7CF6" }) as TextRun[] }));
      continue;
    }
    if (item.type !== "text") continue;
    const s = item.styles ?? {};
    item.text.split("\n").forEach((line: string, i: number) =>
      out.push(
        new TextRun({
          text: line,
          break: i > 0 ? 1 : undefined,
          bold: s.bold || base.bold,
          italics: s.italic || base.italics,
          underline: s.underline || base.color === "2F7CF6" ? {} : undefined,
          strike: s.strike,
          font: s.code ? "Menlo" : base.font,
          size: s.code ? 19 : base.size,
          color: TEXT_COLORS[s.textColor] ?? base.color,
          shading: BG_COLORS[s.backgroundColor] ? { type: ShadingType.CLEAR, fill: BG_COLORS[s.backgroundColor], color: "auto" } : s.code ? { type: ShadingType.CLEAR, fill: "F2F2F0", color: "auto" } : undefined,
        }),
      ),
    );
  }
  return out;
}

const noBorder = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };

function boxed(children: Paragraph[], fill: string, borderLeft?: string): Table {
  const side = borderLeft ? { style: BorderStyle.SINGLE, size: 24, color: borderLeft } : noBorder;
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: { top: noBorder, bottom: noBorder, right: noBorder, left: side, insideHorizontal: noBorder, insideVertical: noBorder },
    rows: [
      new TableRow({
        children: [
          new TableCell({
            children,
            shading: { type: ShadingType.CLEAR, fill, color: "auto" },
            margins: { top: 120, bottom: 120, left: 180, right: 180 },
            borders: { top: noBorder, bottom: noBorder, right: noBorder, left: side },
          }),
        ],
      }),
    ],
  });
}

type DocxChild = Paragraph | Table;

async function blocksToDocx(blocks: any[], depth = 0, state = { numbered: 0, lastWasNumbered: false }): Promise<DocxChild[]> {
  const out: DocxChild[] = [];
  for (const block of blocks) {
    const children = block.children ?? [];
    const p = block.props ?? {};
    const align = p.textAlignment === "center" ? AlignmentType.CENTER : p.textAlignment === "right" ? AlignmentType.RIGHT : undefined;
    if (block.type !== "numberedListItem") state.lastWasNumbered = false;

    switch (block.type) {
      case "heading": {
        const levels = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];
        out.push(new Paragraph({ heading: levels[Math.min(5, (p.level ?? 1) - 1)], children: runs(block.content), alignment: align }));
        break;
      }
      case "bulletListItem":
        out.push(new Paragraph({ children: runs(block.content), numbering: { reference: "bullets", level: Math.min(depth, 5) } }));
        break;
      case "numberedListItem":
        if (!state.lastWasNumbered) state.numbered += 1;
        out.push(new Paragraph({ children: runs(block.content), numbering: { reference: "numbers", level: Math.min(depth, 5), instance: state.numbered } }));
        state.lastWasNumbered = true;
        break;
      case "checkListItem":
        out.push(new Paragraph({ children: [new TextRun(p.checked ? "☑ " : "☐ "), ...runs(block.content, p.checked ? { color: "8A8985" } : {})], indent: { left: 360 * depth } }));
        break;
      case "quote":
        out.push(
          new Paragraph({
            children: runs(block.content, { italics: true, color: "5A5955" }),
            indent: { left: 360 + 360 * depth },
            border: { left: { style: BorderStyle.SINGLE, size: 18, color: "C8C7C2", space: 10 } },
          }),
        );
        break;
      case "codeBlock": {
        const lines = inlineText(block.content).split("\n");
        out.push(
          boxed(
            [
              new Paragraph({ children: [new TextRun({ text: (p.language ?? "code").toUpperCase(), size: 15, color: "8A8985", bold: true })] }),
              ...lines.map((line) => new Paragraph({ children: [new TextRun({ text: line || " ", font: "Menlo", size: 18 })] })),
            ],
            "F6F8FA",
          ),
        );
        break;
      }
      case "callout": {
        const tone = CALLOUT_TONES[p.tone] ?? CALLOUT_TONES.blue;
        out.push(boxed([new Paragraph({ children: [new TextRun(`${p.icon ?? "💡"}  `), ...runs(block.content)] })], tone.bg, tone.border));
        break;
      }
      case "table": {
        const rows = block.content?.rows ?? [];
        const header = block.content?.headerRows ?? 0;
        out.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: rows.map(
              (row: any, r: number) =>
                new TableRow({
                  tableHeader: r < header,
                  children: row.cells.map((cell: any) => {
                    const content = Array.isArray(cell) ? cell : cell.content ?? [];
                    const props = Array.isArray(cell) ? {} : cell.props ?? {};
                    const fill = BG_COLORS[props.backgroundColor] ?? (r < header ? "F2F2F0" : undefined);
                    return new TableCell({
                      children: [new Paragraph({ children: runs(content, r < header ? { bold: true } : {}) })],
                      columnSpan: props.colspan > 1 ? props.colspan : undefined,
                      rowSpan: props.rowspan > 1 ? props.rowspan : undefined,
                      shading: fill ? { type: ShadingType.CLEAR, fill, color: "auto" } : undefined,
                      margins: { top: 60, bottom: 60, left: 100, right: 100 },
                    });
                  }),
                }),
            ),
          }),
        );
        out.push(new Paragraph({ children: [] }));
        break;
      }
      case "image": {
        const image = p.url ? await loadImage(p.url) : null;
        if (image) {
          const size = fit(image.width, image.height, Math.min(PAGE_WIDTH, p.previewWidth || PAGE_WIDTH));
          out.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new ImageRun({ data: image.data, type: image.type, transformation: size })] }));
        }
        if (p.caption) out.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: p.caption, italics: true, size: 18, color: "787774" })] }));
        break;
      }
      case "chart":
      case "diagram":
      case "math": {
        const image = await rasterize(block);
        if (image) {
          out.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new ImageRun({ data: image.data, type: "png", transformation: fit(image.width, image.height) })] }));
        } else {
          out.push(new Paragraph({ children: [new TextRun({ text: block.props.latex ?? block.props.code ?? block.props.title ?? "", font: "Menlo" })] }));
        }
        break;
      }
      case "file":
        out.push(new Paragraph({ children: [new TextRun(`📎 ${p.name || "Fichier"}`)] }));
        break;
      case "toggleListItem":
        out.push(new Paragraph({ children: [new TextRun("▸ "), ...runs(block.content)], indent: { left: 360 * depth } }));
        break;
      default:
        if (Array.isArray(block.content)) out.push(new Paragraph({ children: runs(block.content), alignment: align, indent: depth ? { left: 360 * depth } : undefined }));
    }
    if (children.length) out.push(...(await blocksToDocx(children, depth + 1, state)));
  }
  return out;
}

/** Fichier Word (en base64) d'une ou plusieurs pages ; chaque sous-page commence sur une nouvelle page. */
export async function buildDocx(pages: ExportPage[]): Promise<string> {
  const body: DocxChild[] = [];
  for (const [i, page] of pages.entries()) {
    body.push(
      new Paragraph({
        heading: i === 0 ? HeadingLevel.TITLE : HeadingLevel.HEADING_1,
        children: [...(i > 0 ? [new PageBreak()] : []), new TextRun(`${page.icon ? `${page.icon} ` : ""}${page.title}`)],
      }),
    );
    body.push(...(await blocksToDocx(page.blocks)));
  }
  const bulletLevels = ["•", "◦", "▪", "•", "◦", "▪"].map((text, level) => ({
    level,
    format: LevelFormat.BULLET,
    text,
    alignment: AlignmentType.LEFT,
    style: { paragraph: { indent: { left: 360 * (level + 1), hanging: 260 } } },
  }));
  const numberLevels = [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN, LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN].map((format, level) => ({
    level,
    format,
    text: `%${level + 1}.`,
    alignment: AlignmentType.LEFT,
    style: { paragraph: { indent: { left: 360 * (level + 1), hanging: 300 } } },
  }));
  const doc = new Document({
    creator: "Amphi",
    title: pages[0]?.title,
    styles: {
      default: { document: { run: { font: "Helvetica Neue", size: 22 }, paragraph: { spacing: { after: 100, line: 300 } } } },
      paragraphStyles: [
        { id: "Title", name: "Title", basedOn: "Normal", run: { size: 48, bold: true, color: "1F1F1D" }, paragraph: { spacing: { after: 240 } } },
        { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", run: { size: 36, bold: true, color: "1F1F1D" }, paragraph: { spacing: { before: 360, after: 140 } } },
        { id: "Heading2", name: "Heading 2", basedOn: "Normal", next: "Normal", run: { size: 30, bold: true, color: "1F1F1D" }, paragraph: { spacing: { before: 300, after: 120 } } },
        { id: "Heading3", name: "Heading 3", basedOn: "Normal", next: "Normal", run: { size: 26, bold: true, color: "2B2B29" }, paragraph: { spacing: { before: 240, after: 100 } } },
        { id: "Heading4", name: "Heading 4", basedOn: "Normal", next: "Normal", run: { size: 23, bold: true, color: "3A3A37" }, paragraph: { spacing: { before: 200, after: 80 } } },
      ],
    },
    numbering: { config: [{ reference: "bullets", levels: bulletLevels }, { reference: "numbers", levels: numberLevels }] },
    sections: [{ properties: { page: { margin: { top: 1000, bottom: 1000, left: 1100, right: 1100 } } }, children: body }],
  });
  const blob = await Packer.toBlob(doc);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

// ---------------------------------------------------------------------------
// PDF / HTML

function inlineHTML(content: any): string {
  if (!Array.isArray(content)) return "";
  return content
    .map((item: any) => {
      if (item.type === "link") return `<a href="${escapeHtml(item.href)}">${inlineHTML(item.content)}</a>`;
      if (item.type !== "text") return "";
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
        html += `<${listTag}>`;
        list = listTag;
      }
      const check = block.type === "checkListItem" ? `<span class="check">${p.checked ? "☑" : "☐"}</span> ` : "";
      html += `<li>${check}${inlineHTML(block.content)}${kids}</li>`;
      continue;
    }
    close();
    switch (block.type) {
      case "heading":
        html += `<h${Math.min(6, (p.level ?? 1) + 1)}>${inlineHTML(block.content)}</h${Math.min(6, (p.level ?? 1) + 1)}>`;
        break;
      case "quote":
        html += `<blockquote>${inlineHTML(block.content)}</blockquote>`;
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
        html += "<table class=\"export-table\">";
        (block.content?.rows ?? []).forEach((row: any, r: number) => {
          html += "<tr>";
          for (const cell of row.cells) {
            const content = Array.isArray(cell) ? cell : cell.content ?? [];
            const props = Array.isArray(cell) ? {} : cell.props ?? {};
            const tag = r < header ? "th" : "td";
            const attrs = `${props.colspan > 1 ? ` colspan="${props.colspan}"` : ""}${props.rowspan > 1 ? ` rowspan="${props.rowspan}"` : ""}${BG_COLORS[props.backgroundColor] ? ` style="background:#${BG_COLORS[props.backgroundColor]}"` : ""}`;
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
          const align = p.textAlignment && p.textAlignment !== "left" ? ` style="text-align:${p.textAlignment}"` : "";
          html += `<p${align}>${inlineHTML(block.content) || "&nbsp;"}</p>`;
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
  h2 { font-size: 17pt; margin: 18pt 0 6pt; }
  h3 { font-size: 14pt; margin: 14pt 0 4pt; }
  h4, h5, h6 { font-size: 12pt; margin: 12pt 0 4pt; }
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
  mdParser ??= BlockNoteEditor.create({ schema });
  const portable = (blocks: any[]): any[] =>
    blocks.map((b) => {
      const children = b.children?.length ? portable(b.children) : [];
      if (b.type === "chart") return { type: "codeBlock", props: { language: "chart" }, content: JSON.stringify({ kind: b.props.kind, title: b.props.title, unit: b.props.unit, data: b.props.data }) };
      if (b.type === "diagram") return { type: "codeBlock", props: { language: "mermaid" }, content: b.props.code };
      if (b.type === "math") return { type: "codeBlock", props: { language: "math" }, content: b.props.latex };
      if (b.type === "callout") return { type: "quote", content: [{ type: "text", text: `${b.props.icon} `, styles: {} }, ...(b.content ?? [])], children };
      return { ...b, children };
    });
  return pages
    .map((page) => `${"#".repeat(Math.min(6, page.depth + 1))} ${page.icon ? `${page.icon} ` : ""}${page.title}\n\n${mdParser!.blocksToMarkdownLossy(portable(page.blocks))}`)
    .join("\n\n");
}
