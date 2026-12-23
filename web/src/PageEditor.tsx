import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from "react";
import {
  BlockColorsItem,
  DragHandleMenu,
  FormattingToolbar,
  FormattingToolbarController,
  getDefaultReactSlashMenuItems,
  getFormattingToolbarItems,
  RemoveBlockItem,
  SideMenu,
  SideMenuController,
  type SideMenuProps,
  SuggestionMenuController,
  useBlockNoteEditor,
  useComponentsContext,
  useCreateBlockNote,
  useExtensionState,
} from "@blocknote/react";
import { BlockNoteView } from "@blocknote/mantine";
import { FilePanelExtension, SideMenuExtension } from "@blocknote/core/extensions";
import { fr } from "@blocknote/core/locales";
import { syntaxHighlighter } from "@blocknote/code-block";
import {
  BarChart3,
  BookOpen,
  Braces,
  Copy,
  Grid2x2,
  Lightbulb,
  Network,
  Pencil,
  Play,
  ScanText,
  PenLine,
  Sigma,
  Sparkles,
  TableProperties,
  SeparatorHorizontal,
  Type,
} from "lucide-react";
import { call, saveText, saveUnsaved, type Page } from "./bridge";
import { blockKeys, copiedBlocks, continueAfter, replaceLine } from "./blockKeys";
import { atWordStart, closesMenu, filterMenu, MENU_PLACE, passEmptyMenuKeys } from "./slashMenu";
import { EmojiPicker } from "./EmojiPicker";
import { AIMenu, type AIMenuTarget } from "./AIMenu";
import { AIJobsLayer } from "./AIJobs";
import { Backlinks, pageLinkItems } from "./pageLinks";
import { fileRefItems, loadFiles } from "./fileRefs";
import { markStep } from "./onboardingStore";
import { BlockTimes } from "./Recorder";
import { Sheets } from "./SheetView";
import { PAGE_W } from "./pageGeometry";
import { clock, markBlock, type RecordingMeta, type Segment } from "./recordingStore";
import { schema } from "./schema";
import { playSound } from "./sounds";
import { markActive } from "./streak";
import { markAuthors } from "./authors";
import { MathInk } from "./MathInk";
import { glowBlocks } from "./glow";
import { liveEditor, newUndoStep, registerLiveEditor } from "./liveEditors";
import { replaceBlock } from "./agentEdits";
import { enrichBlocks } from "./richMarkdown";
import { useGhost } from "./Ghost";
import { CodeRunner, blockMenuItems, normalizeLanguage, type RunResult } from "./BlockTools";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import { htmlToBlocks } from "./importer";
import { useRelayout } from "./relayout";

/** Tout ce qui reste à enregistrer, dans tous les éditeurs ouverts (appelé par l'app Mac avant de quitter). */
const flushers = new Set<() => Promise<void>>();
(window as any).amphiFlush = () =>
  Promise.all([...flushers].map((flush) => flush().catch(() => undefined)))
    .then(() => saveUnsaved())
    .then(() => true);

/** Pour les autres vues qui enregistrent (tableau blanc) : leur dernier état part aussi avant de quitter. */
export function registerFlusher(flush: () => Promise<void>) {
  flushers.add(flush);
  return () => void flushers.delete(flush);
}

/** Instantané de la page avant une modification par l'IA (au plus une fois par minute). */
const lastSnapshot = new Map<string, number>();
function snapshotBeforeAI(pageId: string) {
  if (Date.now() - (lastSnapshot.get(pageId) ?? 0) < 60_000) return;
  lastSnapshot.set(pageId, Date.now());
  void call("snapshot", { pageId }).catch(() => undefined);
}

/** Collage enrichi envoyé par l'app Mac : l'éditeur qui a le curseur le prend. */
type PasteTarget = { contains(node: Node | null): boolean; paste(payload: { html: string; images: number; source: string }): void };
const pasteTargets = new Set<PasteTarget>();
(window as any).amphiPaste = (payload: { html: string; images: number; source: string }) => {
  const focus = document.activeElement;
  const anchor = window.getSelection()?.anchorNode ?? null;
  for (const target of pasteTargets) {
    if (target.contains(focus) || target.contains(anchor)) {
      // Le titre de la page est un champ texte : on laisse le collage normal.
      if (focus instanceof HTMLTextAreaElement || focus instanceof HTMLInputElement) return false;
      target.paste(payload);
      return true;
    }
  }
  return false;
};
import {
  BLOCK_ACTIONS,
  blockPrompt,
  EXPLAIN_ACTION,
  explainPrompt,
  isQuestion,
  CHART_ACTION,
  CODE_ACTIONS,
  cleanLatex,
  cleanMarkdown,
  currentEngine,
  getAutoTranscribe,
  ENGINE_LABEL,
  getJobs,
  parseJsonReply,
  removeJob,
  SLIDE_ACTION,
  startJob,
  structuredPrompt,
  FORMAT_ACTION,
  TRANSCRIBE_ACTION,
  useJobs,
  type AIAction,
  type Job,
} from "./ai";

export type EditorHandle = {
  insertImage(url: string): void;
  flush(): Promise<void>;
  /** Page renommée ailleurs (barre latérale) : le titre affiché suit, sinon la frappe suivante remettrait l'ancien. */
  setMeta(next: { title?: string; icon?: string }): void;
  markdown(): string;
  imageUrls(): string[];
  openAI(customOnly?: boolean): void;
  slidesToNotes(): number;
  transcribe(raw?: boolean): boolean;
  blockToChart(): void;
  /** Corrige (fix) ou met en forme (format) la sélection, sinon toute la page, par morceaux. */
  rework(kind: "fix" | "format"): number;
  /** Toutes les images de la page : texte à la place (replace), texte sous l'image (keep) ou texte brut local (raw). */
  transcribeAll(mode: "replace" | "keep" | "raw"): number;
  acceptAll(): number;
  /** HTML rendu de la page, pour l'export. */
  element(): HTMLElement | null;
  /** Panneau Assistant : applique un résultat, relance une demande sur des blocs, montre les blocs concernés. */
  applyJob(job: Job, how: "replace" | "insert" | "answer"): void;
  /** Ouvre la zone de dessin : une formule écrite à la main devient un bloc LaTeX. */
  drawMath(): void;
  /** Cite un document au curseur (« 📄 CM4.pdf · p. 12 »), avec le passage sélectionné en citation s'il y en a un. */
  insertFileRef(ref: { fileId: string; name: string; page: number; quote?: string }): void;
  askAI(custom: string, blockIds?: string[]): boolean;
  revealBlocks(blockIds: string[]): void;
  /** Ajoute sous la page ce que le cours enregistré contient et que les notes n'ont pas. */
  completeFromLecture(transcript: string, title: string): boolean;
  /** Insère la transcription (repliée sous un titre) à la fin de la page. */
  insertTranscript(segments: Segment[], title: string): void;
  /** Blocs actuels de la page (pour l'export). */
  blocks(): any[];
  title(): string;
  /** Insère du Markdown enrichi sous le curseur (réponse de la recherche rapide…). */
  insertMarkdown(markdown: string): void;
};

type Props = {
  page: Page;
  dark: boolean;
  header?: ReactNode;
  onMetaChange(id: string, title: string, icon: string): void;
  onSaving(state: "saving" | "saved" | "error"): void;
  onToast(message: string, action?: { label: string; run(): void }): void;
  /** Page racine du cours, pour la prédiction du mot suivant. */
  courseRootId?: string;
  prediction?: boolean;
  /** Vue « Mise en page » : feuilles A4, comme à l'export. */
  sheet?: boolean;
  /** Les résultats de l'IA s'affichent dans le panneau Assistant, à droite, plutôt que sur la page. */
  aiPanel?: boolean;
  /** Enregistrements du cours liés à cette page (repères « réécouter ce moment »). */
  recordings?: RecordingMeta[];
  onPlayRecording?(id: string, at: number): void;
};

/** Texte brut d'un document BlockNote, pour la recherche. */
export function blocksToText(blocks: any[]): string {
  const out: string[] = [];
  const inline = (content: any[]): string =>
    content
      .map((c) =>
        c.type === "text"
          ? c.text
          : c.type === "pageLink"
            ? (c.props?.title ?? "")
            : c.type === "fileRef"
              ? `${c.props?.name ?? ""}${c.props?.page ? ` p. ${c.props.page}` : ""}`
              : Array.isArray(c.content)
                ? inline(c.content)
                : "",
      )
      .join("");
  const walk = (list: any[]) => {
    for (const block of list) {
      if (Array.isArray(block.content)) out.push(inline(block.content));
      else if (block.content?.type === "tableContent")
        for (const row of block.content.rows)
          for (const cell of row.cells) out.push(inline(Array.isArray(cell) ? cell : cell.content ?? []));
      if (block.props?.caption) out.push(block.props.caption);
      if (block.type === "chart") out.push(block.props.title, block.props.data);
      walk(block.children ?? []);
    }
  };
  walk(blocks);
  return out.filter(Boolean).join("\n");
}

/** Titre : ↓ passe au texte depuis la dernière ligne ; sur un titre de plusieurs lignes, il descend d'abord dans le titre. */
function titleAtEnd(el: HTMLTextAreaElement): boolean {
  const lines = Math.round(el.scrollHeight / (parseFloat(getComputedStyle(el).lineHeight) || el.scrollHeight));
  return lines <= 1 || (el.selectionStart === el.value.length && el.selectionEnd === el.value.length);
}

/** Vrai si le curseur est au tout début du premier bloc. Dans un tableau : au début d'une cellule de la première ligne. */
function atPageStart(state: any): boolean {
  const { $from, empty } = state.selection;
  if (!(empty || state.selection.node) || $from.parentOffset !== 0) return false;
  for (let depth = $from.depth; depth > 0; depth--) {
    // La position dans une ligne de tableau (la cellule) est libre ; partout ailleurs, il ne doit rien y avoir avant.
    if ($from.node(depth - 1).type.name === "tableRow") continue;
    if ($from.index(depth - 1) > 0) return false;
  }
  return true;
}

function allBlocks(blocks: any[]): any[] {
  return blocks.flatMap((b) => [b, ...allBlocks(b.children ?? [])]);
}

function parseContent(content: string): any[] | undefined {
  try {
    const blocks = JSON.parse(content);
    return Array.isArray(blocks) && blocks.length > 0 ? blocks : undefined;
  } catch {
    return undefined;
  }
}

export async function fileToBase64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Rien d'écrit : ni texte, ni lien, ni page ou document cité. Un tableau (contenu d'une autre forme) n'est jamais vide. */
const isBlank = (content: any) => Array.isArray(content) && content.every((c: any) => c.type === "text" && !c.text?.trim());
/** Bloc sans texte ni bloc rangé dessous : on peut le remplacer sans rien perdre. */
const isEmptyText = (block: any) => isBlank(block?.content) && !block.children?.length;
const isEmptyBlock = (block: any) => block?.type === "paragraph" && isEmptyText(block);

const LIST_TYPES = new Set(["bulletListItem", "numberedListItem", "checkListItem", "toggleListItem"]);

/** Collage enrichi qui n'est que du texte : à l'endroit du curseur, à la place de la sélection. Faux : à insérer en blocs. */
function pasteText(editor: any, blocks: any[]): boolean {
  const all = allBlocks(blocks);
  if (!all.every((b) => editor.schema.blockSchema[b.type]?.content === "inline")) return false;
  const { selection } = editor.prosemirrorState;
  if ("node" in selection) return false;
  if (selection.$from.parent.type.spec.code) {
    const line = (b: any) => (typeof b.content === "string" ? b.content : (b.content ?? []).map((c: any) => c.text ?? c.content?.map((t: any) => t.text).join("") ?? "").join(""));
    return editor.prosemirrorView.pasteText(all.map(line).join("\n").replace(/\u00a0/g, " "));
  }
  if (blocks.some((b) => LIST_TYPES.has(b.type))) return false;
  // Sur une puce, plusieurs paragraphes se rangent dessous (insertAtCursor) ; un mot ou une phrase s'écrit dedans.
  const current = editor.getTextCursorPosition().block;
  if (LIST_TYPES.has(current.type) && blocks.length > 1) return false;
  if (current.type !== "paragraph" && blocks.length > 1 && isEmptyText(current)) {
    // Titre ou encadré vide : le premier paragraphe le remplit, les autres suivent.
    editor.transact(() => {
      editor.updateBlock(current, { content: blocks[0].content });
      const added = editor.insertBlocks(blocks.slice(1), current, "after");
      editor.setTextCursorPosition(added[added.length - 1], "end");
    });
    return true;
  }
  editor.pasteHTML(editor.blocksToFullHTML(blocks), true);
  return true;
}

/**
 * Insère des blocs au curseur sans casser une liste. Dans une liste, une photo ou un collage qui n'est pas
 * lui-même une liste se range sous la puce (en retrait) : la liste et sa numérotation continuent.
 * Renvoie les blocs insérés.
 */
function insertAtCursor(editor: any, blocks: any[]): any[] {
  const current = editor.getTextCursorPosition().block as any;
  const allList = blocks.every((b) => LIST_TYPES.has(b.type));
  // Une liste collée sur une puce vide prend sa place.
  if (allList && LIST_TYPES.has(current?.type) && isEmptyText(current)) return editor.replaceBlocks([current], blocks).insertedBlocks;
  if (LIST_TYPES.has(current?.type) && !allList) {
    // Puce vide (on vient d'appuyer sur Entrée) : sous la puce précédente, et la puce vide reste pour continuer.
    const previous = editor.getTextCursorPosition().prevBlock as any;
    const host = isEmptyText(current) && previous && LIST_TYPES.has(previous.type) ? previous : current;
    const before = new Set((host.children ?? []).map((b: any) => b.id));
    const atStart = host === current;
    const children = atStart ? [...blocks, ...(host.children ?? [])] : [...(host.children ?? []), ...blocks];
    editor.updateBlock(host, { children });
    return (editor.getBlock(host.id)?.children ?? []).filter((b: any) => !before.has(b.id));
  }
  if (isEmptyBlock(current)) return editor.replaceBlocks([current], blocks).insertedBlocks;
  return editor.insertBlocks(blocks, current, "after");
}

/**
 * Insère les blocs choisis dans le menu « / », curseur là où l'on continue à écrire. La ligne où l'on a tapé « / »
 * est remplacée si elle est vide ; ce qui est rangé dessous est gardé. Dans une liste, voir insertAtCursor.
 */
function insertFromMenu(editor: any, blocks: any[]): any[] {
  return editor.transact(() => {
    const { block: current, prevBlock } = editor.getTextCursorPosition() as any;
    const blank = isBlank(current.content);
    const inList = LIST_TYPES.has(current.type) && !(blank && !LIST_TYPES.has(prevBlock?.type));
    const inserted = inList ? insertAtCursor(editor, blocks) : blank ? replaceLine(editor, current, blocks) : editor.insertBlocks(blocks, current, "after");
    const last = inserted[inserted.length - 1];
    // Graphique, formule… sous une puce : on continue sur la puce.
    if (inList && editor.schema.blockSchema[last?.type]?.content === "none") editor.setTextCursorPosition(editor.getBlock(current.id) ?? current, "end");
    else continueAfter(editor, inserted);
    return inserted;
  });
}

/** Entrées d'origine qui posent un bloc sans texte : celles de BlockNote rendent ⌘Z inopérant pour toute la suite. */
const FILE_KEYS = new Set(["image", "video", "audio", "file"]);
function defaultMenuItems(editor: any) {
  return getDefaultReactSlashMenuItems(editor).map((item: any) => {
    if (item.key !== "divider" && !FILE_KEYS.has(item.key)) return item;
    return {
      ...item,
      onItemClick: () => {
        const [block] = insertFromMenu(editor, [{ type: item.key }]);
        if (block && FILE_KEYS.has(item.key)) editor.getExtension(FilePanelExtension)?.showMenu(block.id);
      },
    };
  });
}

const cell = (text: string, bold = false) => [{ type: "text", text, styles: bold ? { bold: true } : {} }];

const SWOT_TABLE = {
  type: "table",
  content: {
    type: "tableContent",
    headerRows: 1,
    rows: [
      { cells: [cell("Forces 💪", true), cell("Faiblesses ⚠️", true)] },
      { cells: [cell(""), cell("")] },
      { cells: [cell("Opportunités 🚀", true), cell("Menaces 🌩️", true)] },
      { cells: [cell(""), cell("")] },
    ],
  },
};

const PESTEL_TABLE = {
  type: "table",
  content: {
    type: "tableContent",
    headerRows: 1,
    rows: [
      { cells: [cell("Facteur", true), cell("Constats", true), cell("Impact", true)] },
      ...["Politique", "Économique", "Socioculturel", "Technologique", "Écologique", "Légal"].map((f) => ({
        cells: [cell(f, true), cell(""), cell("")],
      })),
    ],
  },
};

/** Poignée ⋮⋮ : une fois le menu fermé ou le bloc déposé, le curseur revient dans la page (⌘Z et la frappe étaient perdus). */
function backToPage(editor: any) {
  window.setTimeout(() => {
    const focus = document.activeElement;
    if (!focus || focus === document.body || focus.closest(".bn-side-menu, .bn-menu-dropdown")) editor.focus();
  }, 30);
}

function BackToPageOnClose() {
  const editor = useBlockNoteEditor<any, any, any>();
  useEffect(() => () => backToPage(editor), [editor]);
  return null;
}

/** Entrées IA dans le menu de la poignée ⋮⋮ d'un bloc. */
function AIDragHandleItems({ onOpen }: { onOpen(blockId: string, action?: AIAction): void }) {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor<any, any, any>();
  const block = useExtensionState(SideMenuExtension, { editor, selector: (state: any) => state?.block });
  if (!block) return null;
  const quick = block.type === "image" ? [TRANSCRIBE_ACTION, SLIDE_ACTION] : BLOCK_ACTIONS.slice(0, 2);
  return (
    <>
      <Components.Generic.Menu.Item className="bn-menu-item ai-drag-item" onClick={() => onOpen(block.id)}>
        ✦ Demander à l'IA…
      </Components.Generic.Menu.Item>
      {quick.map((action) => (
        <Components.Generic.Menu.Item key={action.id} className="bn-menu-item ai-drag-item" onClick={() => onOpen(block.id, action)}>
          {action.icon} {action.label}
        </Components.Generic.Menu.Item>
      ))}
    </>
  );
}

function AIToolbarButton({ onOpen }: { onOpen(): void }) {
  const Components = useComponentsContext()!;
  return (
    <Components.FormattingToolbar.Button className="ai-toolbar-button" mainTooltip="Demander à l'IA (⌘J)" onClick={onOpen} label="IA">
      <Sparkles size={14} /> IA
    </Components.FormattingToolbar.Button>
  );
}

/** Actions qui apparaissent sur une image : la transcrire (le texte compte plus que la photo). */
function ImageActions({
  container,
  recent,
  onTranscribe,
  onRaw,
}: {
  container: HTMLElement | null;
  recent: string | null;
  onTranscribe(blockId: string): void;
  onRaw(blockId: string): void;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const [box, setBox] = useState<{ top: number; right: number } | null>(null);
  const jobs = useJobs();
  const target = hover ?? recent;

  useEffect(() => {
    if (!container) return;
    const onMove = (e: MouseEvent) => {
      const outer = (e.target as Element).closest?.(".bn-block-outer");
      const isImage = outer?.querySelector(":scope > .bn-block > .bn-block-content[data-content-type='image']");
      if (outer && isImage) setHover(outer.getAttribute("data-id"));
      else if (!(e.target as Element).closest?.(".image-actions")) setHover(null);
    };
    container.addEventListener("mousemove", onMove);
    container.addEventListener("mouseleave", () => setHover(null));
    return () => container.removeEventListener("mousemove", onMove);
  }, [container]);

  useEffect(() => {
    if (!target) setBox(null);
  }, [target]);
  useRelayout(container, Boolean(target), () => {
    if (!container || !target) return;
    const img = container.querySelector(`.bn-block-outer[data-id="${CSS.escape(target)}"] img`);
    const origin = container.getBoundingClientRect();
    const rect = img?.getBoundingClientRect();
    const next = rect && rect.width ? { top: rect.top - origin.top + 8, right: origin.right - rect.right + 8 } : null;
    setBox((prev) => (prev && next && prev.top === next.top && prev.right === next.right ? prev : next));
  }, { key: target ?? "" });

  if (!target || !box || jobs.some((j) => j.blockIds.includes(target))) return null;
  return (
    <div className={`image-actions${target === recent && !hover ? " recent" : ""}`} style={{ top: box.top, right: box.right }}>
      <button className="primary" onClick={() => onTranscribe(target)} title="Transcrire le texte avec l'IA et remplacer l'image (⇧⌘E)">
        <ScanText size={14} /> Transcrire <kbd>⇧⌘E</kbd>
      </button>
      <button onClick={() => onRaw(target)} title="Texte brut lu sur l'image, instantané et hors ligne (⌥⌘E)">
        <Type size={14} /> Texte brut
      </button>
    </div>
  );
}

export const PageEditor = forwardRef<EditorHandle, Props>(function PageEditor(
  { page, dark, header, onMetaChange, onSaving, onToast, courseRootId, prediction = true, recordings, onPlayRecording, sheet = false, aiPanel = false },
  ref,
) {
  const [title, setTitle] = useState(page.title);
  const [icon, setIcon] = useState(page.icon);
  const [picking, setPicking] = useState(false);
  const [aiTarget, setAiTarget] = useState<AIMenuTarget | null>(null);
  const [inking, setInking] = useState(false);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [recentImage, setRecentImage] = useState<string | null>(null);
  const [blockMenu, setBlockMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  // Mise en page : la feuille rétrécit si la fenêtre est trop étroite pour un A4 en taille réelle.
  const [sheetZoom, setSheetZoom] = useState(1);
  useEffect(() => {
    if (!sheet || !container) return;
    const scroller = container.closest(".scroll") as HTMLElement | null;
    if (!scroller) return;
    const fit = () => setSheetZoom(Math.min(1, Math.max(0.5, (scroller.clientWidth - 48) / PAGE_W)));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [sheet, container]);
  const latest = useRef({ title: page.title, icon: page.icon });
  const timer = useRef<number | undefined>(undefined);
  const dirty = useRef(false);

  const editor = useCreateBlockNote(
    {
      schema,
      extensions: [syntaxHighlighter, blockKeys],
      // ⇥ décale les blocs même quand la barre de mise en forme est affichée (plusieurs puces sélectionnées).
      tabBehavior: "prefer-indent",
      _tiptapOptions: { editorProps: { transformCopied: copiedBlocks } },
      initialContent: parseContent(page.content) as any,
      dictionary: { ...fr, placeholders: { ...fr.placeholders, default: "Écris, ou tape « / » pour les outils et « @ » pour citer une page" } },
      tables: { splitCells: true, cellBackgroundColor: true, cellTextColor: true, headers: true },
      // Images : dans la page. Autres fichiers (PDF, Word…) : rangés avec la page.
      uploadFile: async (file: File) => {
        if (file.type.startsWith("image/")) {
          return call<string>("uploadImage", { pageId: page.id, data: await fileToBase64(file) });
        }
        const row = await call<{ id: string; ext: string; name: string }>("importFileData", {
          pageId: page.id,
          name: file.name,
          data: await fileToBase64(file),
        });
        return { url: `amphi://file/${row.id}.${row.ext}`, name: row.name };
      },
    },
    [page.id],
  );

  const lastMarkdown = useRef(Date.now());
  /** Contenu du dernier enregistrement, quand sa copie Markdown reste à faire. */
  const markdownDue = useRef<string | null>(null);
  const markdownTimer = useRef<number | undefined>(undefined);
  const saving = useRef<Promise<void> | null>(null);
  const failures = useRef(0);

  /**
   * Enregistre si besoin. `force` : copie Markdown aussi. C'est le plus coûteux (à-coup sensible sur une longue page) :
   * sinon elle attend une vraie pause, ou au plus une minute de frappe continue.
   */
  const save = async (force = false): Promise<void> => {
    window.clearTimeout(timer.current);
    // Boucle : un autre appel en attente a pu lancer son enregistrement juste avant nous, il faut l'attendre aussi
    // (sinon l'app quittait ou changeait de page en croyant la dernière frappe enregistrée).
    while (saving.current) await saving.current;
    if (!dirty.current) {
      // Rien de neuf, mais le dernier enregistrement a pu échouer.
      if (force && (await saveUnsaved(page.id))) await copyMarkdown();
      return;
    }
    dirty.current = false;
    window.clearTimeout(markdownTimer.current);
    const blocks = editor.document;
    let markdown: string | undefined;
    if (force || Date.now() - lastMarkdown.current > 60_000) {
      try {
        markdown = editor.blocksToMarkdownLossy(blocks);
        lastMarkdown.current = Date.now();
      } catch {
        markdown = undefined;
      }
    }
    const content = JSON.stringify(blocks);
    markdownDue.current = !force && markdown === undefined ? content : null;
    if (markdownDue.current) markdownTimer.current = window.setTimeout(() => void save(true), 3000);
    const attempt = saveText({
      id: page.id,
      title: latest.current.title,
      icon: latest.current.icon,
      content,
      plain: blocksToText(blocks as any[]),
      markdown,
    }).then((saved) => {
      if (saved) {
        failures.current = 0;
        if (!dirty.current) onSaving("saved");
        // Écrire dans ses notes compte pour la série du jour.
        void markActive();
        return;
      }
      // Échec : le texte est gardé et réessayé à part (bridge.ts), même si l'on quitte la page.
      window.clearTimeout(markdownTimer.current);
      failures.current += 1;
      onSaving("error");
      if (failures.current === 1) onToast("Enregistrement impossible pour l'instant, nouvelle tentative…");
    });
    saving.current = attempt;
    await attempt;
    saving.current = null;
  };

  /** Copie Markdown d'une version déjà enregistrée. Rien n'est écrit si la page a changé entre-temps (agent, restauration, renommage…). */
  const copyMarkdown = async (): Promise<void> => {
    window.clearTimeout(markdownTimer.current);
    const content = markdownDue.current;
    if (!content) return;
    markdownDue.current = null;
    try {
      const blocks = editor.document;
      const { title, icon } = latest.current;
      const stored = await call<Page | null>("getPage", { id: page.id });
      if (dirty.current || saving.current || stored?.content !== content || stored.title !== title || stored.icon !== icon) return;
      const markdown = editor.blocksToMarkdownLossy(blocks);
      lastMarkdown.current = Date.now();
      await call("savePage", { id: page.id, title, icon, content, plain: blocksToText(blocks as any[]), markdown });
    } catch {
      // La copie se refera au prochain enregistrement.
    }
  };

  // Une nouvelle tentative a réussi : tout est écrit, sauf ce qu'on est en train de taper.
  useEffect(() => {
    const onSaved = () => {
      failures.current = 0;
      if (dirty.current || saving.current) return;
      void markActive();
      if (markdownDue.current) markdownTimer.current = window.setTimeout(() => void save(true), 3000);
    };
    window.addEventListener("amphi:saved", onSaved);
    return () => window.removeEventListener("amphi:saved", onSaved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.id]);

  // Auteurs cités : repérés quelques secondes après la dernière frappe, sur les blocs qu'on vient d'écrire.
  // Le bloc où se trouve le curseur attend qu'on en sorte : le texte ne bouge jamais sous la frappe.
  const touched = useRef(new Set<string>());
  const authorsDone = useRef(new Set<string>());
  const authorsTimer = useRef<number | undefined>(undefined);
  const authorsSoon = () => {
    window.clearTimeout(authorsTimer.current);
    if (!touched.current.size) return;
    authorsTimer.current = window.setTimeout(() => {
      if (editor.prosemirrorView?.composing) return authorsSoon();
      try {
        const current = editor.prosemirrorView?.hasFocus() ? editor.getTextCursorPosition().block.id : null;
        const ready = new Set([...touched.current].filter((id) => id !== current));
        ready.forEach((id) => touched.current.delete(id));
        markAuthors(editor, ready, authorsDone.current);
      } catch {
        // Une passe ratée ne doit jamais gêner la frappe.
      }
    }, 2500);
  };
  useEffect(() => {
    const stops = [editor.onSelectionChange(authorsSoon), editor.onFocusChange(authorsSoon)];
    return () => {
      stops.forEach((stop) => stop?.());
      window.clearTimeout(authorsTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  const schedule = () => {
    // Pendant l'enregistrement du cours, le bloc où l'on écrit reçoit l'instant du cours.
    try {
      const id = editor.getTextCursorPosition().block.id;
      markBlock(page.id, id);
      touched.current.add(id);
    } catch {
      // Pas de curseur (changement venu d'ailleurs) : rien à marquer.
    }
    authorsSoon();
    dirty.current = true;
    onSaving("saving");
    window.clearTimeout(timer.current);
    window.clearTimeout(markdownTimer.current);
    timer.current = window.setTimeout(() => void save(), 400);
  };

  // Enregistre ce qui reste en attente : changement de page, d'app, fermeture, et toutes les 5 s par sécurité.
  useEffect(() => {
    const flush = () => save(true);
    const onHide = () => void save(true);
    const onVisibility = () => document.visibilityState === "hidden" && void save(true);
    flushers.add(flush);
    window.addEventListener("pagehide", onHide);
    window.addEventListener("blur", onHide);
    document.addEventListener("visibilitychange", onVisibility);
    const interval = window.setInterval(() => dirty.current && void save(), 5000);
    return () => {
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("blur", onHide);
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearInterval(interval);
      // Le dernier enregistrement part maintenant, mais peut en attendre un autre : jusqu'à ce qu'il soit écrit,
      // quitter l'app ou relire la page (amphiFlush) doit encore l'attendre.
      void save(true).finally(() => void flushers.delete(flush));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.id]);

  // Nouvelle page vide : on commence par le titre.
  useEffect(() => {
    if (!page.title && !parseContent(page.content)) titleRef.current?.focus();
    else editor.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.id]);

  // Le titre s'ajuste à son texte, et aussi à la largeur : en écran divisé, la page rétrécit d'un coup
  // (sans ce recalcul, le titre gardait la hauteur prise au moment le plus étroit).
  useEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    let width = 0;
    const fit = () => {
      el.style.height = "0px";
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [title]);

  const updateMeta = (next: { title?: string; icon?: string }) => {
    latest.current = { ...latest.current, ...next };
    if (next.title !== undefined) setTitle(next.title);
    if (next.icon !== undefined) setIcon(next.icon);
    onMetaChange(page.id, latest.current.title, latest.current.icon);
    schedule();
  };

  // --- IA ----------------------------------------------------------------

  const blockRect = (ids: string[]) => {
    const rects = ids
      .map((id) => document.querySelector(`.bn-block-outer[data-id="${CSS.escape(id)}"]`)?.getBoundingClientRect())
      .filter((r): r is DOMRect => Boolean(r));
    if (!rects.length) return { top: window.innerHeight / 3, bottom: window.innerHeight / 3, left: window.innerWidth / 3 };
    const first = rects[0];
    return { top: first.top, bottom: Math.min(first.bottom, first.top + 60), left: first.left };
  };

  const runAI = (blockIds: string[], action: AIAction, custom: string) => {
    const blocks = blockIds.map((id) => editor.getBlock(id)).filter(Boolean) as any[];
    if (!blocks.length) return;
    // Graphique, schéma ou formule : l'agent modifie directement ses données.
    const single = blocks.length === 1 ? blocks[0] : null;
    if (single && ["chart", "diagram", "math"].includes(single.type) && (action.id === "custom" || action.id === "write")) {
      const request = structuredPrompt(single.type, single.props, custom);
      startJob({
        pageId: page.id,
        kind: "block",
        blockIds,
        mode: "replace",
        action: { ...action, id: "structured" },
        custom,
        label: custom,
        target: single.type,
        source: JSON.stringify(single.props),
        excerpt: single.type === "chart" ? `Graphique ${single.props?.title ?? ""}`.trim() : single.type === "diagram" ? "Schéma" : "Formule",
        engine: currentEngine(),
        request: { ...request, images: [], attachImages: false },
      });
      return;
    }
    // Une question sur le passage (« explique-moi… », « c'est quoi … ? ») : une réponse à lire, rien à appliquer.
    if (action.id === "explain" || (action.id === "custom" && isQuestion(custom))) {
      const passage = editor.blocksToMarkdownLossy(blocks);
      const question = action.id === "explain" ? EXPLAIN_ACTION.instruction : custom;
      startJob({
        pageId: page.id,
        kind: "block",
        blockIds,
        excerpt: blocksToText(blocks).replace(/\s+/g, " ").trim().slice(0, 280),
        mode: "answer",
        action: EXPLAIN_ACTION,
        custom,
        label: action.id === "explain" ? EXPLAIN_ACTION.label : custom,
        engine: currentEngine(),
        request: { ...explainPrompt(question, latest.current.title, passage, editor.blocksToMarkdownLossy(editor.document)), images: [], attachImages: false },
      });
      return;
    }
    const write = action.id === "write";
    const markdown = write ? "" : editor.blocksToMarkdownLossy(blocks);
    const context = write ? editor.blocksToMarkdownLossy(editor.document) : "";
    const images = allBlocks(blocks).filter((b) => b.type === "image" && b.props?.url).map((b) => b.props.url as string);
    const request = blockPrompt(action, custom, latest.current.title, markdown, context);
    startJob({
      pageId: page.id,
      kind: "block",
      blockIds,
      excerpt: blocksToText(blocks).replace(/\s+/g, " ").trim().slice(0, 280),
      source: editor.blocksToMarkdownLossy(blocks),
      mode: action.id === "slide" || action.id === "chart" ? "insert" : "replace",
      action,
      custom,
      label: action.id === "custom" || action.id === "write" ? custom : action.label,
      engine: currentEngine(),
      request: { ...request, images, attachImages: images.length > 0 },
    });
  };

  /** Blocs sélectionnés (⌘A compris), sans doublon parent/enfant ; null s'il n'y a qu'un curseur. */
  const selectedBlocks = (): any[] | null => {
    const state = editor.prosemirrorState;
    const { from, to } = state.selection;
    if (to - from > 0 && from <= 3 && to >= state.doc.content.size - 3) return editor.document as any[];
    const selected = editor.getSelection()?.blocks as any[] | undefined;
    if (!selected?.length) return null;
    const nested = new Set(selected.flatMap((b) => allBlocks(b.children ?? []).map((c) => c.id)));
    return selected.filter((b) => !nested.has(b.id));
  };

  const openAI = (opts: { blockIds?: string[]; action?: AIAction; customOnly?: boolean } = {}) => {
    markStep("ai");
    let ids = opts.blockIds;
    if (!ids) {
      const selected = selectedBlocks();
      ids = selected?.length ? selected.map((b) => b.id) : [editor.getTextCursorPosition().block.id];
    }
    const blocks = ids.map((id) => editor.getBlock(id)).filter(Boolean) as any[];
    if (!blocks.length) return;
    if (opts.action) return runOnSelection(blocks, opts.action, "");
    setAiTarget({
      blockIds: ids,
      rect: blockRect(ids),
      write: blocks.length === 1 && isEmptyBlock(blocks[0]),
      image: blocks.some((b) => b.type === "image"),
      customOnly: opts.customOnly,
    });
  };

  // Barre de mise en forme et poignée : toujours les mêmes composants. Recréés à chaque changement de la page,
  // ils se refermaient dès la première lettre tapée dans la légende d'une image.
  const openAIRef = useRef(openAI);
  openAIRef.current = openAI;
  const [{ Toolbar, BlockHandle }] = useState(() => {
    const HandleMenu = () => (
      <DragHandleMenu>
        <AIDragHandleItems onOpen={(blockId, action) => openAIRef.current({ blockIds: [blockId], action })} />
        <RemoveBlockItem>Supprimer</RemoveBlockItem>
        <BlockColorsItem>Couleurs</BlockColorsItem>
        <BackToPageOnClose />
      </DragHandleMenu>
    );
    return {
      Toolbar: () => (
        <FormattingToolbar>
          <AIToolbarButton key="ai" onOpen={() => openAIRef.current()} />
          {getFormattingToolbarItems()}
        </FormattingToolbar>
      ),
      BlockHandle: (props: SideMenuProps) => <SideMenu {...props} dragHandleMenu={HandleMenu} />,
    };
  });

  // Page ouverte : un agent qui la modifie passe par cet éditeur (curseur gardé, ⌘Z possible).
  useEffect(() => registerLiveEditor(page.id, { editor, flush: () => save(true) }), [editor]); // eslint-disable-line react-hooks/exhaustive-deps

  const applyJob = (job: Job, how: "replace" | "insert" | "answer") => {
    if (how === "answer" || job.mode === "answer") return;
    let parsed: any[];
    if (job.action.id === "structured") {
      snapshotBeforeAI(page.id);
      const block = editor.getBlock(job.blockIds[0]) as any;
      if (!block) return onToast("Cet élément n'existe plus dans la page : copie la réponse depuis le panneau.");
      const text = cleanMarkdown(job.result ?? "").replace(/^```\w*\n?|```$/g, "").trim();
      try {
        let props: Record<string, string>;
        if (job.target === "chart") {
          const spec = parseJsonReply<Record<string, string>>(text);
          props = { kind: spec.kind ?? block.props.kind, title: spec.title ?? "", unit: spec.unit ?? "", data: spec.data ?? block.props.data };
        } else {
          const code = job.target === "diagram" ? text : cleanLatex(text);
          if (!code) throw new Error("vide");
          props = job.target === "diagram" ? { code } : { latex: code };
        }
        editor.transact((tr) => {
          newUndoStep(tr);
          if (job.source === undefined || job.source === JSON.stringify(block.props)) editor.updateBlock(block, { props } as any);
          else {
            editor.insertBlocks([{ type: block.type, props } as any], block, "after");
            onToast("Tu as modifié cet élément entre-temps : la version de l'IA est ajoutée dessous.");
          }
        });
      } catch {
        onToast("Réponse illisible, rien n'a été changé.");
      }
      return removeJob(job.id);
    }
    if (job.action.id === "chart") {
      try {
        const spec = parseJsonReply<{ kind: string; title: string; unit: string; data: string }>(job.result ?? "");
        parsed = [{ type: "chart", props: { kind: spec.kind || "bar", title: spec.title || "", unit: spec.unit || "", data: spec.data || "" } }];
      } catch {
        onToast("L'agent n'a pas renvoyé de graphique lisible.");
        return removeJob(job.id);
      }
    } else {
      parsed = enrichBlocks(editor.tryParseMarkdownToBlocks(cleanMarkdown(job.result ?? "")) as any[]);
    }
    if (!parsed.length) {
      onToast("La réponse est vide, rien n'a été changé.");
      return removeJob(job.id);
    }
    const existing = job.atEnd ? editor.document.slice(-1) as any[] : job.blockIds.map((id) => editor.getBlock(id)).filter(Boolean) as any[];
    if (!existing.length) {
      // Le passage a été supprimé entre-temps : on ne colle pas la réponse au hasard, elle reste disponible.
      onToast("Ce passage n'existe plus dans la page : copie la réponse depuis le panneau et colle-la où tu veux.");
      return;
    }
    snapshotBeforeAI(page.id);
    // Passage modifié depuis la demande : la réponse va dessous, ce qui a été tapé n'est jamais effacé.
    const changed = how === "replace" && job.source !== undefined && job.source !== editor.blocksToMarkdownLossy(existing);
    if (changed) onToast("Tu as modifié ce passage entre-temps : la réponse est ajoutée dessous.");
    const inserted: any[] = editor.transact((tr) => {
      newUndoStep(tr);
      return how === "replace" && !changed
        ? (editor.replaceBlocks(existing, parsed) as any).insertedBlocks ?? []
        : (editor.insertBlocks(parsed, existing[existing.length - 1], "after") as any[]) ?? [];
    });
    removeJob(job.id);
    playSound("apply");
    glowBlocks(inserted.map((b: any) => b.id));
    // Les autres réponses sur ce même passage ne s'appliquent plus.
    getJobs()
      .filter((j) => j.id !== job.id && j.kind === "block" && j.pageId === page.id && j.status !== "running" && j.blockIds.some((b) => job.blockIds.includes(b)))
      .forEach((j) => removeJob(j.id));
    editor.focus();
  };

  const acceptLatest = () => {
    const job = [...getJobs()].reverse().find((j) => j.kind === "block" && j.pageId === page.id && j.status === "done" && j.mode !== "answer");
    if (job) applyJob(job, job.mode);
    return Boolean(job);
  };

  /**
   * Découpe une grande sélection en sections (on coupe aux titres), confiées chacune à un agent :
   * plus rapide qu'un seul gros envoi, et chaque section reste cohérente. Images, graphiques, schémas restent en place.
   */
  const CHUNKABLE = new Set(["paragraph", "heading", "bulletListItem", "numberedListItem", "checkListItem", "quote", "toggleListItem", "table", "codeBlock"]);
  const chunkBlocks = (source: any[]) => {
    const chunks: string[][] = [];
    let current: string[] = [];
    let size = 0;
    const flush = () => {
      if (current.length) chunks.push(current);
      current = [];
      size = 0;
    };
    for (const block of source) {
      if (!CHUNKABLE.has(block.type)) {
        flush();
        continue;
      }
      const text = blocksToText([block]);
      if (!text.trim() && !current.length) continue;
      const bigHeading = block.type === "heading" && (block.props?.level ?? 1) <= 2;
      const boldTitle = block.type === "paragraph" && Array.isArray(block.content) && block.content.length && block.content.every((c: any) => c.styles?.bold) && text.length < 90;
      if ((bigHeading && size > 1200) || ((block.type === "heading" || boldTitle) && size > 3000) || size > 6000) flush();
      current.push(block.id);
      size += text.length;
    }
    flush();
    return chunks;
  };

  /** Lance une action sur des blocs : directement si c'est court, par sections si c'est long. */
  const runOnSelection = (blocks: any[], action: AIAction, custom: string) => {
    const big = blocks.length > 12 || blocksToText(blocks).length > 4000;
    const chunkable = !["write", "structured", "slide", "transcribe", "chart", "explain"].includes(action.id) && !(action.id === "custom" && isQuestion(custom));
    if (!big || !chunkable) return runAI(blocks.map((b) => b.id), action, custom), 1;
    const chunks = chunkBlocks(blocks);
    chunks.forEach((ids) => runAI(ids, action, custom));
    onToast(`${action.id === "custom" ? custom : action.label} : ${chunks.length} sections confiées à ${ENGINE_LABEL[currentEngine()]} — ⇧⌘↵ pour tout accepter`);
    return chunks.length;
  };

  const rework = (kind: "fix" | "format") => {
    const source = selectedBlocks() ?? (editor.document as any[]);
    const action = kind === "fix" ? BLOCK_ACTIONS.find((a) => a.id === "fix")! : FORMAT_ACTION;
    const chunks = chunkBlocks(source);
    chunks.forEach((ids) => runAI(ids, action, ""));
    return chunks.length;
  };

  const acceptAll = () => {
    const done = getJobs().filter((j) => j.kind === "block" && j.pageId === page.id && j.status === "done" && j.mode !== "answer");
    // Une réponse retirée entre-temps (autre réponse appliquée sur le même passage) est sautée.
    // La plus récente d'abord : sur un même passage, c'est elle qui s'applique.
    let applied = 0;
    // Tout accepter est un seul geste : un seul ⌘Z le défait.
    editor.transact(() =>
      [...done].reverse().forEach((job) => {
        if (!getJobs().some((j) => j.id === job.id)) return;
        applyJob(job, job.mode);
        applied++;
      }),
    );
    return applied;
  };

  const insertRunOutput = async (blockId: string, result: RunResult) => {
    const block = editor.getBlock(blockId);
    if (!block) return;
    const blocks: any[] = [];
    const text = [result.stdout.trim(), result.stderr.trim()].filter(Boolean).join("\n");
    if (text) blocks.push({ type: "codeBlock", props: { language: "text" }, content: text });
    for (const src of result.images) {
      const url = await call<string>("uploadImage", { pageId: page.id, data: src.split(",")[1] });
      blocks.push({ type: "image", props: { url } });
    }
    if (blocks.length) editor.insertBlocks(blocks, block, "after");
  };

  // Clic droit sur un bloc spécial : menu avec l'IA. Le texte garde le menu de macOS (suggestions d'orthographe).
  const onContextMenu = (e: React.MouseEvent) => {
    const outer = (e.target as Element).closest?.(".bn-block-outer");
    // Le premier contenu trouvé est celui du bloc (graphique, schéma et formule ont un conteneur de plus).
    const content = outer?.querySelector(".bn-block-content");
    const type = content?.getAttribute("data-content-type") ?? "";
    if (!outer || !["chart", "diagram", "math", "image", "codeBlock"].includes(type)) return;
    e.preventDefault();
    const id = outer.getAttribute("data-id")!;
    const block = editor.getBlock(id) as any;
    const ask = () => openAI({ blockIds: [id], customOnly: ["chart", "diagram", "math"].includes(type) });
    const extra =
      type === "image"
        ? [
            { label: "Transcrire le texte", icon: <ScanText size={15} />, run: () => transcribe(id) },
            { label: "Texte brut (instantané)", icon: <Type size={15} />, run: () => void transcribeRaw(id) },
          ]
        : type === "codeBlock"
          ? [
              ...(["python", "r"].includes(normalizeLanguage(block?.props?.language ?? ""))
                ? [{ label: "Exécuter", icon: <Play size={15} />, run: () => window.dispatchEvent(new CustomEvent("amphi-run-code", { detail: id })) }]
                : []),
              ...CODE_ACTIONS.map((a) => ({ label: a.label, icon: <Braces size={15} />, run: () => runAI([id], a, "") })),
              { label: "Copier le code", icon: <Copy size={15} />, run: () => navigator.clipboard?.writeText(blocksToText([block])) },
            ]
          : [{ label: "Modifier à la main", icon: <Pencil size={15} />, run: () => (outer.querySelector(".block-edit, .chart-edit") as HTMLElement | null)?.click() }];
    setBlockMenu({
      x: e.clientX,
      y: e.clientY,
      items: blockMenuItems(type, { ask, remove: () => block && editor.removeBlocks([block]), extra }) as MenuItem[],
    });
  };

  const transcribeAll = (mode: "replace" | "keep" | "raw") => {
    const images = allBlocks(editor.document).filter((b) => b.type === "image" && b.props?.url);
    for (const image of images) {
      if (mode === "raw") void transcribeRaw(image.id);
      else runAI([image.id], mode === "replace" ? TRANSCRIBE_ACTION : SLIDE_ACTION, "");
    }
    return images.length;
  };

  useEffect(() => {
    const target: PasteTarget = {
      contains: (node) => Boolean(node && containerRef.current?.querySelector(".bn-editor")?.contains(node)),
      paste: ({ html, images, source }) => {
        const blocks = htmlToBlocks(html);
        if (!blocks.length) return onToast("Rien à coller.");
        if (pasteText(editor, blocks)) return;
        // Ce qui est collé remplace le texte sélectionné (un bloc sélectionné, lui, reste).
        if (!("node" in editor.prosemirrorState.selection)) editor._tiptapEditor.commands.deleteSelection();
        const inserted = editor.transact(() => {
          const current = editor.getTextCursorPosition().block as any;
          const inList = LIST_TYPES.has(current?.type) && !blocks.every((b: any) => LIST_TYPES.has(b.type));
          const added = insertAtCursor(editor, blocks);
          // Dans une liste, le curseur reste sur la puce pour continuer à écrire.
          const last = added[added.length - 1];
          if (inList) editor.setTextCursorPosition(editor.getBlock(current.id) ?? current, "end");
          else if (last && (schema.blockSchema as any)[last.type]?.content === "none") continueAfter(editor, added);
          else if (last) editor.setTextCursorPosition(last, "end");
          return added;
        });
        const imageIds = allBlocks(inserted).filter((b) => b.type === "image").map((b) => b.id);
        if (!images && !imageIds.length) return;
        const label = source === "rtf" ? "Pages" : source === "webarchive" || source === "html" ? "le document" : "le presse-papiers";
        if (getAutoTranscribe()) {
          imageIds.forEach((id) => runAI([id], TRANSCRIBE_ACTION, ""));
          onToast(`${imageIds.length} image${imageIds.length > 1 ? "s" : ""} collée${imageIds.length > 1 ? "s" : ""}, transcription en cours`);
        } else {
          onToast(`${imageIds.length} image${imageIds.length > 1 ? "s" : ""} collée${imageIds.length > 1 ? "s" : ""} depuis ${label}`, {
            label: "Ajouter le texte de chaque image",
            run: () => imageIds.forEach((id) => runAI([id], SLIDE_ACTION, "")),
          });
        }
      },
    };
    pasteTargets.add(target);
    return () => {
      pasteTargets.delete(target);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  useEffect(() => {
    if (!container) return;
    const onDragEnd = (e: DragEvent) => (e.target as Element).closest?.(".bn-side-menu") && backToPage(editor);
    container.addEventListener("dragend", onDragEnd);
    return () => container.removeEventListener("dragend", onDragEnd);
  }, [editor, container]);

  // « / » ou « @ » sans résultat : Entrée et les flèches vont au texte, comme si le menu n'était pas là.
  useEffect(() => (container ? passEmptyMenuKeys(editor, container) : undefined), [editor, container]);

  // --- Prédiction du mot suivant --------------------------------------------
  const containerRef = useRef<HTMLDivElement | null>(null);
  containerRef.current = container;
  const ghost = useGhost(courseRootId ?? page.id, prediction, (text) => editor.insertInlineContent([text] as any), () => containerRef.current);

  // --- Images : transcription ----------------------------------------------

  /** L'image visée : celle du curseur, sinon la dernière ajoutée, sinon la dernière de la page. */
  const targetImage = (): string | null => {
    const current = editor.getTextCursorPosition().block as any;
    if (current?.type === "image") return current.id;
    if (recentImage && editor.getBlock(recentImage)) return recentImage;
    const images = allBlocks(editor.document).filter((b) => b.type === "image");
    return images.length ? images[images.length - 1].id : null;
  };

  const transcribe = (blockId: string) => {
    setRecentImage(null);
    runAI([blockId], TRANSCRIBE_ACTION, "");
  };

  const transcribeRaw = async (blockId: string) => {
    setRecentImage(null);
    const block = editor.getBlock(blockId) as any;
    if (!block?.props?.url) return;
    const text = await call<string>("ocrImage", { url: block.props.url });
    if (!text.trim()) return onToast("Aucun texte trouvé sur l'image.");
    const paragraphs = text
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line) => ({ type: "paragraph", content: line }) as any);
    const current = editor.getBlock(blockId);
    if (current) editor.replaceBlocks([current], paragraphs);
    onToast("Texte de l'image inséré");
  };

  // Image collée ou glissée : on propose la transcription (ou on la lance si l'option est active).
  const imageAdded = (blockId: string) => {
    setRecentImage(blockId);
    if (getAutoTranscribe()) transcribe(blockId);
    else window.setTimeout(() => setRecentImage((id) => (id === blockId ? null : id)), 12000);
  };

  useEffect(
    () =>
      editor.onUploadEnd((blockId?: string) => {
        if (!blockId) return;
        const block = editor.getBlock(blockId) as any;
        if (block?.type === "image") imageAdded(blockId);
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editor],
  );

  useImperativeHandle(ref, () => ({
    completeFromLecture: (transcript: string, title: string) => {
      const last = editor.document[editor.document.length - 1] as any;
      if (!last) return false;
      const notes = editor.blocksToMarkdownLossy(editor.document).slice(0, 60_000);
      startJob({
        pageId: page.id,
        kind: "block",
        blockIds: [last.id],
        atEnd: true,
        mode: "insert",
        action: { id: "write", label: "Compléter avec le cours", icon: "🎙", instruction: "" },
        custom: "",
        label: "Compléments du cours",
        engine: currentEngine(),
        request: {
          system: [
            "Tu aides un étudiant à compléter ses notes de cours à partir de l'enregistrement du cours.",
            "On te donne ses notes et la transcription automatique horodatée (elle peut contenir des erreurs de reconnaissance).",
            "Écris UNIQUEMENT ce qui manque dans ses notes et qui compte : définitions, idées clés, exemples et chiffres, auteurs et dates, et surtout ce que le prof signale pour l'examen (« retenez », « au partiel », « c'est important »).",
            "Ne répète pas ce qui est déjà noté. N'invente rien : si la transcription est confuse, laisse tomber.",
            "Réponds en Markdown : un titre « ## Compléments du cours », puis des puces courtes, regroupées sous des sous-titres si besoin.",
            "Termine chaque puce par l'horodatage du passage entre crochets, par exemple [12:34].",
            "Signale ce qui tombe à l'examen avec un encadré : > [!important] …",
            "Réponds directement avec le Markdown, sans phrase d'introduction.",
          ].join("\n"),
          prompt: `# Mes notes\n\n${notes || "(pas encore de notes)"}\n\n# Transcription du cours « ${title} »\n\n${transcript.slice(0, 120_000)}`,
          images: [],
          attachImages: false,
        },
      });
      return true;
    },
    insertTranscript: (segments: Segment[], title: string) => {
      const last = editor.document[editor.document.length - 1] as any;
      const blocks = [
        {
          type: "heading",
          props: { level: 3, isToggleable: true },
          content: `Transcription — ${title}`,
          children: segments.map((seg) => ({ type: "paragraph", content: [{ type: "text", text: `${clock(seg.start)}  `, styles: { textColor: "gray" } }, { type: "text", text: seg.text, styles: {} }] })),
        },
      ];
      if (last) editor.insertBlocks(blocks as any, last, "after");
    },
    flush: () => save(true),
    setMeta: updateMeta,
    applyJob,
    askAI: (custom: string, blockIds?: string[]) => {
      // La sélection du moment d'abord, sinon les blocs de la demande précédente, sinon le bloc du curseur.
      const selected = selectedBlocks();
      let blocks = selected?.length ? selected : ((blockIds ?? []).map((id) => editor.getBlock(id)).filter(Boolean) as any[]);
      if (!blocks.length) blocks = [editor.getTextCursorPosition().block as any];
      if (!blocks.length || !custom.trim()) return false;
      runOnSelection(blocks, { id: "custom", label: custom, icon: "✦", instruction: "" }, custom.trim());
      return true;
    },
    revealBlocks: (blockIds: string[]) => {
      const el = container?.querySelector(`.bn-block-outer[data-id="${CSS.escape(blockIds[0] ?? "")}"]`);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
    },
    markdown: () => editor.blocksToMarkdownLossy(editor.document),
    imageUrls: () => allBlocks(editor.document).filter((b) => b.type === "image" && b.props?.url).map((b) => b.props.url),
    openAI: (customOnly?: boolean) => openAI({ customOnly }),
    drawMath: () => setInking(true),
    insertFileRef: ({ fileId, name, page: at, quote }) => {
      const chip = { type: "fileRef", props: { fileId, name, page: at } };
      const blocks: any[] = quote?.trim()
        ? [{ type: "quote", content: [{ type: "text", text: `${quote.trim()} `, styles: {} }, chip] }]
        : [{ type: "paragraph", content: [chip, { type: "text", text: " ", styles: {} }] }];
      const inserted = insertAfterCursor(blocks);
      const last = inserted[inserted.length - 1];
      if (last) {
        editor.setTextCursorPosition(last, "end");
        glowBlocks(inserted.map((b: any) => b.id));
      }
      editor.focus();
    },
    slidesToNotes: () => {
      const images = allBlocks(editor.document).filter((b) => b.type === "image" && b.props?.url);
      images.forEach((b) => runAI([b.id], SLIDE_ACTION, ""));
      return images.length;
    },
    transcribe: (raw?: boolean) => {
      const id = targetImage();
      if (!id) return false;
      if (raw) void transcribeRaw(id);
      else transcribe(id);
      return true;
    },
    rework,
    acceptAll,
    transcribeAll,
    element: () => container?.querySelector(".bn-editor") as HTMLElement | null,
    blocks: () => editor.document as any[],
    title: () => latest.current.title,
    insertMarkdown: (markdown: string) => {
      const blocks = enrichBlocks(editor.tryParseMarkdownToBlocks(markdown) as any[]);
      if (blocks.length) insertAfterCursor(blocks);
    },
    blockToChart: () => {
      const selected = editor.getSelection()?.blocks;
      const ids = selected?.length ? selected.map((b) => b.id) : [editor.getTextCursorPosition().block.id];
      runAI(ids, CHART_ACTION, "");
    },
    insertImage(url: string) {
      const current = editor.getTextCursorPosition().block as any;
      const image = { type: "image", props: { url } } as any;
      let inserted: any;
      if (LIST_TYPES.has(current?.type)) {
        // Prise de notes en liste : la diapo se range sous la puce, la numérotation continue.
        inserted = insertAtCursor(editor, [image])[0];
        editor.setTextCursorPosition(editor.getBlock(current.id) ?? current, "end");
      } else if (isEmptyBlock(current)) {
        // On garde la ligne vide sous la photo pour continuer à écrire.
        inserted = editor.insertBlocks([image], current, "before")[0];
        editor.setTextCursorPosition(current, "start");
      } else {
        const blocks = editor.insertBlocks([image, { type: "paragraph" } as any], current, "after");
        inserted = blocks[0];
        editor.setTextCursorPosition(blocks[1], "start");
      }
      editor.focus();
      if (inserted?.id) imageAdded(inserted.id);
    },
  }));

  const insertAfterCursor = (blocks: any[]): any[] => {
    const current = editor.getTextCursorPosition().block as any;
    if (isEmptyBlock(current)) return ((editor.replaceBlocks([current], blocks) as any).insertedBlocks ?? []) as any[];
    return (editor.insertBlocks(blocks, current, "after") as any[]) ?? [];
  };

  /**
   * Formule dessinée : un bloc « Formule » apparaît tout de suite à l'endroit du curseur, l'agent lit le dessin,
   * et le LaTeX remplace l'attente. En cas d'échec, le dessin reste dans la page en image : rien n'est perdu.
   */
  const convertDrawing = async (png: string) => {
    let url: string;
    try {
      url = await call<string>("uploadImage", { pageId: page.id, data: png });
    } catch {
      // Le pad reste ouvert : le dessin n'est pas perdu.
      return onToast("Ton dessin n'a pas pu être enregistré. Réessaie.");
    }
    setInking(false);
    const [placeholder] = insertAfterCursor([{ type: "image", props: { url } }]); // le dessin reste dans la page si l'app se ferme avant la réponse
    if (!placeholder) return;
    onToast("Conversion de ta formule en LaTeX…");
    const job = startJob({
      pageId: page.id,
      kind: "page",
      blockIds: [placeholder.id],
      mode: "replace",
      action: { id: "custom", label: "Formule manuscrite", icon: "∑", instruction: "" },
      custom: "",
      label: "Formule manuscrite",
      engine: currentEngine(),
      request: {
        system:
          "Tu lis une formule mathématique écrite à la main (photo d'un dessin) et tu la transcris en LaTeX valide pour KaTeX. " +
          "Réponds UNIQUEMENT avec le code LaTeX : pas de $, pas de \\[ \\], pas de bloc de code, pas de texte autour. " +
          "Plusieurs lignes : utilise \\begin{aligned} … \\end{aligned}. Si un symbole est illisible, choisis le plus probable dans le contexte.",
        prompt: `Page : « ${latest.current.title || "Sans titre"} ». Transcris en LaTeX la formule de l'image.`,
        images: [url],
        attachImages: true,
        effort: "low",
      },
    });
    try {
      const latex = cleanLatex(await job.done);
      // Page quittée entre-temps : cet éditeur n'enregistre plus, la formule va dans la page elle-même.
      if (liveEditor(page.id)?.editor !== editor) {
        if (!latex) throw new Error("vide");
        await replaceBlock(page.id, placeholder.id, { type: "math", props: { latex } });
        return;
      }
      const block = editor.getBlock(placeholder.id);
      if (!block) return; // supprimé pendant la conversion
      if (!latex) throw new Error("vide");
      editor.updateBlock(block, { type: "math", props: { latex } } as any);
      playSound("apply");
      glowBlocks([placeholder.id]);
    } catch {
      onToast("Formule non convertie : ton dessin est gardé en image. Réessaie ou écris-la en LaTeX.");
    } finally {
      removeJob(job.id);
    }
  };

  return (
    <div className={`page${sheet ? " sheet-mode" : ""}`} ref={setContainer} style={sheet ? ({ "--sheet-zoom": sheetZoom } as React.CSSProperties) : undefined}>
      {sheet && <Sheets container={container} title={title || "Sans titre"} />}
      <div className="page-header">
        {icon ? (
          <button className="page-icon" onClick={() => setPicking(true)} title="Changer l'icône">
            {icon}
          </button>
        ) : (
          <button className="add-icon" onClick={() => setPicking(true)}>
            ☺︎ Ajouter une icône
          </button>
        )}
        {picking && (
          <EmojiPicker
            onPick={(emoji) => {
              updateMeta({ icon: emoji });
              setPicking(false);
            }}
            onClose={() => setPicking(false)}
          />
        )}
        <textarea
          ref={titleRef}
          className="page-title"
          rows={1}
          placeholder="Sans titre"
          value={title}
          onChange={(e) => updateMeta({ title: e.target.value.replace(/\n/g, "") })}
          onKeyDown={(e) => {
            // Entrée qui valide une saisie composée (accent, japonais…) : elle appartient au titre.
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            const plainDown = e.key === "ArrowDown" && !e.shiftKey && titleAtEnd(e.currentTarget);
            if (e.key === "Enter" || plainDown) {
              e.preventDefault();
              editor.setTextCursorPosition(editor.document[0], "start");
              editor.focus();
            }
          }}
        />
        {header}
      </div>
      <BlockNoteView
        editor={editor}
        theme={dark && !sheet ? "dark" : "light"}
        onChange={schedule}
        formattingToolbar={false}
        sideMenu={false}
        slashMenu={false}
        onContextMenu={onContextMenu}
        onKeyDownCapture={(e) => {
          if (e.key === "Tab" && !e.shiftKey && ghost.visible && ghost.accept()) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          if (e.key === "Escape") ghost.dismiss();
          if (e.key === "/") markStep("slash");
          if (e.metaKey && e.shiftKey && e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            acceptAll();
            return;
          }
          if (e.metaKey && e.key === "Enter") {
            const current = editor.getTextCursorPosition().block as any;
            if (current?.type === "codeBlock") {
              e.preventDefault();
              e.stopPropagation();
              window.dispatchEvent(new CustomEvent("amphi-run-code", { detail: current.id }));
              return;
            }
          }
          if (e.metaKey && e.key === "Enter" && acceptLatest()) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          // ↑ au tout début de la page : retour au titre (dans un tableau, depuis sa première ligne seulement).
          if (e.key !== "ArrowUp" || e.shiftKey || !atPageStart(editor.prosemirrorState)) return;
          e.preventDefault();
          e.stopPropagation();
          const field = titleRef.current;
          field?.focus();
          field?.setSelectionRange(0, 0);
        }}
      >
        <FormattingToolbarController formattingToolbar={Toolbar} />
        <SideMenuController sideMenu={BlockHandle} />
        <SuggestionMenuController
          triggerCharacter="@"
          shouldOpen={atWordStart}
          floatingUIOptions={MENU_PLACE}
          getItems={async (query) => {
            if (closesMenu(editor, query)) return [];
            await loadFiles();
            // Pages d'abord, puis les documents (PDF…) : « Créer la page » reste en dernier.
            const pages = pageLinkItems(editor, query, page.id);
            const create = pages.filter((i) => i.group === "Nouvelle page");
            return [...pages.filter((i) => i.group !== "Nouvelle page"), ...fileRefItems(editor, query), ...create];
          }}
        />
        <SuggestionMenuController
          triggerCharacter="/"
          shouldOpen={atWordStart}
          floatingUIOptions={MENU_PLACE}
          getItems={async (query) =>
            filterMenu(
              editor,
              [
                {
                  title: "Demander à l'IA",
                  subtext: "Claude ou Codex écrit ici pour toi",
                  aliases: ["ia", "ai", "claude", "codex", "gpt", "ecrire"],
                  group: "IA",
                  icon: <Sparkles size={18} />,
                  onItemClick: () => window.setTimeout(() => openAI(), 0),
                },
                {
                  title: "Graphique",
                  subtext: "Colonnes, courbes, anneau… à partir d'un tableau",
                  aliases: ["chart", "graph", "diagramme", "courbe", "camembert", "histogramme"],
                  group: "Outils de cours",
                  icon: <BarChart3 size={18} />,
                  onItemClick: () => insertFromMenu(editor, [{ type: "chart" }]),
                },
                {
                  title: "Schéma",
                  subtext: "Logigramme, carte mentale, Gantt, frise, matrice 2×2, UML…",
                  aliases: ["schema", "diagramme", "mermaid", "mindmap", "gantt", "flowchart", "frise", "organigramme"],
                  group: "Outils de cours",
                  icon: <Network size={18} />,
                  onItemClick: () => insertFromMenu(editor, [{ type: "diagram" }]),
                },
                {
                  title: "Formule",
                  subtext: "Équation en LaTeX",
                  aliases: ["math", "latex", "equation", "formule", "katex"],
                  group: "Outils de cours",
                  icon: <Sigma size={18} />,
                  onItemClick: () => insertFromMenu(editor, [{ type: "math" }]),
                },
                {
                  title: "Formule à la main",
                  subtext: "Dessine-la au trackpad ou à l'Apple Pencil, elle devient du LaTeX (⇧⌘M)",
                  aliases: ["dessin", "manuscrit", "ecrire", "math", "latex", "formule", "pad", "stylet", "main"],
                  group: "Outils de cours",
                  icon: <PenLine size={18} />,
                  onItemClick: () => setInking(true),
                },
                {
                  title: "Code Python",
                  subtext: "Coloré et exécutable (⌘↵)",
                  aliases: ["python", "py", "code"],
                  group: "Outils de cours",
                  icon: <Braces size={18} />,
                  onItemClick: () => insertFromMenu(editor, [{ type: "codeBlock", props: { language: "python" } }]),
                },
                {
                  title: "Code R",
                  subtext: "Coloré et exécutable (⌘↵), graphiques inclus",
                  aliases: ["r", "rstats", "code"],
                  group: "Outils de cours",
                  icon: <Braces size={18} />,
                  onItemClick: () => insertFromMenu(editor, [{ type: "codeBlock", props: { language: "r" } }]),
                },
                {
                  title: "Encadré",
                  subtext: "Idée, attention, à retenir…",
                  aliases: ["callout", "note", "info", "encadre", "remarque"],
                  group: "Outils de cours",
                  icon: <Lightbulb size={18} />,
                  onItemClick: () => insertFromMenu(editor, [{ type: "callout" }]),
                },
                {
                  title: "Définition",
                  subtext: "Encadré pour une notion à connaître",
                  aliases: ["definition", "notion", "concept"],
                  group: "Outils de cours",
                  icon: <BookOpen size={18} />,
                  onItemClick: () => insertFromMenu(editor, [{ type: "callout", props: { icon: "📖", tone: "purple" } }]),
                },
                {
                  title: "Matrice SWOT",
                  subtext: "Forces, faiblesses, opportunités, menaces",
                  aliases: ["swot", "ffom", "matrice"],
                  group: "Outils de cours",
                  icon: <Grid2x2 size={18} />,
                  onItemClick: () => insertFromMenu(editor, [SWOT_TABLE]),
                },
                {
                  title: "Analyse PESTEL",
                  subtext: "Les six facteurs du macro-environnement",
                  aliases: ["pestel", "pest", "macro"],
                  group: "Outils de cours",
                  icon: <TableProperties size={18} />,
                  onItemClick: () => insertFromMenu(editor, [PESTEL_TABLE]),
                },
                {
                  title: "Saut de page",
                  subtext: "La suite commence sur une nouvelle feuille (PDF, Word, mise en page)",
                  aliases: ["saut", "page", "break", "nouvelle page", "imprimer"],
                  group: "Mise en page",
                  icon: <SeparatorHorizontal size={18} />,
                  onItemClick: () => {
                    // Le saut remplace la ligne vide où l'on a tapé « / », et l'on continue à écrire juste après.
                    const current = editor.getTextCursorPosition().block as any;
                    // Ce qui était rangé sous la ligne vide passe avec elle sur la feuille suivante.
                    const blank = isBlank(current.content);
                    const blocks = [{ type: "pageBreak" }, { type: "paragraph", children: blank ? current.children : [] }] as any[];
                    const inserted = blank ? editor.replaceBlocks([current], blocks).insertedBlocks : editor.insertBlocks(blocks, current, "after");
                    const next = inserted[inserted.length - 1];
                    if (next) editor.setTextCursorPosition(next, "start");
                  },
                },
                ...defaultMenuItems(editor),
              ],
              query,
            )
          }
        />
      </BlockNoteView>
      <Backlinks pageId={page.id} />
      {recordings && recordings.length > 0 && onPlayRecording && <BlockTimes container={container} recordings={recordings} onPlay={onPlayRecording} />}
      <CodeRunner container={container} editor={editor} onInsertOutput={(id, result) => void insertRunOutput(id, result)} />
      {ghost.element}
      {blockMenu && <ContextMenu {...blockMenu} onClose={() => {
            setBlockMenu(null);
            backToPage(editor);
          }} />}
      <ImageActions container={container} recent={recentImage} onTranscribe={transcribe} onRaw={(id) => void transcribeRaw(id)} />
      <AIJobsLayer pageId={page.id} container={container} onApply={applyJob} onApplyAll={() => acceptAll()} cards={!aiPanel} />
      {inking && <MathInk onClose={() => {
            setInking(false);
            backToPage(editor);
          }} onConvert={(png) => void convertDrawing(png)} />}
      {aiTarget && (
        <AIMenu
          target={aiTarget}
          onClose={() => {
            setAiTarget(null);
            editor.focus();
          }}
          onRun={(action, custom) => {
            const target = aiTarget;
            setAiTarget(null);
            const blocks = target.blockIds.map((id) => editor.getBlock(id)).filter(Boolean) as any[];
            runOnSelection(blocks, action, custom);
            editor.focus();
          }}
        />
      )}
    </div>
  );
});
