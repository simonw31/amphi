import { useEffect, useRef, useState } from "react";
import { Columns2, Eye, ExternalLink, Quote, Highlighter, ListPlus, MessageSquarePlus, Search, Sparkles, Underline, X } from "lucide-react";
import { call, fileUrl, isNative, onNative, thumbUrl, type FileMeta } from "./bridge";
import { resultToBlocks } from "./importer";
import { openPage } from "./pageLinks";
import { typingElsewhere } from "./keys";
import { FileGlyph, fileKind, formatSize, hasText } from "./icons";
import type { PageTask } from "./ai";

/**
 * Zone où l'app Mac pose son aperçu natif (PDF : PDFKit ; Word, PowerPoint, Excel, Pages… : Quick Look).
 * Masqué quand un menu ou une fenêtre passe par-dessus. Repositionné seulement quand sa taille ou la fenêtre change.
 */
export function PreviewSurface({
  fileId,
  path,
  covered,
  fallback,
  page,
  pageKey,
}: {
  fileId?: string;
  path?: string;
  covered: boolean;
  fallback?: React.ReactNode;
  /** Page du PDF à afficher (lien « p. 12 » cliqué dans une note). */
  page?: number;
  pageKey?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const coveredRef = useRef(covered);
  coveredRef.current = covered;
  const placeRef = useRef<() => void>(() => undefined);

  // Aller à la page demandée, une fois le document posé (et à chaque nouveau clic sur un lien).
  useEffect(() => {
    if (!isNative || !page) return;
    const t = window.setTimeout(() => void call("pdfGoTo", { page }), 80);
    return () => window.clearTimeout(t);
    // Pas de `covered` ici : refermer la palette ne doit pas ramener à la page du lien.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileId, page, pageKey]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !isNative) return;
    let last = "";
    let frame = 0;
    const place = () => {
      frame = 0;
      const r = el.getBoundingClientRect();
      const key = `${r.x}|${r.y}|${r.width}|${r.height}|${coveredRef.current}`;
      if (key === last) return;
      last = key;
      if (coveredRef.current || !r.width) call("hidePDF");
      else call("showPreview", { id: fileId, path, rect: { x: r.x, y: r.y, width: r.width, height: r.height } });
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(place);
    };
    place();
    placeRef.current = place;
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
      placeRef.current = () => undefined;
      call("closePDF");
    };
  }, [fileId, path]);

  // Une fenêtre passe par-dessus : l'aperçu se masque sans se refermer (rouvert, il repartait à la première page).
  useEffect(() => placeRef.current(), [covered]);

  return (
    <div className="pdf-surface" ref={ref}>
      {!isNative && (fallback ?? <div className="preview-placeholder">L'aperçu s'affiche dans l'app Mac.</div>)}
    </div>
  );
}

function FileBody({ file, covered, page, pageKey }: { file: FileMeta; covered: boolean; page?: number; pageKey?: number }) {
  const ext = file.ext.toLowerCase();
  if (["pdf", "doc", "docx", "rtf", "odt", "pages", "ppt", "pptx", "key", "xls", "xlsx", "numbers", "csv", "txt", "md"].includes(ext)) {
    return <PreviewSurface fileId={file.id} covered={covered} page={page} pageKey={pageKey} />;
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

// ---------------------------------------------------------------------------
// Annoter un PDF : surligner ou souligner en sélectionnant, notes, extraction vers une page.

const COLORS = [
  { id: "yellow", css: "#ffd633", label: "Jaune" },
  { id: "green", css: "#59d973", label: "Vert" },
  { id: "blue", css: "#59a5ff", label: "Bleu" },
  { id: "pink", css: "#ff73b3", label: "Rose" },
];

type Mark = { page: number; kind: "highlight" | "underline" | "note"; text: string; color: string };

function marksToMarkdown(name: string, marks: Mark[]) {
  const lines = [`# Surlignages — ${name.replace(/\.pdf$/i, "")}`, ""];
  let page = 0;
  for (const m of marks) {
    if (m.page !== page) {
      page = m.page;
      lines.push("", `## Page ${page}`, "");
    }
    if (m.kind === "note") lines.push(`> [!idee] ${m.text}`, "");
    else lines.push(m.kind === "underline" ? `- *${m.text}*` : `- ${m.text}`);
  }
  return lines.join("\n");
}

function PdfTools({ file }: { file: FileMeta }) {
  const [tool, setTool] = useState<"none" | "highlight" | "underline">("none");
  const [color, setColor] = useState("yellow");
  const [count, setCount] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void call("pdfTool", { tool, color });
  }, [tool, color]);
  useEffect(() => () => void call("pdfTool", { tool: "none", color: "yellow" }), []);
  useEffect(() => {
    void call<{ count?: number }>("pdfMarks", { id: file.id }).then((r) => setCount(r?.count ?? 0)).catch(() => undefined);
    return onNative((event: any) => {
      if (event.type === "pdfMarks" && event.id === file.id) setCount(event.count ?? 0);
    });
  }, [file.id]);

  const extract = async () => {
    setBusy(true);
    try {
      const r = await call<{ marks: Mark[] }>("pdfMarks", { id: file.id });
      if (!r?.marks?.length) return;
      const md = marksToMarkdown(file.name, r.marks);
      const { title, body } = { title: md.split("\n")[0].replace(/^#\s+/, ""), body: md.split("\n").slice(1).join("\n") };
      const blocks = resultToBlocks({ name: title, kind: "markdown", text: body });
      const page = await call<{ id: string }>("createPage", { parentId: file.pageId, title, icon: "🖍️", content: JSON.stringify(blocks) });
      window.dispatchEvent(new CustomEvent("amphi-pages-changed"));
      window.setTimeout(() => openPage(page.id), 150);
    } finally {
      setBusy(false);
    }
  };

  if (note !== null)
    return (
      <form
        className="pdf-note"
        onSubmit={(e) => {
          e.preventDefault();
          if (note.trim()) void call("pdfAddNote", { text: note.trim() });
          setNote(null);
        }}
      >
        <MessageSquarePlus size={14} />
        <input autoFocus value={note} placeholder="Ta note (sur la sélection ou en haut de la page)…" onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setNote(null)} />
      </form>
    );

  return (
    <div className="pdf-tools" role="toolbar" aria-label="Annoter le PDF">
      <button className={`pdf-tool${tool === "highlight" ? " on" : ""}`} onClick={() => setTool(tool === "highlight" ? "none" : "highlight")} title="Surligner : sélectionne du texte dans le PDF">
        <Highlighter size={15} />
      </button>
      <button className={`pdf-tool${tool === "underline" ? " on" : ""}`} onClick={() => setTool(tool === "underline" ? "none" : "underline")} title="Souligner">
        <Underline size={15} />
      </button>
      <span className={`pdf-colors${tool !== "none" ? " open" : ""}`}>
        {COLORS.map((c) => (
          <button key={c.id} className={`pdf-color${color === c.id ? " on" : ""}`} style={{ "--c": c.css } as React.CSSProperties} onClick={() => setColor(c.id)} title={c.label} aria-label={c.label} />
        ))}
      </span>
      <button className="pdf-tool" onClick={() => setNote("")} title="Ajouter une note">
        <MessageSquarePlus size={15} />
      </button>
      <button className="pdf-tool text" disabled={!count || busy} onClick={() => void extract()} title="Ranger les surlignages et notes dans une nouvelle page">
        <ListPlus size={15} /> {count ? `Extraire (${count})` : "Extraire"}
      </button>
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
  onCite,
  page,
  pageKey,
}: {
  file: FileMeta;
  covered: boolean;
  /** Vrai quand le fichier est affiché à côté des notes. */
  side?: boolean;
  onClose(): void;
  onSide?(): void;
  onTask(task: PageTask | "notes"): void;
  /** À côté des notes : citer le passage sélectionné (ou la page affichée) dans la page de gauche. */
  onCite?(): void;
  page?: number;
  pageKey?: number;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === " " && !side && (e.target as Element)?.tagName !== "BUTTON" && !typingElsewhere(e)) {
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
          {onCite && (
            <button className="icon-text cite" onClick={onCite} title="Ajoute le passage sélectionné (ou la page affichée) dans tes notes, avec un lien vers cette page du document">
              <Quote size={15} /> Citer dans mes notes
            </button>
          )}
          {isNative && file.ext.toLowerCase() === "pdf" && <PdfTools file={file} />}
          {hasText(file.ext) && (
            <button className="icon-text ai" onClick={() => onTask("notes")} title="Créer une page de notes structurées depuis ce document">
              <Sparkles size={15} />
              {!side && " Notes"}
            </button>
          )}
          {!side && hasText(file.ext) && (
            <button className="icon-text ai" onClick={() => onTask("sheet")} title="Fiche de révision">
              Fiche
            </button>
          )}
          {!side && hasText(file.ext) && (
            <button className="icon-text ai" onClick={() => onTask("quiz")} title="Quiz">
              Quiz
            </button>
          )}
          {onSide && file.ext.toLowerCase() === "pdf" && (
            <button className="icon-button" onClick={onSide} title="Ouvrir à côté de mes notes">
              <Columns2 size={16} />
            </button>
          )}
          {!side && (
            <>
              <button className="icon-button" onClick={() => call("quickLook", { ids: [file.id] })} title="Aperçu Quick Look (Espace)">
                <Eye size={16} />
              </button>
              <button className="icon-button" onClick={() => call("openFile", { id: file.id })} title="Ouvrir avec l'app par défaut">
                <ExternalLink size={16} />
              </button>
              <button className="icon-button" onClick={() => call("revealFile", { id: file.id })} title="Afficher dans le Finder">
                <Search size={16} />
              </button>
            </>
          )}
          <button className="icon-button" onClick={onClose} title="Fermer">
            <X size={16} />
          </button>
        </div>
      </div>
      <FileBody file={file} covered={covered} page={page} pageKey={pageKey} />
    </div>
  );
}
