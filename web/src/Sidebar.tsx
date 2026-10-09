import { useState } from "react";
import type { PageMeta } from "./bridge";
import { EngineSwitch } from "./AIMenu";

type Props = {
  pages: PageMeta[];
  currentId: string | null;
  view: "page" | "tasks" | "review";
  expanded: Set<string>;
  dueCount: number;
  running: number;
  busyPages: Set<string>;
  onToggle(id: string): void;
  onOpen(id: string): void;
  onCreate(parentId: string | null): void;
  onDelete(id: string): void;
  onMove(id: string, parentId: string | null): void;
  onSearch(): void;
  onPhoto(): void;
  onTasks(): void;
  onReview(): void;
};

export function Sidebar(props: Props) {
  const { pages, expanded } = props;
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const children = (parentId: string | null) =>
    pages.filter((p) => p.parentId === parentId).sort((a, b) => a.sort - b.sort);

  // Empêche de ranger une page dans l'une de ses propres sous-pages.
  const isDescendant = (id: string, ancestor: string): boolean => {
    let page = pages.find((p) => p.id === id);
    while (page?.parentId) {
      if (page.parentId === ancestor) return true;
      page = pages.find((p) => p.id === page!.parentId);
    }
    return false;
  };

  const drop = (e: React.DragEvent, parentId: string | null) => {
    e.preventDefault();
    setDropTarget(null);
    const id = e.dataTransfer.getData("text/amphi-page");
    if (!id || id === parentId || (parentId && isDescendant(parentId, id))) return;
    props.onMove(id, parentId);
  };

  const renderTree = (parentId: string | null, depth: number): React.ReactNode =>
    children(parentId).map((page) => {
      const kids = children(page.id);
      const open = expanded.has(page.id);
      return (
        <div key={page.id}>
          <div
            className={`tree-row${page.id === props.currentId ? " active" : ""}${dropTarget === page.id ? " drop" : ""}`}
            style={{ paddingLeft: 8 + depth * 14 }}
            onClick={() => props.onOpen(page.id)}
            draggable
            onDragStart={(e) => e.dataTransfer.setData("text/amphi-page", page.id)}
            onDragOver={(e) => {
              e.preventDefault();
              setDropTarget(page.id);
            }}
            onDragLeave={() => setDropTarget(null)}
            onDrop={(e) => drop(e, page.id)}
          >
            <button
              className={`chevron${open ? " open" : ""}${kids.length ? "" : " empty"}`}
              onClick={(e) => {
                e.stopPropagation();
                props.onToggle(page.id);
              }}
              aria-label={open ? "Replier" : "Déplier"}
            >
              ›
            </button>
            <span className="tree-icon">{page.icon || (kids.length ? "📁" : "📄")}</span>
            <span className="tree-title">{page.title || "Sans titre"}</span>
            {props.busyPages.has(page.id) && <span className="mini-ring" title="Un agent travaille sur cette page" />}
            <span className="tree-actions">
              <button
                title="Supprimer"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onDelete(page.id);
                }}
              >
                ⌫
              </button>
              <button
                title="Ajouter une sous-page"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onCreate(page.id);
                }}
              >
                +
              </button>
            </span>
          </div>
          {open && (kids.length ? renderTree(page.id, depth + 1) : <div className="tree-empty" style={{ paddingLeft: 34 + depth * 14 }}>Aucune page</div>)}
        </div>
      );
    });

  return (
    <aside className="sidebar">
      <div className="sidebar-top" />
      <nav className="sidebar-actions">
        <button onClick={props.onSearch}>
          <span className="action-icon">⌕</span> Rechercher <kbd>⌘K</kbd>
        </button>
        <button onClick={() => props.onCreate(null)}>
          <span className="action-icon">＋</span> Nouvelle page <kbd>⌘N</kbd>
        </button>
        <button onClick={props.onPhoto}>
          <span className="action-icon">◉</span> Photo de la diapo <kbd>⌘⇧P</kbd>
        </button>
        <button className={props.view === "tasks" ? "active" : ""} onClick={props.onTasks}>
          <span className="action-icon">☑</span> Tâches <kbd>⌘⇧T</kbd>
        </button>
        <button className={props.view === "review" ? "active" : ""} onClick={props.onReview}>
          <span className="action-icon">🃏</span> Réviser
          {props.dueCount > 0 ? <span className="badge">{props.dueCount}</span> : <kbd>⌘⇧R</kbd>}
        </button>
      </nav>
      <div
        className={`sidebar-section${dropTarget === "root" ? " drop" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDropTarget("root");
        }}
        onDragLeave={() => setDropTarget(null)}
        onDrop={(e) => drop(e, null)}
      >
        Pages
      </div>
      <div className="tree">{renderTree(null, 0)}</div>
      <div className="sidebar-foot">
        {props.running > 0 && (
          <div className="agents-busy">
            <span className="mini-ring" /> {props.running} agent{props.running > 1 ? "s" : ""} au travail
          </div>
        )}
        <EngineSwitch />
      </div>
    </aside>
  );
}
