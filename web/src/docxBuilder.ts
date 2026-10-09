// Générateur Word (.docx) bloc par bloc : chargé seulement au moment d'exporter (la bibliothèque docx est lourde).
import { MARGIN_TWIPS } from "./pageGeometry";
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
import { BG_COLORS, CALLOUT_TONES, PAGE_WIDTH, TEXT_COLORS, fit, inlineText, loadImage, rasterize, type ExportPage } from "./exportDoc";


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
      case "pageBreak":
        out.push(new Paragraph({ children: [new PageBreak()] }));
        break;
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
export async function buildDocxFile(pages: ExportPage[]): Promise<string> {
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
    // A4, marges de 2 cm : comme la vue « Mise en page » et le PDF.
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: MARGIN_TWIPS, bottom: MARGIN_TWIPS, left: MARGIN_TWIPS, right: MARGIN_TWIPS } } }, children: body }],
  });
  const blob = await Packer.toBlob(doc);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

