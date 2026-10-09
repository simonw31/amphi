import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { call, isNative, onNative, type Page, type PageMeta } from "./bridge";
import { PageEditor, type EditorHandle } from "./PageEditor";
import { Palette, type PaletteAction } from "./Palette";
import { Sidebar } from "./Sidebar";
import { seedCourses, welcomeBlocks } from "./welcome";

type UiState = { currentId: string | null; expanded: string[]; sidebar: boolean };

function useDarkMode() {
  const query = "(prefers-color-scheme: dark)";
  const [dark, setDark] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const onChange = () => setDark(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);
  return dark;
}

/** Position du curseur de texte, pour ouvrir le menu iPhone juste en dessous. */
(window as any).amphiCaretRect = () => {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  let rect = range.getBoundingClientRect();
  if (!rect.height) {
    const node = range.startContainer;
    const el = node instanceof Element ? node : node.parentElement;
    if (el) rect = el.getBoundingClientRect();
  }
  return { x: rect.left, bottom: rect.bottom };
};

export function App() {
  const dark = useDarkMode();
  const [pages, setPages] = useState<PageMeta[]>([]);
  const [current, setCurrent] = useState<Page | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [sidebar, setSidebar] = useState(true);
  const [focusMode, setFocusMode] = useState(false);
  const [palette, setPalette] = useState(false);
  const [saving, setSaving] = useState<"saving" | "saved">("saved");
  const [toast, setToast] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const editorRef = useRef<EditorHandle>(null);
  const history = useRef<{ back: string[]; forward: string[] }>({ back: [], forward: [] });
  const currentRef = useRef<Page | null>(null);
  currentRef.current = current;
  const pagesRef = useRef<PageMeta[]>([]);
  pagesRef.current = pages;

  const flash = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast((t) => (t === message ? null : t)), 2600);
  }, []);

  const refresh = useCallback(async () => {
    const list = await call<PageMeta[]>("listPages");
    pagesRef.current = list;
    setPages(list);
    return list;
  }, []);

  const open = useCallback(async (id: string, fromHistory = false) => {
    await editorRef.current?.flush();
    const page = await call<Page | null>("getPage", { id });
    if (!page) return;
    const previous = currentRef.current?.id;
    if (!fromHistory && previous && previous !== id) {
      history.current.back.push(previous);
      history.current.forward = [];
    }
    setCurrent(page);
    call("setCurrentPage", { id });
    // Déplie les dossiers parents pour montrer la page dans la barre latérale.
    const list = pagesRef.current;
    const parents: string[] = [];
    let parent = list.find((p) => p.id === id)?.parentId;
    while (parent) {
      parents.push(parent);
      parent = list.find((p) => p.id === parent)?.parentId;
    }
    if (parents.length) setExpanded((set) => new Set([...set, ...parents]));
  }, []);

  const create = useCallback(
    async (parentId: string | null) => {
      const page = await call<Page>("createPage", { parentId, title: "" });
      if (parentId) setExpanded((set) => new Set(set).add(parentId));
      await refresh();
      await open(page.id);
    },
    [open, refresh],
  );

  const remove = useCallback(
    async (id: string) => {
      const page = pages.find((p) => p.id === id);
      const count = pages.filter((p) => p.parentId === id).length;
      const ok = await call<boolean>("confirm", {
        title: `Supprimer « ${page?.title || "Sans titre"} » ?`,
        message: count ? "Ses sous-pages seront supprimées aussi." : "",
        action: "Supprimer",
      });
      if (!ok) return;
      await call("deletePage", { id });
      const list = await refresh();
      if (currentRef.current && !list.some((p) => p.id === currentRef.current!.id)) {
        const fallback = list.find((p) => p.id === page?.parentId) ?? list[0];
        if (fallback) await open(fallback.id, true);
        else setCurrent(null);
      }
    },
    [pages, refresh, open],
  );

  const move = useCallback(
    async (id: string, parentId: string | null) => {
      const siblings = pages.filter((p) => p.parentId === parentId && p.id !== id);
      const sort = Math.max(0, ...siblings.map((p) => p.sort)) + 1;
      await call("movePage", { id, parentId, sort });
      if (parentId) setExpanded((set) => new Set(set).add(parentId));
      await refresh();
    },
    [pages, refresh],
  );

  const goBack = useCallback(() => {
    const id = history.current.back.pop();
    if (!id) return;
    if (currentRef.current) history.current.forward.push(currentRef.current.id);
    void open(id, true);
  }, [open]);

  const goForward = useCallback(() => {
    const id = history.current.forward.pop();
    if (!id) return;
    if (currentRef.current) history.current.back.push(currentRef.current.id);
    void open(id, true);
  }, [open]);

  const requestPhoto = useCallback(() => call("requestPhoto"), []);

  // Premier chargement : état de l'interface, et pages d'exemple au tout premier lancement.
  const booted = useRef(false);
  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    (async () => {
      let list = await refresh();
      if (list.length === 0) {
        await call("createPage", { title: "Bienvenue dans Amphi", icon: "👋", content: JSON.stringify(welcomeBlocks) });
        const folder = await call<Page>("createPage", { title: "Cours", icon: "🎓" });
        for (const course of seedCourses) await call("createPage", { parentId: folder.id, ...course });
        list = await refresh();
      }
      let state: UiState | null = null;
      try {
        state = JSON.parse((await call<string | null>("getState")) ?? "null");
      } catch {
        state = null;
      }
      if (state) {
        setExpanded(new Set(state.expanded));
        setSidebar(state.sidebar);
      }
      const start = list.find((p) => p.id === state?.currentId) ?? list[0];
      if (start) await open(start.id, true);
      setReady(true);
    })();
  }, [refresh, open]);

  useEffect(() => {
    if (!ready) return;
    const state: UiState = { currentId: current?.id ?? null, expanded: [...expanded], sidebar };
    call("setState", { state: JSON.stringify(state) });
  }, [ready, current?.id, expanded, sidebar]);

  const commands = useMemo<Record<string, () => void>>(
    () => ({
      newPage: () => create(null),
      newSubpage: () => create(currentRef.current?.id ?? null),
      palette: () => setPalette((open) => !open),
      deletePage: () => currentRef.current && remove(currentRef.current.id),
      toggleSidebar: () => setSidebar((s) => !s),
      focusMode: () => setFocusMode((f) => !f),
      back: goBack,
      forward: goForward,
    }),
    [create, remove, goBack, goForward],
  );

  // Événements envoyés par l'app Mac (menus, photo reçue).
  useEffect(
    () =>
      onNative(async (event) => {
        if (event.type === "command") commands[event.name]?.();
        if (event.type === "photoIncoming") flash("Photo reçue, préparation…");
        if (event.type === "insertImage") {
          if (!currentRef.current) await create(null);
          editorRef.current?.insertImage(event.url);
          flash(event.straightened ? "Diapo insérée et redressée" : "Photo insérée");
        }
      }),
    [commands, create, flash],
  );

  // Dans un navigateur il n'y a pas de menus natifs : on reproduit les raccourcis.
  useEffect(() => {
    if (isNative) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey) return;
      const key = e.key.toLowerCase();
      const map: Record<string, string> = e.shiftKey
        ? { n: "newSubpage", f: "focusMode" }
        : { n: "newPage", k: "palette", p: "palette", "[": "back", "]": "forward" };
      if (e.shiftKey && key === "p") {
        e.preventDefault();
        void requestPhoto();
      } else if (e.ctrlKey && key === "s") {
        e.preventDefault();
        commands.toggleSidebar();
      } else if (map[key]) {
        e.preventDefault();
        commands[map[key]]();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [commands, requestPhoto]);

  const onMetaChange = useCallback((id: string, title: string, icon: string) => {
    setPages((list) => list.map((p) => (p.id === id ? { ...p, title, icon, updatedAt: Date.now() / 1000 } : p)));
  }, []);

  const pathOf = useCallback(
    (id: string) => {
      const names: string[] = [];
      let parent = pages.find((p) => p.id === id)?.parentId;
      while (parent) {
        const page = pages.find((p) => p.id === parent);
        if (!page) break;
        names.unshift(page.title || "Sans titre");
        parent = page.parentId;
      }
      return names.join(" / ");
    },
    [pages],
  );

  const breadcrumbs = useMemo(() => {
    const trail: PageMeta[] = [];
    let page = pages.find((p) => p.id === current?.id);
    while (page) {
      trail.unshift(page);
      page = pages.find((p) => p.id === page!.parentId);
    }
    return trail;
  }, [pages, current?.id]);

  const actions: PaletteAction[] = [
    { id: "photo", label: "Photo de la diapo (iPhone)", hint: "⌘⇧P", run: () => void requestPhoto() },
    { id: "new", label: "Nouvelle page", hint: "⌘N", run: commands.newPage },
    { id: "sub", label: "Nouvelle sous-page", hint: "⌘⇧N", run: commands.newSubpage },
    { id: "focus", label: focusMode ? "Quitter le mode amphi" : "Mode amphi", hint: "⌘⇧F", run: commands.focusMode },
    { id: "sidebar", label: "Afficher/masquer la barre latérale", hint: "⌃⌘S", run: commands.toggleSidebar },
    { id: "delete", label: "Supprimer cette page", run: commands.deletePage },
  ];

  const showSidebar = sidebar && !focusMode;

  return (
    <div className={`app${showSidebar ? "" : " no-sidebar"}${focusMode ? " focus" : ""}`}>
      {showSidebar && (
        <Sidebar
          pages={pages}
          currentId={current?.id ?? null}
          expanded={expanded}
          onToggle={(id) =>
            setExpanded((set) => {
              const next = new Set(set);
              if (next.has(id)) next.delete(id);
              else next.add(id);
              return next;
            })
          }
          onOpen={(id) => void open(id)}
          onCreate={(parentId) => void create(parentId)}
          onDelete={(id) => void remove(id)}
          onMove={(id, parentId) => void move(id, parentId)}
          onSearch={() => setPalette(true)}
          onPhoto={() => void requestPhoto()}
        />
      )}
      <main className="main">
        <header className="topbar">
          <div className="breadcrumbs">
            {breadcrumbs.map((page, i) => (
              <span key={page.id} className="crumb">
                {i > 0 && <span className="crumb-sep">/</span>}
                <button onClick={() => void open(page.id)}>
                  {page.icon && <span>{page.icon}</span>} {page.title || "Sans titre"}
                </button>
              </span>
            ))}
          </div>
          <div className="topbar-right">
            <span className="save-state">{saving === "saving" ? "Enregistrement…" : "Enregistré"}</span>
            <button className="photo-button" onClick={() => void requestPhoto()} title="Photo de la diapo depuis l'iPhone (⌘⇧P)">
              ◉ Diapo
            </button>
          </div>
        </header>
        <div className="scroll">
          {current ? (
            <PageEditor
              key={current.id}
              ref={editorRef}
              page={current}
              dark={dark}
              onMetaChange={onMetaChange}
              onSaving={setSaving}
            />
          ) : (
            ready && (
              <div className="empty">
                <p>Aucune page.</p>
                <button onClick={() => void create(null)}>Créer une page</button>
              </div>
            )
          )}
        </div>
      </main>
      {palette && (
        <Palette
          pages={pages}
          actions={actions}
          pathOf={pathOf}
          onOpen={(id) => void open(id)}
          onClose={() => setPalette(false)}
        />
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
