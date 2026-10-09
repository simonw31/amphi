import { BlockNoteEditor } from "@blocknote/core";
import { schema } from "./schema";
import { cleanPastedHTML, textToBlocks } from "./pasteClean";
import { enrichBlocks } from "./richMarkdown";

export type PdfPage = { index: number; text: string; image: string | null; landscape: boolean };
export type ImportResult =
  | { name: string; kind: "pdf"; pages: PdfPage[]; fileId: string | null }
  | { name: string; kind: "html"; html: string }
  | { name: string; kind: "markdown"; text: string };

let parser: BlockNoteEditor<any, any, any> | null = null;
function headless() {
  parser ??= BlockNoteEditor.create({ schema });
  return parser;
}

export function htmlToBlocks(html: string): any[] {
  return enrichBlocks(headless().tryParseHTMLToBlocks(cleanPastedHTML(html)) as any[]);
}

/** Titre probable d'une diapo : sa première ligne courte. */
function slideTitle(text: string) {
  const first = text.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 2);
  return first && first.length <= 90 ? first : "";
}

/** Convertit un document importé en blocs de page Amphi. */
export function resultToBlocks(result: ImportResult): any[] {
  if (result.kind === "markdown") return enrichBlocks(headless().tryParseMarkdownToBlocks(result.text) as any[]);
  if (result.kind === "html") return htmlToBlocks(result.html);

  const blocks: any[] = [];
  for (const page of result.pages) {
    const text = page.text.trim();
    if (page.image) {
      // Diapo : un titre, l'image, puis son texte (pour la recherche et les révisions).
      const title = slideTitle(text);
      blocks.push({ type: "heading", props: { level: 3 }, content: `Diapo ${page.index}${title ? ` — ${title}` : ""}` });
      blocks.push({ type: "image", props: { url: page.image, previewWidth: 720 } });
      const rest = title ? text.slice(text.indexOf(title) + title.length) : text;
      if (rest.trim()) blocks.push(...textToBlocks(rest));
    } else if (text) {
      if (result.pages.length > 1) blocks.push({ type: "paragraph", content: [{ type: "text", text: `— page ${page.index} —`, styles: { textColor: "gray" } }] });
      blocks.push(...textToBlocks(text));
    }
  }
  return blocks;
}
