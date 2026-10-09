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
  SuggestionMenuController,
  useBlockNoteEditor,
  useComponentsContext,
  useCreateBlockNote,
  useExtensionState,
} from "@blocknote/react";
import { BlockNoteView } from "@blocknote/mantine";
import { filterSuggestionItems } from "@blocknote/core";
import { SideMenuExtension } from "@blocknote/core/extensions";
import { fr } from "@blocknote/core/locales";
import { BarChart3, BookOpen, Grid2x2, Lightbulb, ScanText, Sparkles, TableProperties, Type } from "lucide-react";
import { call, type Page } from "./bridge";
import { EmojiPicker } from "./EmojiPicker";
import { AIMenu, type AIMenuTarget } from "./AIMenu";
import { AIJobsLayer } from "./AIJobs";
import { schema } from "./blocks";
import {
  BLOCK_ACTIONS,
  blockPrompt,
  CHART_ACTION,
  cleanMarkdown,
  currentEngine,
  getAutoTranscribe,
  getJobs,
  parseJsonReply,
  removeJob,
  SLIDE_ACTION,
  startJob,
  TRANSCRIBE_ACTION,
  useJobs,
  type AIAction,
  type Job,
} from "./ai";

export type EditorHandle = {
  insertImage(url: string): void;
  flush(): Promise<void>;
  markdown(): string;
  imageUrls(): string[];
  openAI(customOnly?: boolean): void;
  slidesToNotes(): number;
  transcribe(raw?: boolean): boolean;
  blockToChart(): void;
};

type Props = {
  page: Page;
  dark: boolean;
  header?: ReactNode;
  onMetaChange(id: string, title: string, icon: string): void;
  onSaving(state: "saving" | "saved"): void;
  onToast(message: string): void;
};

/** Texte brut d'un document BlockNote, pour la recherche. */
function blocksToText(blocks: any[]): string {
  const out: string[] = [];
  const inline = (content: any[]): string =>
    content.map((c) => (c.type === "text" ? c.text : Array.isArray(c.content) ? inline(c.content) : "")).join("");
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

const isEmptyBlock = (block: any) =>
  block?.type === "paragraph" && (!Array.isArray(block.content) || block.content.every((c: any) => !c.text?.trim()));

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
    if (!target || !container) return setBox(null);
    let frame = 0;
    const measure = () => {
      const img = container.querySelector(`.bn-block-outer[data-id="${CSS.escape(target)}"] img`);
      const origin = container.getBoundingClientRect();
      const rect = img?.getBoundingClientRect();
      setBox(rect && rect.width ? { top: rect.top - origin.top + 8, right: origin.right - rect.right + 8 } : null);
      frame = requestAnimationFrame(measure);
    };
    measure();
    return () => cancelAnimationFrame(frame);
  }, [target, container]);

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

export const PageEditor = forwardRef<EditorHandle, Props>(function PageEditor({ page, dark, header, onMetaChange, onSaving, onToast }, ref) {
  const [title, setTitle] = useState(page.title);
  const [icon, setIcon] = useState(page.icon);
  const [picking, setPicking] = useState(false);
  const [aiTarget, setAiTarget] = useState<AIMenuTarget | null>(null);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [recentImage, setRecentImage] = useState<string | null>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const latest = useRef({ title: page.title, icon: page.icon });
  const timer = useRef<number | undefined>(undefined);
  const dirty = useRef(false);

  const editor = useCreateBlockNote(
    {
      schema,
      initialContent: parseContent(page.content) as any,
      dictionary: fr,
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

  const save = async () => {
    window.clearTimeout(timer.current);
    if (!dirty.current) return;
    dirty.current = false;
    const blocks = editor.document;
    let markdown: string | undefined;
    try {
      markdown = editor.blocksToMarkdownLossy(blocks);
    } catch {
      markdown = undefined;
    }
    await call("savePage", {
      id: page.id,
      title: latest.current.title,
      icon: latest.current.icon,
      content: JSON.stringify(blocks),
      plain: blocksToText(blocks as any[]),
      markdown,
    });
    onSaving("saved");
  };

  const schedule = () => {
    dirty.current = true;
    onSaving("saving");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(save, 400);
  };

  // Enregistre ce qui reste en attente quand on change de page ou qu'on ferme.
  useEffect(() => {
    const onHide = () => void save();
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      void save();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.id]);

  // Nouvelle page vide : on commence par le titre.
  useEffect(() => {
    if (!page.title && !parseContent(page.content)) titleRef.current?.focus();
    else editor.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.id]);

  useEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${el.scrollHeight}px`;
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
    const write = action.id === "write";
    const markdown = write ? "" : editor.blocksToMarkdownLossy(blocks);
    const context = write ? editor.blocksToMarkdownLossy(editor.document) : "";
    const images = allBlocks(blocks).filter((b) => b.type === "image" && b.props?.url).map((b) => b.props.url as string);
    const request = blockPrompt(action, custom, latest.current.title, markdown, context);
    startJob({
      pageId: page.id,
      kind: "block",
      blockIds,
      mode: action.id === "slide" || action.id === "chart" ? "insert" : "replace",
      action,
      custom,
      label: action.id === "custom" || action.id === "write" ? custom : action.label,
      engine: currentEngine(),
      request: { ...request, images, attachImages: images.length > 0 },
    });
  };

  const openAI = (opts: { blockIds?: string[]; action?: AIAction; customOnly?: boolean } = {}) => {
    let ids = opts.blockIds;
    if (!ids) {
      const selected = editor.getSelection()?.blocks;
      ids = selected?.length ? selected.map((b) => b.id) : [editor.getTextCursorPosition().block.id];
    }
    const blocks = ids.map((id) => editor.getBlock(id)).filter(Boolean) as any[];
    if (!blocks.length) return;
    if (opts.action) return runAI(ids, opts.action, "");
    setAiTarget({
      blockIds: ids,
      rect: blockRect(ids),
      write: blocks.length === 1 && isEmptyBlock(blocks[0]),
      image: blocks.some((b) => b.type === "image"),
      customOnly: opts.customOnly,
    });
  };

  const applyJob = (job: Job, how: "replace" | "insert") => {
    let parsed: any[];
    if (job.action.id === "chart") {
      try {
        const spec = parseJsonReply<{ kind: string; title: string; unit: string; data: string }>(job.result ?? "");
        parsed = [{ type: "chart", props: { kind: spec.kind || "bar", title: spec.title || "", unit: spec.unit || "", data: spec.data || "" } }];
      } catch {
        onToast("L'agent n'a pas renvoyé de graphique lisible.");
        return removeJob(job.id);
      }
    } else {
      parsed = editor.tryParseMarkdownToBlocks(cleanMarkdown(job.result ?? ""));
    }
    if (!parsed.length) return removeJob(job.id);
    const existing = job.blockIds.map((id) => editor.getBlock(id)).filter(Boolean) as any[];
    if (!existing.length) {
      editor.insertBlocks(parsed, editor.document[editor.document.length - 1], "after");
    } else if (how === "replace") {
      editor.replaceBlocks(existing, parsed);
    } else {
      editor.insertBlocks(parsed, existing[existing.length - 1], "after");
    }
    removeJob(job.id);
    editor.focus();
  };

  const acceptLatest = () => {
    const job = [...getJobs()].reverse().find((j) => j.kind === "block" && j.pageId === page.id && j.status === "done");
    if (job) applyJob(job, job.mode);
    return Boolean(job);
  };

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
    flush: save,
    markdown: () => editor.blocksToMarkdownLossy(editor.document),
    imageUrls: () => allBlocks(editor.document).filter((b) => b.type === "image" && b.props?.url).map((b) => b.props.url),
    openAI: (customOnly?: boolean) => openAI({ customOnly }),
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
    blockToChart: () => {
      const selected = editor.getSelection()?.blocks;
      const ids = selected?.length ? selected.map((b) => b.id) : [editor.getTextCursorPosition().block.id];
      runAI(ids, CHART_ACTION, "");
    },
    insertImage(url: string) {
      const current = editor.getTextCursorPosition().block as any;
      const image = { type: "image", props: { url } } as any;
      let inserted: any;
      if (isEmptyBlock(current)) {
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

  const insertAfterCursor = (blocks: any[]) => {
    const current = editor.getTextCursorPosition().block as any;
    if (isEmptyBlock(current)) editor.replaceBlocks([current], blocks);
    else editor.insertBlocks(blocks, current, "after");
  };

  return (
    <div className="page" ref={setContainer}>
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
            if (e.key === "Enter" || e.key === "ArrowDown") {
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
        theme={dark ? "dark" : "light"}
        onChange={schedule}
        formattingToolbar={false}
        sideMenu={false}
        slashMenu={false}
        onKeyDownCapture={(e) => {
          if (e.metaKey && e.key === "Enter" && acceptLatest()) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          // ↑ au début du premier bloc : retour au titre.
          if (e.key !== "ArrowUp") return;
          const pos = editor.getTextCursorPosition();
          const sel = window.getSelection();
          if (!pos.prevBlock && sel && sel.anchorOffset === 0) titleRef.current?.focus();
        }}
      >
        <FormattingToolbarController
          formattingToolbar={() => (
            <FormattingToolbar>
              <AIToolbarButton key="ai" onOpen={() => openAI()} />
              {getFormattingToolbarItems()}
            </FormattingToolbar>
          )}
        />
        <SideMenuController
          sideMenu={(props) => (
            <SideMenu
              {...props}
              dragHandleMenu={() => (
                <DragHandleMenu>
                  <AIDragHandleItems onOpen={(blockId, action) => openAI({ blockIds: [blockId], action })} />
                  <RemoveBlockItem>Supprimer</RemoveBlockItem>
                  <BlockColorsItem>Couleurs</BlockColorsItem>
                </DragHandleMenu>
              )}
            />
          )}
        />
        <SuggestionMenuController
          triggerCharacter="/"
          getItems={async (query) =>
            filterSuggestionItems(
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
                  onItemClick: () => insertAfterCursor([{ type: "chart" }]),
                },
                {
                  title: "Encadré",
                  subtext: "Idée, attention, à retenir…",
                  aliases: ["callout", "note", "info", "encadre", "remarque"],
                  group: "Outils de cours",
                  icon: <Lightbulb size={18} />,
                  onItemClick: () => insertAfterCursor([{ type: "callout" }]),
                },
                {
                  title: "Définition",
                  subtext: "Encadré pour une notion à connaître",
                  aliases: ["definition", "notion", "concept"],
                  group: "Outils de cours",
                  icon: <BookOpen size={18} />,
                  onItemClick: () => insertAfterCursor([{ type: "callout", props: { icon: "📖", tone: "purple" } }]),
                },
                {
                  title: "Matrice SWOT",
                  subtext: "Forces, faiblesses, opportunités, menaces",
                  aliases: ["swot", "ffom", "matrice"],
                  group: "Outils de cours",
                  icon: <Grid2x2 size={18} />,
                  onItemClick: () => insertAfterCursor([SWOT_TABLE]),
                },
                {
                  title: "Analyse PESTEL",
                  subtext: "Les six facteurs du macro-environnement",
                  aliases: ["pestel", "pest", "macro"],
                  group: "Outils de cours",
                  icon: <TableProperties size={18} />,
                  onItemClick: () => insertAfterCursor([PESTEL_TABLE]),
                },
                ...getDefaultReactSlashMenuItems(editor),
              ],
              query,
            )
          }
        />
      </BlockNoteView>
      <ImageActions container={container} recent={recentImage} onTranscribe={transcribe} onRaw={(id) => void transcribeRaw(id)} />
      <AIJobsLayer pageId={page.id} container={container} onApply={applyJob} />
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
            runAI(target.blockIds, action, custom);
            editor.focus();
          }}
        />
      )}
    </div>
  );
});
