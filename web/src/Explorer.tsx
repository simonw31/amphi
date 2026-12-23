import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownAZ,
  Eye,
  ExternalLink,
  FilePlus2,
  FolderOpen,
  FolderPlus,
  LayoutGrid,
  List,
  Pencil,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { thumbUrl, type FileMeta, type PageMeta } from "./bridge";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import { FileGlyph, fileKind, formatDate, formatSize, hasText, PageGlyph } from "./icons";
import type { PageTask } from "./ai";
import { fold } from "./dates";
import { composing } from "./keys";

export type Item = { kind: "page"; page: PageMeta; folder: boolean } | { kind: "file"; file: FileMeta };

const itemId = (item: Item) => (item.kind === "page" ? item.page.id : item.file.id);
const itemName = (item: Item) => (item.kind === "page" ? item.page.title || "Sans titre" : item.file.name);

type Sort = "name" | "date" | "type";
type Layout = "grid" | "list";

function readPref<T extends string>(key: string, fallback: T): T {
  try {
    return (localStorage.getItem(key) as T) || fallback;
  } catch {
    return fallback;
  }
}

function writePref(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // préférence non mémorisée
  }
}

/** Thumbnail d'un fichier, avec repli sur l'icône de son type. */
function FileThumb({ file, size }: { file: FileMeta; size: number }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <FileGlyph ext={file.ext} size={size} />;
  return <img className="file-thumb" src={thumbUrl(file)} alt="" draggable={false} loading="lazy" decoding="async" onError={() => setFailed(true)} />;
}

export function Explorer({
  folder,
  pages,
  files,
  onOpenPage,
  onOpenFile,
  onCreate,
  onImport,
  onDropFiles,
  onRename,
  onDelete,
  onMove,
  onQuickLook,
  onReveal,
  onOpenExternal,
  onFileTask,
  onConvert,
}: {
  folder: PageMeta;
  pages: PageMeta[];
  files: FileMeta[];
  onOpenPage(id: string): void;
  onOpenFile(file: FileMeta): void;
  onCreate(kind: "page" | "folder"): void;
  onImport(): void;
  onDropFiles(files: File[]): void;
  onRename(item: Item, name: string): void;
  onDelete(items: Item[]): void;
  onMove(items: Item[], targetPageId: string): void;
  onQuickLook(files: FileMeta[]): void;
  onReveal(file: FileMeta): void;
  onOpenExternal(file: FileMeta): void;
  onFileTask(file: FileMeta, task: PageTask | "notes"): void;
  onConvert?(file: FileMeta): void;
}) {
  const [layout, setLayout] = useState<Layout>(() => readPref("amphi-explorer-layout", "grid"));
  const [sort, setSort] = useState<Sort>(() => readPref("amphi-explorer-sort", "name"));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  // Dernier élément atteint : avec ⇧, les flèches étendent la sélection depuis l'ancre jusqu'à lui.
  const cursor = useRef<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [dropping, setDropping] = useState(false);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const gridRef = useRef<HTMLDivElement>(null);

  const items = useMemo<Item[]>(() => {
    const children = pages.filter((p) => p.parentId === folder.id);
    const isFolder = (p: PageMeta) => p.view === "folder" || pages.some((c) => c.parentId === p.id) || (p.fileCount ?? 0) > 0;
    const list: Item[] = [
      ...children.map((page) => ({ kind: "page" as const, page, folder: isFolder(page) })),
      ...files.map((file) => ({ kind: "file" as const, file })),
    ];
    const q = fold(filter.trim());
    const shown = q ? list.filter((i) => fold(itemName(i)).includes(q)) : list;
    const rank = (i: Item) => (i.kind === "page" ? (i.folder ? 0 : 1) : 2);
    const date = (i: Item) => (i.kind === "page" ? i.page.updatedAt : i.file.createdAt);
    const type = (i: Item) => (i.kind === "page" ? (i.folder ? "0" : "1") : `2${i.file.ext}`);
    return shown.sort((a, b) => {
      if (sort === "date") return date(b) - date(a);
      if (sort === "type") return type(a).localeCompare(type(b)) || itemName(a).localeCompare(itemName(b), "fr");
      return rank(a) - rank(b) || itemName(a).localeCompare(itemName(b), "fr", { numeric: true });
    });
  }, [pages, files, folder.id, sort, filter]);

  // Avant l'affichage : un clic fait dès l'ouverture du dossier garde sa sélection.
  useLayoutEffect(() => {
    setSelected(new Set());
    setAnchor(null);
    setFilter("");
    setRenaming(null);
  }, [folder.id]);

  const selectedItems = items.filter((i) => selected.has(itemId(i)));

  const open = (item: Item) => (item.kind === "page" ? onOpenPage(item.page.id) : onOpenFile(item.file));

  const select = (item: Item, e: { metaKey: boolean; shiftKey: boolean }) => {
    const id = itemId(item);
    cursor.current = id;
    if (e.shiftKey && anchor && items.some((i) => itemId(i) === anchor)) {
      const a = items.findIndex((i) => itemId(i) === anchor);
      const b = items.findIndex((i) => itemId(i) === id);
      setSelected(new Set(items.slice(Math.min(a, b), Math.max(a, b) + 1).map(itemId)));
      return;
    }
    if (e.metaKey) {
      setSelected((set) => {
        const next = new Set(set);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    } else {
      setSelected(new Set([id]));
    }
    setAnchor(id);
  };

  const columns = () => {
    if (layout === "list") return 1;
    const width = gridRef.current?.clientWidth ?? 600;
    return Math.max(1, Math.floor((width + 8) / 128));
  };

  const contextFor = (item: Item): MenuItem[] => {
    const targets = selected.has(itemId(item)) ? selectedItems : [item];
    const many = targets.length > 1;
    const list: MenuItem[] = [{ label: "Ouvrir", icon: <FolderOpen size={15} />, hint: "↵", run: () => open(item) }];
    if (item.kind === "file") {
      list.push(
        { label: "Aperçu", icon: <Eye size={15} />, hint: "Espace", run: () => onQuickLook(targets.filter((t) => t.kind === "file").map((t) => (t as any).file)) },
        { label: "Ouvrir avec l'app par défaut", icon: <ExternalLink size={15} />, run: () => onOpenExternal(item.file) },
        { label: "Afficher dans le Finder", icon: <Search size={15} />, run: () => onReveal(item.file) },
      );
      if (onConvert && !many && ["pdf", "docx", "doc", "rtf", "rtfd", "odt", "html", "htm", "md", "txt"].includes(item.file.ext.toLowerCase())) {
        list.push("separator", { label: "Convertir en page Amphi", icon: <FilePlus2 size={15} />, run: () => onConvert(item.file) });
      }
      if (hasText(item.file.ext) && !many) {
        list.push(
          "separator",
          { section: "Produire avec l'IA" },
          { label: "Notes de cours structurées", icon: <Sparkles size={15} />, run: () => onFileTask(item.file, "notes") },
          { label: "Fiche de révision", icon: <Sparkles size={15} />, run: () => onFileTask(item.file, "sheet") },
          { label: "Quiz", icon: <Sparkles size={15} />, run: () => onFileTask(item.file, "quiz") },
          { label: "Flashcards", icon: <Sparkles size={15} />, run: () => onFileTask(item.file, "cards") },
        );
      }
    }
    list.push(
      "separator",
      { label: "Renommer", icon: <Pencil size={15} />, hint: "F2", disabled: many, run: () => setRenaming(itemId(item)) },
      { label: many ? `Supprimer ${targets.length} éléments` : "Supprimer", icon: <Trash2 size={15} />, hint: "⌘⌫", danger: true, run: () => onDelete(targets) },
    );
    return list;
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (renaming || menu) return;
    const at = items.findIndex((i) => itemId(i) === cursor.current && selected.has(itemId(i)));
    const index = at >= 0 ? at : items.findIndex((i) => selected.has(itemId(i)));
    const move = (delta: number) => {
      e.preventDefault();
      const next = items[Math.max(0, Math.min(items.length - 1, index < 0 ? 0 : index + delta))];
      if (next) select(next, { metaKey: false, shiftKey: e.shiftKey });
      gridRef.current?.querySelector(`[data-item="${next && itemId(next)}"]`)?.scrollIntoView({ block: "nearest" });
    };
    if (e.key === "ArrowRight") move(layout === "grid" ? 1 : 0);
    else if (e.key === "ArrowLeft") move(layout === "grid" ? -1 : 0);
    else if (e.key === "ArrowDown") move(columns());
    else if (e.key === "ArrowUp") move(-columns());
    else if (e.key === "Enter" && selectedItems.length === 1) {
      e.preventDefault();
      open(selectedItems[0]);
    } else if (e.key === "F2" && selectedItems.length === 1) {
      e.preventDefault();
      setRenaming(itemId(selectedItems[0]));
    } else if (e.key === " " && selectedItems.some((i) => i.kind === "file")) {
      e.preventDefault();
      onQuickLook(selectedItems.filter((i) => i.kind === "file").map((i) => (i as any).file));
    } else if ((e.key === "Backspace" && e.metaKey) || e.key === "Delete") {
      if (selectedItems.length) {
        e.preventDefault();
        onDelete(selectedItems);
      }
    } else if (e.key === "a" && e.metaKey) {
      e.preventDefault();
      setSelected(new Set(items.map(itemId)));
    } else if (e.key === "Escape") {
      setSelected(new Set());
    }
  };

  // ↵ et Échap ferment le champ, qui perd alors le focus : ce départ-là ne doit pas renommer une seconde fois
  // (ni renommer du tout après Échap).
  const settled = useRef(false);
  const rename = (item: Item, value: string) => {
    if (settled.current) return;
    settled.current = true;
    setRenaming(null);
    const name = value.trim();
    if (name && name !== itemName(item)) onRename(item, name);
  };

  const renameInput = (item: Item) => (
    <input
      className="rename-input"
      autoFocus
      defaultValue={itemName(item)}
      onFocus={(e) => {
        settled.current = false;
        const dot = item.kind === "file" ? e.target.value.lastIndexOf(".") : -1;
        e.target.setSelectionRange(0, dot > 0 ? dot : e.target.value.length);
      }}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (composing(e)) return;
        if (e.key === "Enter") rename(item, (e.target as HTMLInputElement).value);
        else if (e.key === "Escape") rename(item, "");
        else return;
        gridRef.current?.focus();
      }}
      onBlur={(e) => rename(item, e.target.value)}
    />
  );

  const dragProps = (item: Item) => ({
    draggable: renaming !== itemId(item),
    onDragStart: (e: React.DragEvent) => {
      const ids = selected.has(itemId(item)) ? selectedItems.map(itemId) : [itemId(item)];
      e.dataTransfer.setData("text/amphi-items", JSON.stringify(ids));
      if (item.kind === "page") e.dataTransfer.setData("text/amphi-page", item.page.id);
      e.dataTransfer.effectAllowed = "move";
    },
    onDragOver: (e: React.DragEvent) => {
      if (item.kind !== "page") return;
      e.preventDefault();
      e.stopPropagation();
      setDropTarget(item.page.id);
    },
    onDragLeave: () => setDropTarget(null),
    onDrop: (e: React.DragEvent) => {
      if (item.kind !== "page") return;
      e.preventDefault();
      e.stopPropagation();
      setDropTarget(null);
      setDropping(false);
      const raw = e.dataTransfer.getData("text/amphi-items");
      if (raw) {
        const ids: string[] = JSON.parse(raw);
        const moving = items.filter((i) => ids.includes(itemId(i)) && itemId(i) !== item.page.id);
        if (moving.length) onMove(moving, item.page.id);
      }
    },
  });

  const commonProps = (item: Item) => ({
    "data-item": itemId(item),
    onClick: (e: React.MouseEvent) => {
      e.stopPropagation();
      select(item, e);
    },
    onDoubleClick: () => open(item),
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (!selected.has(itemId(item))) select(item, { metaKey: false, shiftKey: false });
      setMenu({ x: e.clientX, y: e.clientY, items: contextFor(item) });
    },
    ...dragProps(item),
  });

  const icon = (item: Item, size: number) =>
    item.kind === "page" ? <PageGlyph page={item.page} folder={item.folder} size={size} /> : <FileThumb file={item.file} size={size} />;

  return (
    <div
      className={`explorer${dropping ? " dropping" : ""}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setDropping(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false);
      }}
      onDrop={(e) => {
        setDropping(false);
        if (e.dataTransfer.files.length) {
          e.preventDefault();
          onDropFiles([...e.dataTransfer.files]);
        }
      }}
    >
      <div className="explorer-toolbar">
        <button className="tool-button" onClick={() => onCreate("folder")} title="Nouveau dossier (⌥⌘N)">
          <FolderPlus size={15} /> Dossier
        </button>
        <button className="tool-button" onClick={() => onCreate("page")} title="Nouvelle page (⌘⇧N)">
          <FilePlus2 size={15} /> Page
        </button>
        <button className="tool-button" onClick={onImport} title="Importer des fichiers (⌘⇧I)">
          <Upload size={15} /> Importer
        </button>
        <div className="toolbar-spacer" />
        <div className="explorer-filter">
          <Search size={14} />
          <input value={filter} placeholder="Filtrer" onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setFilter("")} />
        </div>
        <label className="tool-select" title="Trier">
          <ArrowDownAZ size={15} />
          <select
            value={sort}
            onChange={(e) => {
              setSort(e.target.value as Sort);
              writePref("amphi-explorer-sort", e.target.value);
            }}
          >
            <option value="name">Nom</option>
            <option value="date">Date</option>
            <option value="type">Type</option>
          </select>
        </label>
        <div className="segmented icons">
          {(["grid", "list"] as Layout[]).map((l) => (
            <button
              key={l}
              className={layout === l ? "on" : ""}
              onClick={() => {
                setLayout(l);
                writePref("amphi-explorer-layout", l);
              }}
              title={l === "grid" ? "Icônes" : "Liste"}
            >
              {l === "grid" ? <LayoutGrid size={15} /> : <List size={15} />}
            </button>
          ))}
        </div>
      </div>

      <div
        className={`explorer-items ${layout}`}
        ref={gridRef}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onClick={() => setSelected(new Set())}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu({
            x: e.clientX,
            y: e.clientY,
            items: [
              { label: "Nouveau dossier", icon: <FolderPlus size={15} />, run: () => onCreate("folder") },
              { label: "Nouvelle page", icon: <FilePlus2 size={15} />, run: () => onCreate("page") },
              { label: "Importer des fichiers…", icon: <Upload size={15} />, run: onImport },
            ],
          });
        }}
      >
        {layout === "list" && items.length > 0 && (
          <div className="list-head">
            <span>Nom</span>
            <span>Type</span>
            <span>Modifié</span>
            <span>Taille</span>
          </div>
        )}
        {items.map((item) => {
          const id = itemId(item);
          const cls = `${selected.has(id) ? " selected" : ""}${dropTarget === id ? " drop" : ""}`;
          if (layout === "list")
            return (
              <div key={id} className={`list-row${cls}`} {...commonProps(item)}>
                <span className="list-name">
                  <span className="list-icon">{item.kind === "page" ? icon(item, 18) : <FileGlyph ext={item.file.ext} size={18} />}</span>
                  {renaming === id ? renameInput(item) : <span className="ellipsis">{itemName(item)}</span>}
                </span>
                <span className="muted">{item.kind === "page" ? (item.folder ? "Dossier" : "Page") : fileKind(item.file.ext).label}</span>
                <span className="muted">{formatDate(item.kind === "page" ? item.page.updatedAt : item.file.createdAt)}</span>
                <span className="muted">{item.kind === "file" ? formatSize(item.file.size) : ""}</span>
              </div>
            );
          return (
            <div key={id} className={`tile${cls}${item.kind === "file" ? " is-file" : ""}`} {...commonProps(item)}>
              <div className="tile-icon">{icon(item, item.kind === "page" ? 46 : 40)}</div>
              {renaming === id ? renameInput(item) : <div className="tile-name">{itemName(item)}</div>}
              {item.kind === "file" && <div className="tile-meta">{fileKind(item.file.ext).label}</div>}
            </div>
          );
        })}
        {!items.length && (
          <div className="explorer-empty">
            <FolderOpen size={36} strokeWidth={1.25} />
            <p>{filter ? "Rien ne correspond au filtre." : "Ce dossier est vide."}</p>
            {!filter && <p className="muted">Glisse ici des PDF, des documents ou des images, ou crée une page.</p>}
          </div>
        )}
      </div>
      {dropping && (
        <div className="drop-overlay">
          <Upload size={22} /> Dépose pour ranger dans « {folder.title || "Sans titre"} »
        </div>
      )}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  );
}
