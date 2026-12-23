import { lazy, Suspense, type Ref } from "react";
import { X } from "lucide-react";
import type { FileMeta, Page, PageMeta } from "./bridge";
import { Safe } from "./Guard";
import { PageEditor, type EditorHandle } from "./PageEditor";

const BoardView = lazy(() => import("./BoardView").then((m) => ({ default: m.BoardView })));
import type { PageTask } from "./ai";

// Écran divisé : poignée de redimensionnement et volet de droite (une page ou un document).

const FileView = lazy(() => import("./FileView").then((m) => ({ default: m.FileView })));

/** `page` : page du PDF à montrer ; `at` change à chaque clic sur un lien, pour y retourner même si c'est la même.
 *  `rev` : page modifiée ailleurs (tâche cochée, agent), l'éditeur se recharge. */
export type Side = { kind: "file"; file: FileMeta; page?: number; at?: number } | { kind: "page"; page: Page; rev?: number };

export function readSideWidth() {
  try {
    return Number(localStorage.getItem("amphi-side-width")) || 50;
  } catch {
    return 50;
  }
}

export function SidePane(props: {
  side: Side;
  pages: PageMeta[];
  dark: boolean;
  covered: boolean;
  prediction: boolean;
  editorRef: Ref<EditorHandle>;
  onResize(width: number | ((width: number) => number)): void;
  onClose(): void;
  onRetry(): Promise<unknown>;
  onOpenFull(id: string): void;
  onFileTask(file: FileMeta, task: PageTask | "notes"): void;
  onMetaChange(id: string, title: string, icon: string): void;
  onToast(message: string): void;
  /** Citer le passage du document dans la page de gauche. */
  onCite?(file: FileMeta): void;
}) {
  const { side, pages, onResize } = props;
  return (
    <>
      <div
        className="split-divider"
        onMouseDown={(e) => {
          e.preventDefault();
          const box = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
          const onMove = (ev: MouseEvent) => {
            const pct = Math.min(75, Math.max(25, ((box.right - ev.clientX) / box.width) * 100));
            onResize(pct);
          };
          const onUp = () => {
            window.removeEventListener("mousemove", onMove);
            window.removeEventListener("mouseup", onUp);
            onResize((w) => {
              try {
                localStorage.setItem("amphi-side-width", String(Math.round(w)));
              } catch {
                // largeur non mémorisée
              }
              return w;
            });
          };
          window.addEventListener("mousemove", onMove);
          window.addEventListener("mouseup", onUp);
        }}
        onDoubleClick={() => onResize(50)}
        title="Glisser pour redimensionner, double-clic pour centrer"
      />
      <div className="side-pane">
        <Safe onRetry={props.onRetry}>
          {side.kind === "file" ? (
            <FileView
              file={side.file}
              covered={props.covered}
              side
              page={side.page}
              pageKey={side.at}
              onClose={props.onClose}
              onTask={(task) => props.onFileTask(side.file, task)}
              onCite={props.onCite ? () => props.onCite!(side.file) : undefined}
            />
          ) : (
            <>
              <div className="file-bar">
                <span className="file-bar-name">
                  <span>{side.page.icon || "📄"}</span>
                  <span className="ellipsis">{pages.find((p) => p.id === side.page.id)?.title || side.page.title || "Sans titre"}</span>
                </span>
                <div className="file-bar-actions">
                  <button className="icon-text" onClick={() => props.onOpenFull(side.page.id)} title="Ouvrir en grand">
                    Ouvrir en grand
                  </button>
                  <button className="icon-button" onClick={props.onClose} title="Fermer (⌥⌘W)">
                    <X size={16} />
                  </button>
                </div>
              </div>
              <div className="side-scroll">
                {side.page.view === "board" ? (
                  <Suspense fallback={null}>
                    <BoardView key={`side-${side.page.id}:${side.rev ?? 0}`} page={side.page} dark={props.dark} onSaving={() => undefined} onMetaChange={props.onMetaChange} />
                  </Suspense>
                ) : (
                <PageEditor
                  key={`side-${side.page.id}:${side.rev ?? 0}`}
                  ref={props.editorRef}
                  page={side.page}
                  dark={props.dark}
                  onMetaChange={props.onMetaChange}
                  onSaving={() => undefined}
                  onToast={props.onToast}
                  courseRootId={pages.find((p) => p.id === side.page.id)?.parentId ?? side.page.id}
                  prediction={props.prediction}
                />
                )}
              </div>
            </>
          )}
        </Safe>
      </div>
    </>
  );
}
