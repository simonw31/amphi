import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { useCreateBlockNote } from "@blocknote/react";
import { BlockNoteView } from "@blocknote/mantine";
import { fr } from "@blocknote/core/locales";
import { call, type Page } from "./bridge";
import { EmojiPicker } from "./EmojiPicker";

export type EditorHandle = {
  insertImage(url: string): void;
  flush(): Promise<void>;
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

export const PageEditor = forwardRef<EditorHandle, Props>(function PageEditor({ page, dark, onMetaChange, onSaving }, ref) {
  const [title, setTitle] = useState(page.title);
  const [icon, setIcon] = useState(page.icon);
  const [picking, setPicking] = useState(false);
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
    await call("savePage", {
      id: page.id,
      title: latest.current.title,
      icon: latest.current.icon,
      content: JSON.stringify(blocks),
      plain: blocksToText(blocks as any[]),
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

  useImperativeHandle(ref, () => ({
    flush: save,
    insertImage(url: string) {
      const current = editor.getTextCursorPosition().block as any;
      const image = { type: "image", props: { url } } as any;
      const emptyParagraph =
        current.type === "paragraph" && (!Array.isArray(current.content) || current.content.length === 0);
      if (emptyParagraph) {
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
    <div className="page">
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
        onKeyDownCapture={(e) => {
          // ↑ au début du premier bloc : retour au titre.
          if (e.key !== "ArrowUp") return;
          const pos = editor.getTextCursorPosition();
          const sel = window.getSelection();
          if (!pos.prevBlock && sel && sel.anchorOffset === 0) titleRef.current?.focus();
        }}
      />
    </div>
  );
});
