import { useEffect, useMemo, useState } from "react";
import { BlockNoteEditor } from "@blocknote/core";
import { ArchiveRestore, FolderOpen, History, RotateCcw, Save, Trash2, X } from "lucide-react";
import { call, type PageMeta } from "./bridge";
import { MiniMarkdown } from "./AIJobs";
import { schema } from "./schema";
import { blocksToText } from "./PageEditor";

type Version = { id: number; title: string; createdAt: number; size: number };

let reader: BlockNoteEditor<any, any, any> | null = null;
function toMarkdown(content: string) {
  try {
    reader ??= BlockNoteEditor.create({ schema });
    return reader.blocksToMarkdownLossy(JSON.parse(content));
  } catch {
    return "";
  }
}

const when = (seconds: number) =>
  new Date(seconds * 1000).toLocaleString("fr-FR", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Historique d'une page : instantanés (toutes les 10 min, et avant chaque modification par l'IA), à prévisualiser et restaurer. */
export function PageHistory({ page, onRestored, onClose }: { page: PageMeta; onRestored(): void; onClose(): void }) {
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [content, setContent] = useState<{ title: string; content: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    call<Version[]>("listVersions", { pageId: page.id }).then((list) => {
      setVersions(list);
      if (list[0]) setSelected(list[0].id);
    });
  }, [page.id]);

  useEffect(() => {
    if (selected == null) return setContent(null);
    call<{ title: string; content: string } | null>("getVersion", { id: selected }).then(setContent);
  }, [selected]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (!versions?.length || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
      e.preventDefault();
      const i = versions.findIndex((v) => v.id === selected);
      const next = versions[Math.max(0, Math.min(versions.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
      if (next) setSelected(next.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [versions, selected, onClose]);

  const markdown = useMemo(() => (content ? toMarkdown(content.content) : ""), [content]);

  const restore = async () => {
    if (!content) return;
    setBusy(true);
    // La version actuelle est gardée dans l'historique avant d'être remplacée.
    await call("snapshot", { pageId: page.id });
    let plain = "";
    try {
      plain = blocksToText(JSON.parse(content.content));
    } catch {
      plain = "";
    }
    await call("savePage", { id: page.id, title: content.title || page.title, icon: page.icon, content: content.content, plain });
    setBusy(false);
    onRestored();
  };

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="history" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label="Historique de la page">
        <div className="history-list">
          <div className="history-head">
            <History size={15} /> Historique
          </div>
          {versions === null && <div className="muted history-empty">Chargement…</div>}
          {versions?.length === 0 && (
            <div className="muted history-empty">Pas encore de version enregistrée : une copie est prise toutes les 10 minutes d'écriture et avant chaque modification par l'IA.</div>
          )}
          {versions?.map((v) => (
            <button key={v.id} className={`history-item${v.id === selected ? " on" : ""}`} onClick={() => setSelected(v.id)}>
              <span>{when(v.createdAt)}</span>
              <small>{Math.max(1, Math.round(v.size / 1000))} Ko</small>
            </button>
          ))}
        </div>
        <div className="history-preview">
          <div className="history-preview-head">
            <span className="ellipsis">{content?.title || page.title || "Sans titre"}</span>
            <button className="icon-button" onClick={onClose} aria-label="Fermer">
              <X size={16} />
            </button>
          </div>
          <div className="history-body">{markdown ? <MiniMarkdown text={markdown} /> : <div className="muted">Choisis une version à gauche.</div>}</div>
          <div className="rename-actions">
            <button onClick={onClose}>Fermer</button>
            <button className="primary" disabled={!content || busy} onClick={() => void restore()}>
              <RotateCcw size={15} /> Restaurer cette version
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Corbeille : pages supprimées, à restaurer (avec leurs sous-pages), et sauvegardes de la base. */
export function Trash({ onRestored, onOpenPage }: { onRestored(): void; onOpenPage(id: string): void }) {
  const [pages, setPages] = useState<(PageMeta & { deletedAt: number })[] | null>(null);
  const [message, setMessage] = useState("");
  const load = () => call<(PageMeta & { deletedAt: number })[]>("listTrash").then(setPages);
  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="view">
      <div className="view-head">
        <h1 className="view-title">Corbeille</h1>
      </div>
      <p className="view-sub">
        Rien n'est jamais effacé du disque : une page supprimée reste ici, avec ses sous-pages et ses fichiers, jusqu'à ce que tu la restaures. Une
        copie complète de tes notes est aussi faite chaque jour (les 21 derniers jours sont gardés).
      </p>
      <div className="trash-actions">
        <button
          className="small-button"
          onClick={async () => {
            const path = await call<string | null>("backupNow");
            setMessage(path ? "Sauvegarde faite." : "Sauvegarde impossible.");
          }}
        >
          <Save size={14} /> Sauvegarder maintenant
        </button>
        <button className="small-button" onClick={() => call("revealBackups")}>
          <FolderOpen size={14} /> Voir les sauvegardes
        </button>
        {message && <span className="muted">{message}</span>}
      </div>
      {pages?.length === 0 && (
        <div className="view-empty">
          <Trash2 size={30} strokeWidth={1.4} />
          <p>La corbeille est vide.</p>
        </div>
      )}
      <div className="trash-list">
        {pages?.map((page) => (
          <div key={page.id} className="trash-row">
            <span className="trash-icon">{page.icon || "📄"}</span>
            <span className="trash-title ellipsis">{page.title || "Sans titre"}</span>
            <span className="muted trash-date">supprimée {when(page.deletedAt)}</span>
            <button
              className="small-button"
              onClick={async () => {
                await call("restorePage", { id: page.id });
                await load();
                onRestored();
                onOpenPage(page.id);
              }}
            >
              <ArchiveRestore size={14} /> Restaurer
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
