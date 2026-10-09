import { useEffect, useRef } from "react";
import { Columns2, Eye, ExternalLink, Search, Sparkles, X } from "lucide-react";
import { call, fileUrl, isNative, thumbUrl, type FileMeta } from "./bridge";
import { FileGlyph, fileKind, formatSize, hasText } from "./icons";
import type { PageTask } from "./ai";

/**
 * Zone où l'app Mac pose son aperçu natif (PDF : PDFKit ; Word, PowerPoint, Excel, Pages… : Quick Look).
 * Masqué quand un menu ou une fenêtre passe par-dessus. Repositionné seulement quand sa taille ou la fenêtre change.
 */
export function PreviewSurface({ fileId, path, covered, fallback }: { fileId?: string; path?: string; covered: boolean; fallback?: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || !isNative) return;
    let last = "";
    let frame = 0;
    const place = () => {
      frame = 0;
      const r = el.getBoundingClientRect();
      const key = `${r.x}|${r.y}|${r.width}|${r.height}|${covered}`;
      if (key === last) return;
      last = key;
      if (covered || !r.width) call("hidePDF");
      else call("showPreview", { id: fileId, path, rect: { x: r.x, y: r.y, width: r.width, height: r.height } });
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(place);
    };
    place();
    const observer = new ResizeObserver(schedule);
    observer.observe(el);
    observer.observe(document.body);
    window.addEventListener("resize", schedule);
    // Les panneaux voisins (barre latérale, écran divisé) peuvent déplacer la zone sans la redimensionner.
    const content = el.closest(".content, .export-preview-pane");
    if (content) observer.observe(content);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      call("closePDF");
    };
  }, [fileId, path, covered]);

  return (
    <div className="pdf-surface" ref={ref}>
      {!isNative && (fallback ?? <div className="preview-placeholder">L'aperçu s'affiche dans l'app Mac.</div>)}
    </div>
  );
}

function FileBody({ file, covered }: { file: FileMeta; covered: boolean }) {
  const ext = file.ext.toLowerCase();
  if (["pdf", "doc", "docx", "rtf", "odt", "pages", "ppt", "pptx", "key", "xls", "xlsx", "numbers", "csv", "txt", "md"].includes(ext)) {
    return <PreviewSurface fileId={file.id} covered={covered} />;
  }
  if (["png", "jpg", "jpeg", "gif", "webp", "heic"].includes(ext))
    return (
      <div className="file-image">
        <img src={fileUrl(file)} alt={file.name} />
      </div>
    );
  return (
    <div className="file-other">
      <img className="file-big-thumb" src={thumbUrl(file)} alt="" onError={(e) => ((e.target as HTMLImageElement).style.display = "none")} />
      <FileGlyph ext={file.ext} size={40} />
      <p>
        {fileKind(file.ext).label} · {formatSize(file.size)}
      </p>
      <div className="file-other-actions">
        <button className="primary" onClick={() => call("quickLook", { ids: [file.id] })}>
          <Eye size={15} /> Aperçu <kbd>Espace</kbd>
        </button>
        <button onClick={() => call("openFile", { id: file.id })}>
          <ExternalLink size={15} /> Ouvrir avec l'app par défaut
        </button>
      </div>
    </div>
  );
}

export function FileView({
  file,
  covered,
  side,
  onClose,
  onSide,
  onTask,
}: {
  file: FileMeta;
  covered: boolean;
  /** Vrai quand le fichier est affiché à côté des notes. */
  side?: boolean;
  onClose(): void;
  onSide?(): void;
  onTask(task: PageTask | "notes"): void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === " " && !side && (e.target as Element)?.tagName !== "INPUT" && !(e.target as HTMLElement).isContentEditable) {
        e.preventDefault();
        call("quickLook", { ids: [file.id] });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [file.id, side]);

  return (
    <div className={`file-view${side ? " side" : ""}`}>
      <div className="file-bar">
        <span className="file-bar-name">
          <FileGlyph ext={file.ext} size={16} />
          <span className="ellipsis">{file.name}</span>
        </span>
        <div className="file-bar-actions">
          {hasText(file.ext) && (
            <button className="icon-text ai" onClick={() => onTask("notes")} title="Créer une page de notes structurées depuis ce document">
              <Sparkles size={15} /> Notes
            </button>
          )}
          {hasText(file.ext) && (
            <button className="icon-text ai" onClick={() => onTask("sheet")} title="Fiche de révision">
              Fiche
            </button>
          )}
          {hasText(file.ext) && (
            <button className="icon-text ai" onClick={() => onTask("quiz")} title="Quiz">
              Quiz
            </button>
          )}
          {onSide && file.ext.toLowerCase() === "pdf" && (
            <button className="icon-button" onClick={onSide} title="Ouvrir à côté de mes notes">
              <Columns2 size={16} />
            </button>
          )}
          <button className="icon-button" onClick={() => call("quickLook", { ids: [file.id] })} title="Aperçu Quick Look (Espace)">
            <Eye size={16} />
          </button>
          <button className="icon-button" onClick={() => call("openFile", { id: file.id })} title="Ouvrir avec l'app par défaut">
            <ExternalLink size={16} />
          </button>
          <button className="icon-button" onClick={() => call("revealFile", { id: file.id })} title="Afficher dans le Finder">
            <Search size={16} />
          </button>
          <button className="icon-button" onClick={onClose} title="Fermer">
            <X size={16} />
          </button>
        </div>
      </div>
      <FileBody file={file} covered={covered} />
    </div>
  );
}
