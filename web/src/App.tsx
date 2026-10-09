import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BlockNoteEditor } from "@blocknote/core";
import { call, isNative, onNative, type Page, type PageMeta } from "./bridge";
import { PageEditor, type EditorHandle } from "./PageEditor";
import { Palette, type PaletteAction } from "./Palette";
import { Sidebar } from "./Sidebar";
import { seedCourses, welcomeBlocks } from "./welcome";
import {
  cancelJob,
  cleanMarkdown,
  currentEngine,
  ENGINE_LABEL,
  PAGE_TASKS,
  pagePrompt,
  parseJsonReply,
  removeJob,
  setAgentStatus,
  setEngine,
  startJob,
  useJobs,
  type AgentStatus,
  type PageTask,
} from "./ai";
import { EngineSwitch } from "./AIMenu";
import { QuizPlayer, type QuizData, type StoredQuiz } from "./Quiz";
import { Review } from "./Review";
import { Tasks } from "./Tasks";

type UiState = { currentId: string | null; expanded: string[]; sidebar: boolean };
type View = "page" | "tasks" | "review";
type Toast = { message: string; action?: { label: string; run(): void } };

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

/** Éditeur invisible, seulement pour convertir du Markdown en blocs. */
let parser: BlockNoteEditor | null = null;
function markdownToBlocks(markdown: string) {
  parser ??= BlockNoteEditor.create();
  return parser.tryParseMarkdownToBlocks(markdown);
}

function PageAIMenu({ onRun, onSlides, onClose }: { onRun(task: PageTask): void; onSlides(): void; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: MouseEvent) => !(e.target as Element).closest?.(".topbar-menu") && onClose();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);
  const item = (label: string, sub: string, run: () => void) => (
    <button
      className="dropdown-item"
      onClick={() => {
        onClose();
        run();
      }}
    >
      <span>{label}</span>
      <small>{sub}</small>
    </button>
  );
  return (
    <div className="dropdown page-ai-menu" ref={ref}>
      <div className="dropdown-title">Produire à partir de cette page</div>
      {item("📝 Fiche de révision", "Nouvelle sous-page structurée", () => onRun("sheet"))}
      {item("🎯 Quiz", "QCM de 8 questions corrigées", () => onRun("quiz"))}
      {item("🃏 Flashcards", "Ajoutées à ta révision espacée", () => onRun("cards"))}
      {item("◉ Diapos → notes", "Chaque photo de diapo devient du texte", onSlides)}
      <div className="dropdown-foot">
        <EngineSwitch compact />
      </div>
    </div>
  );
}

export function App() {
  const dark = useDarkMode();
  const [pages, setPages] = useState<PageMeta[]>([]);
  const [current, setCurrent] = useState<Page | null>(null);
  const [view, setView] = useState<View>("page");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [sidebar, setSidebar] = useState(true);
  const [focusMode, setFocusMode] = useState(false);
  const [palette, setPalette] = useState(false);
  const [pageMenu, setPageMenu] = useState(false);
  const [saving, setSaving] = useState<"saving" | "saved">("saved");
  const [toast, setToast] = useState<Toast | null>(null);
  const [ready, setReady] = useState(false);
  const [quizzes, setQuizzes] = useState<StoredQuiz[]>([]);
  const [playing, setPlaying] = useState<StoredQuiz | null>(null);
  const [dueCount, setDueCount] = useState(0);
  const jobs = useJobs();
  const [now, setNow] = useState(Date.now());
  const editorRef = useRef<EditorHandle>(null);
  const history = useRef<{ back: string[]; forward: string[] }>({ back: [], forward: [] });
  const currentRef = useRef<Page | null>(null);
  currentRef.current = current;
  const pagesRef = useRef<PageMeta[]>([]);
  pagesRef.current = pages;

  const flash = useCallback((message: string, action?: Toast["action"]) => {
    const next = { message, action };
    setToast(next);
    window.setTimeout(() => setToast((t) => (t === next ? null : t)), action ? 7000 : 2800);
  }, []);

  const refresh = useCallback(async () => {
    const list = await call<PageMeta[]>("listPages");
    pagesRef.current = list;
    setPages(list);
    return list;
  }, []);

  const refreshCards = useCallback(async () => {
    const stats = await call<{ due: number }>("cardStats");
    setDueCount(stats?.due ?? 0);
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
    setView("page");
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

  // --- Production avec l'IA à l'échelle de la page --------------------------

  const loadQuizzes = useCallback(async (pageId: string) => {
    setQuizzes(await call<StoredQuiz[]>("listQuizzes", { pageId }));
  }, []);

  useEffect(() => {
    if (current?.id) void loadQuizzes(current.id);
  }, [current?.id, loadQuizzes]);

  const runPageTask = useCallback(
    async (task: PageTask) => {
      const page = currentRef.current;
      const editor = editorRef.current;
      if (!page || !editor) return;
      await editor.flush();
      const markdown = editor.markdown();
      const images = editor.imageUrls();
      if (!markdown.replace(/!\[[^\]]*\]\([^)]*\)/g, "").trim() && !images.length) return flash("La page est vide.");
      const title = pagesRef.current.find((p) => p.id === page.id)?.title || page.title;
      const { system, prompt } = pagePrompt(task, title, markdown);
      const { id, done } = startJob({
        pageId: page.id,
        kind: "page",
        blockIds: [],
        mode: "insert",
        action: { id: "custom", label: PAGE_TASKS[task].label, icon: "✦", instruction: "" },
        custom: "",
        label: PAGE_TASKS[task].label,
        engine: currentEngine(),
        request: { system, prompt, images, attachImages: false },
      });
      try {
        const text = await done;
        removeJob(id);
        if (task === "sheet") {
          const blocks = markdownToBlocks(cleanMarkdown(text));
          const sheet = await call<Page>("createPage", {
            parentId: page.id,
            title: `Fiche — ${title || "Sans titre"}`,
            icon: "📝",
            content: JSON.stringify(blocks),
          });
          setExpanded((set) => new Set(set).add(page.id));
          await refresh();
          flash("Fiche de révision prête", { label: "Ouvrir", run: () => void open(sheet.id) });
        } else if (task === "quiz") {
          const data = parseJsonReply<QuizData>(text);
          if (!data.questions?.length) throw new Error("Le quiz est vide.");
          const quizId = await call<string>("saveQuiz", { pageId: page.id, title: data.title || `Quiz — ${title}`, data: JSON.stringify(data) });
          await loadQuizzes(page.id);
          const stored: StoredQuiz = { id: quizId, pageId: page.id, title: data.title, data: JSON.stringify(data), best: null, createdAt: Date.now() / 1000 };
          flash(`Quiz prêt : ${data.questions.length} questions`, { label: "Lancer", run: () => setPlaying(stored) });
        } else {
          const data = parseJsonReply<{ cards: { front: string; back: string }[] }>(text);
          const count = await call<number>("addCards", { pageId: page.id, cards: data.cards ?? [] });
          await refreshCards();
          flash(`${count} flashcards ajoutées`, { label: "Réviser", run: () => setView("review") });
        }
      } catch (error) {
        removeJob(id);
        const message = error instanceof Error ? error.message : String(error);
        if (message !== "Annulé.") flash(`${PAGE_TASKS[task].label} : ${message}`);
      }
    },
    [flash, open, refresh, refreshCards, loadQuizzes],
  );

  const slidesToNotes = useCallback(() => {
    const count = editorRef.current?.slidesToNotes() ?? 0;
    flash(count ? `${count} diapo${count > 1 ? "s" : ""} confiée${count > 1 ? "s" : ""} à ${ENGINE_LABEL[currentEngine()]}` : "Aucune photo dans cette page.");
  }, [flash]);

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
      const status = await call<AgentStatus>("agentStatus");
      if (status?.claude) setAgentStatus(status);
      await refreshCards();
      setReady(true);
    })();
  }, [refresh, open, refreshCards]);

  useEffect(() => {
    if (!ready) return;
    const state: UiState = { currentId: current?.id ?? null, expanded: [...expanded], sidebar };
    call("setState", { state: JSON.stringify(state) });
  }, [ready, current?.id, expanded, sidebar]);

  useEffect(() => {
    if (view === "page") void refreshCards();
  }, [view, refreshCards]);

  const pageJobs = jobs.filter((j) => j.kind === "page");
  const running = jobs.filter((j) => j.status === "running").length;
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [running]);

  const openLatestQuiz = useCallback(() => {
    if (quizzes[0]) setPlaying(quizzes[0]);
    else flash("Pas encore de quiz pour cette page : menu IA › Quiz sur la page.");
  }, [quizzes, flash]);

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
      aiBlock: () => editorRef.current?.openAI(),
      aiCustom: () => editorRef.current?.openAI(true),
      aiSheet: () => void runPageTask("sheet"),
      aiQuiz: () => void runPageTask("quiz"),
      aiCards: () => void runPageTask("cards"),
      aiSlides: slidesToNotes,
      engineClaude: () => setEngine("claude"),
      engineCodex: () => setEngine("codex"),
      review: () => setView((v) => (v === "review" ? "page" : "review")),
      tasks: () => setView((v) => (v === "tasks" ? "page" : "tasks")),
      openQuiz: openLatestQuiz,
    }),
    [create, remove, goBack, goForward, runPageTask, slidesToNotes, openLatestQuiz],
  );

  // Événements envoyés par l'app Mac (menus, photo reçue, état des agents).
  useEffect(
    () =>
      onNative(async (event: any) => {
        if (event.type === "command") commands[event.name]?.();
        if (event.type === "agentStatus") setAgentStatus(event.status);
        if (event.type === "photoIncoming") flash("Photo reçue, préparation…");
        if (event.type === "insertImage") {
          if (!currentRef.current) await create(null);
          if (view !== "page") setView("page");
          editorRef.current?.insertImage(event.url);
          flash(event.straightened ? "Diapo insérée et redressée" : "Photo insérée");
        }
      }),
    [commands, create, flash, view],
  );

  // Dans un navigateur il n'y a pas de menus natifs : on reproduit les raccourcis.
  useEffect(() => {
    if (isNative) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey) return;
      const key = e.key.toLowerCase();
      const map: Record<string, string> = e.shiftKey
        ? { n: "newSubpage", f: "focusMode", j: "aiCustom", r: "review", t: "tasks" }
        : { n: "newPage", k: "palette", p: "palette", "[": "back", "]": "forward", j: "aiBlock" };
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
    { id: "ai", label: "Demander à l'IA sur le bloc", hint: "⌘J", run: commands.aiBlock },
    { id: "sheet", label: "Créer la fiche de révision de la page", run: commands.aiSheet },
    { id: "quiz", label: "Créer un quiz sur la page", run: commands.aiQuiz },
    { id: "cards", label: "Créer des flashcards de la page", run: commands.aiCards },
    { id: "slides", label: "Transformer les diapos de la page en notes", run: commands.aiSlides },
    { id: "play", label: "Lancer le quiz de la page", run: commands.openQuiz },
    { id: "review", label: "Réviser les flashcards", hint: "⌘⇧R", run: () => setView("review") },
    { id: "tasks", label: "Tâches", hint: "⌘⇧T", run: () => setView("tasks") },
    { id: "new", label: "Nouvelle page", hint: "⌘N", run: commands.newPage },
    { id: "sub", label: "Nouvelle sous-page", hint: "⌘⇧N", run: commands.newSubpage },
    { id: "engine", label: `Utiliser ${currentEngine() === "claude" ? "Codex" : "Claude"}`, run: () => setEngine(currentEngine() === "claude" ? "codex" : "claude") },
    { id: "focus", label: focusMode ? "Quitter le mode amphi" : "Mode amphi", hint: "⌘⇧F", run: commands.focusMode },
    { id: "sidebar", label: "Afficher/masquer la barre latérale", hint: "⌃⌘S", run: commands.toggleSidebar },
    { id: "delete", label: "Supprimer cette page", run: commands.deletePage },
  ];

  const showSidebar = sidebar && !focusMode;
  const currentPageJobs = pageJobs.filter((j) => j.pageId === current?.id);

  return (
    <div className={`app${showSidebar ? "" : " no-sidebar"}${focusMode ? " focus" : ""}`}>
      {showSidebar && (
        <Sidebar
          pages={pages}
          currentId={view === "page" ? current?.id ?? null : null}
          view={view}
          expanded={expanded}
          dueCount={dueCount}
          running={running}
          busyPages={new Set(jobs.filter((j) => j.status === "running" && j.pageId).map((j) => j.pageId!))}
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
          onTasks={() => setView("tasks")}
          onReview={() => setView("review")}
        />
      )}
      <main className="main">
        <header className="topbar">
          <div className="breadcrumbs">
            {view === "page" ? (
              breadcrumbs.map((page, i) => (
                <span key={page.id} className="crumb">
                  {i > 0 && <span className="crumb-sep">/</span>}
                  <button onClick={() => void open(page.id)}>
                    {page.icon && <span>{page.icon}</span>} {page.title || "Sans titre"}
                  </button>
                </span>
              ))
            ) : (
              <span className="crumb">
                <button onClick={() => setView("page")}>← Retour aux notes</button>
              </span>
            )}
          </div>
          <div className="topbar-right">
            {currentPageJobs.map((job) => (
              <span key={job.id} className={`job-chip engine-${job.engine}`}>
                <span className="mini-ring" aria-hidden />
                {ENGINE_LABEL[job.engine]} · {job.label} · {Math.round((now - job.startedAt) / 1000)} s
                <button onClick={() => cancelJob(job.id)} aria-label="Annuler">
                  ✕
                </button>
              </span>
            ))}
            {view === "page" && (
              <>
                <span className="save-state">{saving === "saving" ? "Enregistrement…" : "Enregistré"}</span>
                {quizzes.length > 0 && (
                  <button className="topbar-button" onClick={openLatestQuiz} title="Lancer le dernier quiz de la page">
                    🎯 Quiz{quizzes[0].best != null ? ` · ${Math.round(quizzes[0].best * 100)} %` : ""}
                  </button>
                )}
                <div className="topbar-menu">
                  <button className="topbar-button ai" onClick={() => setPageMenu((m) => !m)} aria-expanded={pageMenu}>
                    ✦ Produire
                  </button>
                  {pageMenu && <PageAIMenu onRun={(t) => void runPageTask(t)} onSlides={slidesToNotes} onClose={() => setPageMenu(false)} />}
                </div>
                <button className="topbar-button" onClick={() => void requestPhoto()} title="Photo de la diapo depuis l'iPhone (⌘⇧P)">
                  ◉ Diapo
                </button>
              </>
            )}
          </div>
        </header>
        <div className="scroll">
          {view === "tasks" && <Tasks onOpenPage={(id) => void open(id)} />}
          {view === "review" && <Review onDone={() => setView("page")} onOpenPage={(id) => void open(id)} />}
          {view === "page" &&
            (current ? (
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
            ))}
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
      {playing && <QuizPlayer quiz={playing} onClose={() => {
        setPlaying(null);
        if (current?.id) void loadQuizzes(current.id);
      }} />}
      {toast && (
        <div className="toast">
          {toast.message}
          {toast.action && (
            <button
              onClick={() => {
                toast.action!.run();
                setToast(null);
              }}
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
