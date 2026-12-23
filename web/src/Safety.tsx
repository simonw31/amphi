import { useEffect, useMemo, useState } from "react";
import { BlockNoteEditor } from "@blocknote/core";
import "./screens-base.css";
import "./screens-safety.css";
import { ArchiveRestore, Check, FileText, FolderOpen, History, RotateCcw, Save, Trash2, X } from "lucide-react";
import { call, type PageMeta } from "./bridge";
import { typingElsewhere } from "./keys";
import { boardText, parseBoard } from "./boardData";
import { MiniMarkdown } from "./AIJobs";
import { schema } from "./schema";
import { blocksToText } from "./PageEditor";

type Version = { id: number; title: string; createdAt: number; size: number };

let reader: BlockNoteEditor<any, any, any> | null = null;
function toMarkdown(content: string) {
  try {
    const board = parseBoard(content);
    if (board) return `*Tableau blanc*\n\n${boardText(board)}`;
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
    // Version parcourue vite aux flèches : on n'affiche (et ne restaure) que celle qui est choisie.
    setContent(null);
    if (selected == null) return;
    let alive = true;
    void call<{ title: string; content: string } | null>("getVersion", { id: selected }).then((v) => alive && setContent(v));
    return () => {
      alive = false;
    };
  }, [selected]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typingElsewhere(e, ".palette-backdrop, .np-backdrop")) return;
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
      const board = parseBoard(content.content);
      plain = board ? boardText(board) : blocksToText(JSON.parse(content.content));
    } catch {
      plain = "";
    }
    await call("savePage", { id: page.id, title: content.title || page.title, icon: page.icon, content: content.content, plain });
    setBusy(false);
    onRestored();
  };

  const current = versions?.find((v) => v.id === selected);

  return (
    <div className="overlay sx-overlay sx" onMouseDown={onClose}>
      <div className="sx-dialog hs" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label="Historique de la page">
        <div className="hs-list">
          <div className="hs-list-head">
            <History size={14} /> Historique
            {versions && versions.length > 0 && <span className="hs-list-count">{versions.length}</span>}
          </div>
          <div className="hs-list-scroll">
            {versions === null && <div className="hs-empty">Chargement…</div>}
            {versions?.length === 0 && (
              <div className="hs-empty">Pas encore de version enregistrée : une copie est prise toutes les 10 minutes d'écriture et avant chaque modification par l'IA.</div>
            )}
            {versions?.map((v, i) => (
              <button
                key={v.id}
                className={`hs-item${v.id === selected ? " on" : ""}`}
                style={{ animationDelay: `${Math.min(i, 12) * 18}ms` }}
                onClick={() => setSelected(v.id)}
              >
                <span className="ellipsis">{when(v.createdAt)}</span>
                <small>{Math.max(1, Math.round(v.size / 1000))} Ko</small>
              </button>
            ))}
          </div>
        </div>
        <div className="hs-preview">
          <div className="sx-dialog-head hs-preview-head">
            <h2 className="sx-dialog-title">
              <span className="ellipsis">{content?.title || page.title || "Sans titre"}</span>
              {current && <small>Version du {when(current.createdAt)}</small>}
            </h2>
            <button className="sx-icon" onClick={onClose} aria-label="Fermer">
              <X size={16} />
            </button>
          </div>
          <div className="hs-body" key={selected ?? "none"}>
            {markdown ? <MiniMarkdown text={markdown} /> : <div className="hs-placeholder">{versions?.length === 0 ? "Rien à afficher pour l'instant." : "Choisis une version à gauche."}</div>}
          </div>
          <div className="sx-dialog-foot">
            <span className="hs-tip">
              <kbd>↑</kbd>
              <kbd>↓</kbd> pour parcourir
            </span>
            <span className="sx-gap" />
            <button className="sx-btn" onClick={onClose}>
              Fermer
            </button>
            <button className="sx-btn primary" disabled={!content || busy} onClick={() => void restore()}>
              {busy ? <span className="sx-spin" /> : <RotateCcw size={14} />} Restaurer cette version
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Corbeille : pages supprimées, à restaurer (avec leurs sous-pages), et sauvegardes de la base. */
export function Trash({ onRestored, onOpenPage }: { onRestored(): Promise<unknown>; onOpenPage(id: string): void }) {
  const [pages, setPages] = useState<(PageMeta & { deletedAt: number })[] | null>(null);
  const [message, setMessage] = useState("");
  const load = () => call<(PageMeta & { deletedAt: number })[]>("listTrash").then(setPages);
  useEffect(() => {
    void load();
  }, []);

  const [restoring, setRestoring] = useState<string | null>(null);

  return (
    <div className="sx-screen sx bin">
      <div className="sx-page">
        <header className="sx-head">
          <h1 className="sx-title">Corbeille</h1>
          {pages && pages.length > 0 && <span className="sx-count">{pages.length} page{pages.length > 1 ? "s" : ""}</span>}
        </header>
        <p className="sx-sub">
          Rien n'est jamais effacé du disque : une page supprimée reste ici, avec ses sous-pages et ses fichiers, jusqu'à ce que tu la restaures. Une
          copie complète de tes notes est aussi faite chaque jour (les 21 derniers jours sont gardés).
        </p>
        <div className="bin-actions">
          <button
            className="sx-btn"
            onClick={async () => {
              const path = await call<string | null>("backupNow");
              setMessage(path ? "Sauvegarde faite." : "Sauvegarde impossible.");
            }}
          >
            <Save size={14} /> Sauvegarder maintenant
          </button>
          <button className="sx-btn" onClick={() => call("revealBackups")}>
            <FolderOpen size={14} /> Voir les sauvegardes
          </button>
          {message && (
            <span className="bin-message" key={message}>
              {message === "Sauvegarde faite." && <Check size={13} />}
              {message}
            </span>
          )}
        </div>
        {pages?.length === 0 && (
          <div className="sx-empty">
            <span className="sx-empty-icon">
              <Trash2 size={20} strokeWidth={1.6} />
            </span>
            <p className="sx-empty-title">La corbeille est vide.</p>
            <p>Les pages que tu supprimes atterrissent ici, prêtes à être restaurées.</p>
          </div>
        )}
        {pages && pages.length > 0 && (
          <div className="bin-list">
            {pages.map((page, i) => (
              <div key={page.id} className={`bin-row${restoring === page.id ? " leaving" : ""}`} style={{ animationDelay: `${Math.min(i, 12) * 22}ms` }}>
                <span className="bin-icon">{page.icon || <FileText size={15} />}</span>
                <span className="bin-title ellipsis">{page.title || "Sans titre"}</span>
                <span className="bin-date">supprimée {when(page.deletedAt)}</span>
                <button
                  className="sx-btn small bin-restore"
                  disabled={restoring !== null}
                  onClick={async () => {
                    setRestoring(page.id);
                    await call("restorePage", { id: page.id });
                    await load();
                    setRestoring(null);
                    // La liste des pages d'abord : les dossiers parents se déplient pour montrer la page.
                    await onRestored();
                    onOpenPage(page.id);
                  }}
                >
                  <ArchiveRestore size={13} /> Restaurer
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
