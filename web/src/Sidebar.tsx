import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Checklist } from "./Onboarding";
import {
  Bot,
  CalendarDays,
  Trash2 as TrashIcon,
  Columns2,
  House,
  Settings as SettingsIcon,
  Camera,
  ChevronRight,
  FilePlus2,
  FolderPlus,
  LayoutGrid,
  ListChecks,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  SquareStack,
  Trash2,
  FileText,
} from "lucide-react";
import type { PageMeta } from "./bridge";
import { EngineSwitch } from "./AIMenu";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import { PageGlyph } from "./icons";

type Props = {
  pages: PageMeta[];
  currentId: string | null;
  view: string;
  expanded: Set<string>;
  dueCount: number;
  openTasks: number;
  running: number;
  busyPages: Set<string>;
  onToggle(id: string): void;
  onOpen(id: string): void;
  onCreate(parentId: string | null, folder?: boolean): void;
  onDelete(id: string): void;
  onRename(id: string): void;
  onMove(id: string, parentId: string | null): void;
  onMoveItems(ids: string[], parentId: string | null): void;
  onSetView(id: string, view: "doc" | "folder"): void;
  onSearch(): void;
  onPhoto(): void;
  onTasks(): void;
  onReview(): void;
  onHome(): void;
  onPlanning(): void;
  onAgents(): void;
  onTrash(): void;
  /** Pages ou fichiers glissés sur « Corbeille ». */
  onTrashDrop(ids: string[]): void;
  onOpenSide(id: string): void;
  onSettings(): void;
};

export function Sidebar(props: Props) {
  const { pages, expanded } = props;
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  // La page ouverte est surlignée par une pastille qui glisse d'une page à l'autre (comme sur iOS),
  // posée par-dessus l'arbre plutôt que redessinée sur chaque ligne.
  const tree = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLDivElement>(null);
  const placed = useRef(false);
  useLayoutEffect(() => {
    const box = tree.current;
    const marker = pill.current;
    if (!box || !marker) return;
    const row = box.querySelector<HTMLElement>(".tree-row.active");
    if (!row) {
      marker.style.opacity = "0";
      placed.current = false;
      return;
    }
    const top = row.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    // Première fois (ou après une page cachée) : la pastille apparaît sur place, sans glisser depuis le haut.
    marker.classList.toggle("instant", !placed.current);
    marker.style.transform = `translateY(${top}px)`;
    marker.style.height = `${row.offsetHeight}px`;
    marker.style.opacity = "1";
    placed.current = true;
  });
  // Corbeille : elle s'ouvre au survol d'un glisser, et « avale » ce qu'on y dépose.
  const [trashOver, setTrashOver] = useState(false);
  const [trashGulp, setTrashGulp] = useState(false);
  // Une page dont l'agent vient de finir s'illumine un instant.
  const [finished, setFinished] = useState<Set<string>>(new Set());
  const previousBusy = useRef<Set<string>>(new Set());
  const busyKey = [...props.busyPages].sort().join();
  useEffect(() => {
    const done = [...previousBusy.current].filter((id) => !props.busyPages.has(id));
    previousBusy.current = new Set(props.busyPages);
    if (!done.length) return;
    setFinished((prev) => new Set([...prev, ...done]));
    // Sans annuler : si un autre agent finit entre-temps, chaque page s'éteint quand même à son tour.
    window.setTimeout(() => setFinished((prev) => new Set([...prev].filter((id) => !done.includes(id)))), 1400);
  }, [busyKey]);
  const children = (parentId: string | null) =>
    pages.filter((p) => p.parentId === parentId).sort((a, b) => a.sort - b.sort);
  const isFolder = (p: PageMeta) => p.view === "folder" || pages.some((c) => c.parentId === p.id) || (p.fileCount ?? 0) > 0;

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
    const items = e.dataTransfer.getData("text/amphi-items");
    if (items) {
      const ids = (JSON.parse(items) as string[]).filter((id) => id !== parentId && !(parentId && isDescendant(parentId, id)));
      // Sur « Mes cours », toutes les pages choisies remontent (un fichier, lui, reste dans son dossier).
      const movable = parentId ? ids : ids.filter((id) => pages.some((p) => p.id === id));
      if (movable.length) props.onMoveItems(movable, parentId);
      return;
    }
    const id = e.dataTransfer.getData("text/amphi-page");
    if (!id || id === parentId || (parentId && isDescendant(parentId, id))) return;
    props.onMove(id, parentId);
  };

  const pageMenu = (page: PageMeta): MenuItem[] => [
    { label: "Ouvrir à côté", icon: <Columns2 size={15} />, hint: "⌥ clic", run: () => props.onOpenSide(page.id) },
    "separator",
    { label: "Renommer", icon: <Pencil size={15} />, run: () => props.onRename(page.id) },
    { label: "Nouvelle page dedans", icon: <FilePlus2 size={15} />, run: () => props.onCreate(page.id) },
    { label: "Nouveau dossier dedans", icon: <FolderPlus size={15} />, run: () => props.onCreate(page.id, true) },
    "separator",
    page.view === "folder"
      ? { label: "Afficher en document", icon: <FileText size={15} />, run: () => props.onSetView(page.id, "doc") }
      : { label: "Afficher en dossier", icon: <LayoutGrid size={15} />, run: () => props.onSetView(page.id, "folder") },
    "separator",
    { label: "Supprimer", icon: <Trash2 size={15} />, danger: true, run: () => props.onDelete(page.id) },
  ];

  const renderTree = (parentId: string | null, depth: number): React.ReactNode =>
    children(parentId).map((page) => {
      const kids = children(page.id);
      const open = expanded.has(page.id);
      const folder = isFolder(page);
      return (
        <div key={page.id} className="tree-node">
          <div
            className={`tree-row${page.id === props.currentId ? " active" : ""}${dropTarget === page.id ? " drop" : ""}${props.busyPages.has(page.id) ? " working" : ""}${finished.has(page.id) ? " finished" : ""}`}
            style={{ paddingLeft: 6 + depth * 16 }}
            onClick={(e) => (e.altKey ? props.onOpenSide(page.id) : props.onOpen(page.id))}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu({ x: e.clientX, y: e.clientY, items: pageMenu(page) });
            }}
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData("text/amphi-page", page.id);
              e.dataTransfer.setData("text/amphi-items", JSON.stringify([page.id]));
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setDropTarget(page.id);
            }}
            onDragLeave={() => setDropTarget(null)}
            onDrop={(e) => drop(e, page.id)}
          >
            <button
              className={`tree-chevron${open ? " open" : ""}${kids.length ? "" : " leaf"}`}
              onClick={(e) => {
                e.stopPropagation();
                if (kids.length) props.onToggle(page.id);
              }}
              tabIndex={-1}
              aria-label={open ? "Replier" : "Déplier"}
            >
              <ChevronRight size={13} strokeWidth={2.25} />
            </button>
            <span className="tree-icon">
              <PageGlyph page={page} folder={folder} size={16} />
            </span>
            <span className="tree-title">{page.title || "Sans titre"}</span>
            {props.busyPages.has(page.id) && <span className="mini-ring" title="Un agent travaille sur cette page" />}
            <span className="tree-actions">
              <button
                title="Options"
                onClick={(e) => {
                  e.stopPropagation();
                  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  setMenu({ x: r.left, y: r.bottom + 4, items: pageMenu(page) });
                }}
              >
                <MoreHorizontal size={14} />
              </button>
              <button
                title="Ajouter une page dedans"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onCreate(page.id);
                }}
              >
                <Plus size={14} />
              </button>
            </span>
          </div>
          {open && kids.length > 0 && <div className="tree-children">{renderTree(page.id, depth + 1)}</div>}
        </div>
      );
    });

  return (
    <aside className="sidebar">
      <div className="sidebar-top" />
      <button className="search-pill" onClick={props.onSearch}>
        <Search size={14} />
        <span>Rechercher</span>
        <kbd>⌘K</kbd>
      </button>
      <nav className="sidebar-nav">
        <button className={props.view === "home" ? "active" : ""} onClick={props.onHome}>
          <House size={16} />
          <span>Accueil</span>
        </button>
        <button className={props.view === "planning" ? "active" : ""} onClick={props.onPlanning}>
          <CalendarDays size={16} />
          <span>Planning</span>
          <kbd>⇧⌘L</kbd>
        </button>
        <button className={props.view === "agents" ? "active" : ""} onClick={props.onAgents}>
          <Bot size={16} />
          <span>Agents</span>
          {props.running > 0 ? <span className="mini-ring" /> : <kbd>⇧⌘A</kbd>}
        </button>
        <button className={props.view === "tasks" ? "active" : ""} onClick={props.onTasks}>
          <ListChecks size={16} />
          <span>Tâches</span>
          {props.openTasks > 0 && <span className="count">{props.openTasks}</span>}
        </button>
        <button className={props.view === "review" ? "active" : ""} onClick={props.onReview}>
          <SquareStack size={16} />
          <span>Réviser</span>
          {props.dueCount > 0 && <span className="badge">{props.dueCount}</span>}
        </button>
        <button onClick={props.onPhoto}>
          <Camera size={16} />
          <span>Photo de la diapo</span>
          <kbd>⇧⌘P</kbd>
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
        <span>Mes cours</span>
        <span className="section-actions">
          <button title="Nouveau dossier (⌥⌘N)" onClick={() => props.onCreate(null, true)}>
            <FolderPlus size={14} />
          </button>
          <button title="Nouvelle page (⌘N)" onClick={() => props.onCreate(null)}>
            <Plus size={15} />
          </button>
        </span>
      </div>
      <div className="tree" ref={tree}>
        <div className="tree-pill" ref={pill} aria-hidden />
        {renderTree(null, 0)}
      </div>
      <div className="sidebar-foot">
        {props.running > 0 && (
          <div className="agents-busy">
            <span className="mini-ring" /> {props.running} agent{props.running > 1 ? "s" : ""} au travail
          </div>
        )}
        <Checklist />
        <button
          className={`trash-link${props.view === "trash" ? " active" : ""}${trashOver ? " drop-over" : ""}${trashGulp ? " gulp" : ""}`}
          onClick={props.onTrash}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes("text/amphi-items") && !e.dataTransfer.types.includes("text/amphi-page")) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            if (!trashOver) setTrashOver(true);
          }}
          onDragLeave={() => setTrashOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setTrashOver(false);
            let ids: string[] = [];
            try {
              ids = JSON.parse(e.dataTransfer.getData("text/amphi-items") || "[]");
            } catch {
              ids = [];
            }
            const single = e.dataTransfer.getData("text/amphi-page");
            if (!ids.length && single) ids = [single];
            if (!ids.length) return;
            setTrashGulp(true);
            window.setTimeout(() => setTrashGulp(false), 600);
            props.onTrashDrop(ids);
          }}
        >
          <TrashIcon size={14} /> {trashOver ? "Mettre à la corbeille" : "Corbeille"}
        </button>
        <div className="sidebar-foot-row">
          <EngineSwitch />
          <button className="icon-button" onClick={props.onSettings} title="Réglages (⌘,)">
            <SettingsIcon size={16} />
          </button>
        </div>
      </div>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </aside>
  );
}
