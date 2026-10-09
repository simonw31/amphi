import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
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
import { call, type Page } from "./bridge";
import { EmojiPicker } from "./EmojiPicker";
import { AIMenu, type AIMenuTarget } from "./AIMenu";
import { AIJobsLayer } from "./AIJobs";
import {
  BLOCK_ACTIONS,
  blockPrompt,
  cleanMarkdown,
  currentEngine,
  getJobs,
  removeJob,
  SLIDE_ACTION,
  startJob,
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
};

type Props = {
  page: Page;
  dark: boolean;
  onMetaChange(id: string, title: string, icon: string): void;
  onSaving(state: "saving" | "saved"): void;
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

async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const isEmptyBlock = (block: any) =>
  block?.type === "paragraph" && (!Array.isArray(block.content) || block.content.every((c: any) => !c.text?.trim()));

/** Entrées IA dans le menu de la poignée ⋮⋮ d'un bloc. */
function AIDragHandleItems({ onOpen }: { onOpen(blockId: string, action?: AIAction): void }) {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor<any, any, any>();
  const block = useExtensionState(SideMenuExtension, { editor, selector: (state: any) => state?.block });
  if (!block) return null;
  const quick = block.type === "image" ? [SLIDE_ACTION] : BLOCK_ACTIONS.slice(0, 2);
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
      ✦ IA
    </Components.FormattingToolbar.Button>
  );
}

export const PageEditor = forwardRef<EditorHandle, Props>(function PageEditor({ page, dark, onMetaChange, onSaving }, ref) {
  const [title, setTitle] = useState(page.title);
  const [icon, setIcon] = useState(page.icon);
  const [picking, setPicking] = useState(false);
  const [aiTarget, setAiTarget] = useState<AIMenuTarget | null>(null);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const latest = useRef({ title: page.title, icon: page.icon });
  const timer = useRef<number | undefined>(undefined);
  const dirty = useRef(false);

  const editor = useCreateBlockNote(
    {
      initialContent: parseContent(page.content) as any,
      dictionary: fr,
      uploadFile: async (file: File) => call<string>("uploadImage", { pageId: page.id, data: await fileToBase64(file) }),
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
    // La première ligne du bloc suffit pour placer le menu.
    const first = rects[0];
    return { top: first.top, bottom: Math.min(first.bottom, first.top + 60), left: first.left + 50 };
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
      mode: action.id === "slide" ? "insert" : "replace",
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
    const parsed = editor.tryParseMarkdownToBlocks(cleanMarkdown(job.result ?? ""));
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
    insertImage(url: string) {
      const current = editor.getTextCursorPosition().block as any;
      const image = { type: "image", props: { url } } as any;
      if (isEmptyBlock(current)) {
        // On garde la ligne vide sous la photo pour continuer à écrire.
        editor.insertBlocks([image], current, "before");
        editor.setTextCursorPosition(current, "start");
      } else {
        const inserted = editor.insertBlocks([image, { type: "paragraph" } as any], current, "after");
        editor.setTextCursorPosition(inserted[1], "start");
      }
      editor.focus();
    },
  }));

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
                  icon: <span className="ai-slash-icon">✦</span>,
                  onItemClick: () => window.setTimeout(() => openAI(), 0),
                },
                ...getDefaultReactSlashMenuItems(editor),
              ],
              query,
            )
          }
        />
      </BlockNoteView>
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
