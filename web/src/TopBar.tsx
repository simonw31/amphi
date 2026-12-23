import { useEffect } from "react";
import { Camera, ChevronLeft, ChevronRight, Columns2, FileText, LayoutGrid, RectangleVertical, Mic, MoreHorizontal, PanelLeft, Share2, Sparkles, Target, X } from "lucide-react";
import type { FileMeta, Page, PageMeta } from "./bridge";
import { cancelJob, ENGINE_LABEL, type Job, type PageTask } from "./ai";
import { EngineSwitch } from "./AIMenu";
import { FileGlyph } from "./icons";
import type { StoredQuiz } from "./Quiz";

// Barre du haut : navigation, fil d'Ariane, travaux de l'IA en cours et actions de la page.

/** Écran affiché dans la zone principale. */
export type View = "page" | "tasks" | "review" | "file" | "home" | "trash" | "planning" | "agents";

const SCREEN_LABEL: Record<string, string> = { tasks: "Tâches", home: "Accueil", trash: "Corbeille", planning: "Planning", agents: "Agents", review: "Révision" };

function Dropdown({ onClose, children }: { onClose(): void; children: React.ReactNode }) {
  useEffect(() => {
    const onDown = (e: MouseEvent) => !(e.target as Element).closest?.(".topbar-menu") && onClose();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && onClose();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);
  return <div className="dropdown">{children}</div>;
}

/** Menu « Produire » : retravailler la page ou en tirer une fiche, un quiz, des flashcards. */
function ProduceMenu(props: { onClose(): void; onRework(kind: "fix" | "format"): void; onPageTask(task: PageTask): void; onSlides(): void }) {
  const pick = (run: () => void) => () => {
    props.onClose();
    run();
  };
  return (
    <Dropdown onClose={props.onClose}>
      <div className="dropdown-title">Retravailler cette page</div>
      <button className="dropdown-item" onClick={pick(() => props.onRework("format"))}>
        <span className="dropdown-emoji">✨</span>
        <span>
          Mettre en forme joliment <kbd>⌥⌘F</kbd>
          <small>Titres, encadrés, tableaux, gras… sans rien perdre</small>
        </span>
      </button>
      <button className="dropdown-item" onClick={pick(() => props.onRework("fix"))}>
        <span className="dropdown-emoji">✍️</span>
        <span>
          Corriger les fautes <kbd>⌥⌘K</kbd>
          <small>Orthographe et grammaire, rien d'autre</small>
        </span>
      </button>
      <div className="dropdown-title">Produire à partir de cette page</div>
      {(
        [
          ["sheet", "📝", "Fiche de révision", "Nouvelle sous-page structurée"],
          ["quiz", "🎯", "Quiz", "QCM de 8 questions corrigées"],
          ["cards", "🃏", "Flashcards", "Ajoutées à ta révision espacée"],
        ] as const
      ).map(([task, emoji, label, sub]) => (
        <button key={task} className="dropdown-item" onClick={pick(() => props.onPageTask(task))}>
          <span className="dropdown-emoji">{emoji}</span>
          <span>
            {label}
            <small>{sub}</small>
          </span>
        </button>
      ))}
      <button className="dropdown-item" onClick={pick(props.onSlides)}>
        <span className="dropdown-emoji">🖼️</span>
        <span>
          Diapos → notes
          <small>Chaque photo de diapo devient du texte</small>
        </span>
      </button>
      <div className="dropdown-foot">
        <EngineSwitch compact />
      </div>
    </Dropdown>
  );
}

export function TopBar(props: {
  view: View;
  current: Page | null;
  isFolderView: boolean;
  breadcrumbs: PageMeta[];
  openFile: FileMeta | null;
  showSidebar: boolean;
  canBack: boolean;
  canForward: boolean;
  jobs: Job[];
  now: number;
  saving: "saving" | "saved" | "error";
  quizzes: StoredQuiz[];
  pageMenu: boolean;
  recording: boolean;
  onShowSidebar(): void;
  onBack(): void;
  onForward(): void;
  onOpenPage(id: string): void;
  onLeaveScreen(): void;
  onSetPageView(id: string, mode: "doc" | "folder"): void;
  /** Vue « Mise en page » (feuilles A4). */
  sheet: boolean;
  onSheet(on: boolean): void;
  /** Ouvrir un document ou une page à côté (écran divisé). */
  onSplit(): void;
  onOpenQuiz(): void;
  onPageMenu(open: boolean | ((open: boolean) => boolean)): void;
  onRework(kind: "fix" | "format"): void;
  onPageTask(task: PageTask): void;
  onSlides(): void;
  onShare(): void;
  onMore(anchor: DOMRect): void;
  onRecord(): void;
  onPhoto(): void;
}) {
  const { view, current, isFolderView, saving, quizzes } = props;
  return (
    <header className="topbar">
      <div className="topbar-left">
        {!props.showSidebar && (
          <button className="icon-button" onClick={props.onShowSidebar} title="Afficher la barre latérale (⌃⌘S)">
            <PanelLeft size={16} />
          </button>
        )}
        <button className="icon-button" onClick={props.onBack} disabled={!props.canBack} title="Page précédente (⌘[)">
          <ChevronLeft size={17} />
        </button>
        <button className="icon-button" onClick={props.onForward} disabled={!props.canForward} title="Page suivante (⌘])">
          <ChevronRight size={17} />
        </button>
        <div className="breadcrumbs">
          {view === "page" || view === "file" ? (
            <>
              {props.breadcrumbs.map((page, i) => (
                <span key={page.id} className="crumb">
                  {i > 0 && <span className="crumb-sep">/</span>}
                  <button onClick={() => props.onOpenPage(page.id)}>
                    {page.icon && <span className="crumb-icon">{page.icon}</span>}
                    <span className="ellipsis">{page.title || "Sans titre"}</span>
                  </button>
                </span>
              ))}
              {view === "file" && props.openFile && (
                <span className="crumb">
                  <span className="crumb-sep">/</span>
                  <span className="crumb-file">
                    <FileGlyph ext={props.openFile.ext} size={14} /> <span className="ellipsis">{props.openFile.name}</span>
                  </span>
                </span>
              )}
            </>
          ) : (
            <span className="crumb">
              <button onClick={props.onLeaveScreen}>{SCREEN_LABEL[view] ?? ""}</button>
            </span>
          )}
        </div>
      </div>
      <div className="topbar-right">
        {props.jobs.map((job) => (
          <span key={job.id} className={`job-chip engine-${job.engine}`}>
            <span className="mini-ring" aria-hidden />
            {ENGINE_LABEL[job.engine]} · {job.label} · {Math.round((props.now - job.startedAt) / 1000)} s
            <button onClick={() => cancelJob(job.id)} aria-label="Annuler">
              <X size={11} />
            </button>
          </span>
        ))}
        {view === "page" && current && (
          <>
            {!isFolderView && (
              <span
                className={`save-dot ${saving}`}
                title={saving === "saving" ? "Enregistrement…" : saving === "error" ? "Échec d'enregistrement, nouvelle tentative en cours" : "Enregistré"}
              />
            )}
            {current.view !== "board" && (
            <div className="segmented icons" role="radiogroup" aria-label="Affichage">
              <button
                className={!isFolderView && !props.sheet ? "on" : ""}
                onClick={() => {
                  props.onSheet(false);
                  props.onSetPageView(current.id, "doc");
                }}
                title="Document (⇧⌘D)"
              >
                <FileText size={15} />
              </button>
              <button
                className={!isFolderView && props.sheet ? "on" : ""}
                onClick={() => {
                  props.onSheet(true);
                  if (isFolderView) props.onSetPageView(current.id, "doc");
                }}
                title="Mise en page : feuilles A4, comme à l'export (⌥⌘L)"
              >
                <RectangleVertical size={15} />
              </button>
              <button className={isFolderView ? "on" : ""} onClick={() => props.onSetPageView(current.id, "folder")} title="Dossier (⇧⌘D)">
                <LayoutGrid size={15} />
              </button>
            </div>
            )}
            {!isFolderView && (
              <button className="icon-button split-button" onClick={props.onSplit} title="Ouvrir un PDF ou une page à côté (⌥⌘O)" aria-label="Ouvrir à côté">
                <Columns2 size={16} />
              </button>
            )}
            {quizzes.length > 0 && (
              <button className="topbar-button" onClick={props.onOpenQuiz} title="Lancer le dernier quiz de la page">
                <Target size={15} /> <span className="topbar-label">Quiz{quizzes[0].best != null ? ` · ${Math.round(quizzes[0].best * 100)} %` : ""}</span>
              </button>
            )}
            {!isFolderView && current.view !== "board" && (
              <div className="topbar-menu">
                <button className="topbar-button ai" onClick={() => props.onPageMenu((m) => !m)} aria-expanded={props.pageMenu} aria-label="Produire">
                  <Sparkles size={15} /> <span className="topbar-label">Produire</span>
                </button>
                {props.pageMenu && (
                  <ProduceMenu onClose={() => props.onPageMenu(false)} onRework={props.onRework} onPageTask={props.onPageTask} onSlides={props.onSlides} />
                )}
              </div>
            )}
            <button className="topbar-button" onClick={props.onShare} title="Partager : Google Docs, Word, PDF…" aria-label="Partager">
              <Share2 size={15} /> <span className="topbar-label">Partager</span>
            </button>
            <button className="icon-button" title="Plus d'options" onClick={(e) => props.onMore((e.currentTarget as HTMLElement).getBoundingClientRect())}>
              <MoreHorizontal size={17} />
            </button>
            <button
              className={`icon-button rec-toggle${props.recording ? " on" : ""}`}
              onClick={props.onRecord}
              title={!props.recording ? "Enregistrer le cours (⌥⌘R)" : "Terminer l'enregistrement"}
            >
              <Mic size={16} />
            </button>
            {!isFolderView && (
              <button className="icon-button" onClick={props.onPhoto} title="Photo de la diapo depuis l'iPhone (⇧⌘P)">
                <Camera size={16} />
              </button>
            )}
          </>
        )}
      </div>
    </header>
  );
}
