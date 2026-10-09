import { lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Guard, Safe } from "./Guard";
import { setLinkPages } from "./pageLinks";
import { RecorderBar, TranscriptPanel } from "./Recorder";
import { clock, lectureTitle, playRecording, startRecording, stopRecording, useRecorder, type RecordingMeta } from "./recordingStore";
import { BlockNoteEditor } from "@blocknote/core";
import {
  Camera,
  Mic,
  ChevronLeft,
  ChevronRight,
  FileText,
  LayoutGrid,
  PanelLeft,
  MoreHorizontal,
  History as HistoryIcon,
  FileDown,
  FileUp,
  Columns2,
  Maximize2,
  Trash2,
  Share2,
  Paperclip,
  Sparkles,
  Target,
  X,
} from "lucide-react";
import { call, isNative, onNative, type FileMeta, type Page, type PageMeta } from "./bridge";
import { PageEditor, fileToBase64, type EditorHandle } from "./PageEditor";
import { Palette, type PaletteAction } from "./Palette";
import { Sidebar } from "./Sidebar";
import { WELCOME_TITLE, welcomeBlocks } from "./welcome";
import { finishWelcome, loadOnboarding, markStep, replayWelcome, useOnboarding } from "./onboardingStore";
import { Welcome } from "./Onboarding";
import {
  cancelJob,
  cleanMarkdown,
  currentEngine,
  ENGINE_LABEL,
  getAutoTranscribe,
  PAGE_TASKS,
  pagePrompt,
  parseJsonReply,
  removeJob,
  setAgentStatus,
  setAutoTranscribe,
  setEngine,
  startJob,
  useJobs,
  type AgentStatus,
  type PageTask,
} from "./ai";
import { EngineSwitch } from "./AIMenu";
import type { QuizData, StoredQuiz } from "./Quiz";
import type { Item } from "./Explorer";
import { FileGlyph } from "./icons";
import { EmojiPicker } from "./EmojiPicker";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import { applySettings, DEFAULT_SETTINGS, loadSettings, type UiSettings } from "./settingsCore";
import type { ExportFormat } from "./ExportDialog";
import type { ImportOptions } from "./ImportDialog";
import type { ImportResult } from "./importer";

// Écrans secondaires : chargés seulement quand on les ouvre.
const QuizPlayer = lazy(() => import("./Quiz").then((m) => ({ default: m.QuizPlayer })));
const Review = lazy(() => import("./Review").then((m) => ({ default: m.Review })));
const Tasks = lazy(() => import("./Tasks").then((m) => ({ default: m.Tasks })));
const Explorer = lazy(() => import("./Explorer").then((m) => ({ default: m.Explorer })));
const FileView = lazy(() => import("./FileView").then((m) => ({ default: m.FileView })));
const Home = lazy(() => import("./Home").then((m) => ({ default: m.Home })));
const QuickSearch = lazy(() => import("./QuickSearch").then((m) => ({ default: m.QuickSearch })));
const Settings = lazy(() => import("./Settings").then((m) => ({ default: m.Settings })));
const ExportDialog = lazy(() => import("./ExportDialog").then((m) => ({ default: m.ExportDialog })));
const ImportDialog = lazy(() => import("./ImportDialog").then((m) => ({ default: m.ImportDialog })));
const PageHistory = lazy(() => import("./Safety").then((m) => ({ default: m.PageHistory })));
const Trash = lazy(() => import("./Safety").then((m) => ({ default: m.Trash })));
const Planning = lazy(() => import("./Planning").then((m) => ({ default: m.Planning })));
const AgentsView = lazy(() => import("./AgentsView").then((m) => ({ default: m.AgentsView })));

type UiState = { currentId: string | null; expanded: string[]; sidebar: boolean };
type View = "page" | "tasks" | "review" | "file" | "home" | "trash" | "planning" | "agents";
type Side = { kind: "file"; file: FileMeta } | { kind: "page"; page: Page };
type Toast = { message: string; action?: { label: string; run(): void } };
type Task = PageTask | "notes";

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

const NOTES_TASK = {
  label: "Notes de cours",
  instruction:
    "Transforme ce support de cours en notes de cours claires et complètes, en Markdown : un titre ## par partie, des puces, " +
    "les définitions avec le terme en gras, les exemples, des tableaux quand c'est utile. Garde toutes les informations importantes, " +
    "chiffres et noms exacts ; n'invente rien et ne recopie pas les mentions inutiles (numéros de diapo, en-têtes répétés).",
};

function taskLabel(task: Task) {
  return task === "notes" ? NOTES_TASK.label : PAGE_TASKS[task].label;
}

function Dropdown({ onClose, children }: { onClose(): void; children: React.ReactNode }) {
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
  return <div className="dropdown">{children}</div>;
}

function RenameDialog({ title, onDone }: { title: string; onDone(value: string | null): void }) {
  return (
    <div className="overlay" onMouseDown={() => onDone(null)}>
      <form
        className="rename-dialog"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          onDone(String(new FormData(e.currentTarget).get("name") ?? "").trim());
        }}
      >
        <label>
          Renommer
          <input name="name" autoFocus defaultValue={title} onFocus={(e) => e.target.select()} onKeyDown={(e) => e.key === "Escape" && onDone(null)} />
        </label>
        <div className="rename-actions">
          <button type="button" onClick={() => onDone(null)}>
            Annuler
          </button>
          <button type="submit" className="primary">
            Renommer
          </button>
        </div>
      </form>
    </div>
  );
}

/** En-tête d'une page affichée en dossier : icône et titre modifiables. */
function FolderHeader({ page, onChange }: { page: PageMeta; onChange(title: string, icon: string): void }) {
  const [title, setTitle] = useState(page.title);
  const [picking, setPicking] = useState(false);
  useEffect(() => setTitle(page.title), [page.id, page.title]);
  return (
    <div className="folder-header">
      <button className="folder-header-icon" onClick={() => setPicking(true)} title="Changer l'icône">
        {page.icon || "📁"}
      </button>
      {picking && (
        <EmojiPicker
          onPick={(emoji) => {
            onChange(title, emoji);
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      )}
      <input
        className="folder-title"
        value={title}
        placeholder="Sans titre"
        onChange={(e) => setTitle(e.target.value)}
        onBlur={() => title !== page.title && onChange(title, page.icon)}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      />
    </div>
  );
}

export function App() {
  const dark = useDarkMode();
  const [pages, setPages] = useState<PageMeta[]>([]);
  const [current, setCurrent] = useState<Page | null>(null);
  const [files, setFiles] = useState<FileMeta[]>([]);
  const [openFile, setOpenFile] = useState<FileMeta | null>(null);
  // Enregistrement du cours : enregistrements de la page ouverte et panneau de transcription.
  const recorder = useRecorder();
  const [recordings, setRecordings] = useState<RecordingMeta[]>([]);
  const [transcriptId, setTranscriptId] = useState<string | null>(null);
  const [side, setSide] = useState<Side | null>(null);
  const [sideWidth, setSideWidth] = useState(() => {
    try {
      return Number(localStorage.getItem("amphi-side-width")) || 50;
    } catch {
      return 50;
    }
  });
  const [paletteMode, setPaletteMode] = useState<"open" | "side">("open");
  const [quickSearch, setQuickSearch] = useState<{ initial?: string } | null>(null);
  const [settings, setSettings] = useState<UiSettings>(DEFAULT_SETTINGS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState<ExportFormat | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [moreMenu, setMoreMenu] = useState<{ x: number; y: number } | null>(null);
  const [editorRev, setEditorRev] = useState(0);
  const sideEditorRef = useRef<EditorHandle>(null);
  const [view, setView] = useState<View>("page");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [sidebar, setSidebar] = useState(true);
  const [focusMode, setFocusMode] = useState(false);
  const [palette, setPalette] = useState(false);
  const [pageMenu, setPageMenu] = useState(false);
  const [renaming, setRenaming] = useState<PageMeta | null>(null);
  const [saving, setSaving] = useState<"saving" | "saved" | "error">("saved");
  const [toast, setToast] = useState<Toast | null>(null);
  const [ready, setReady] = useState(false);
  const [quizzes, setQuizzes] = useState<StoredQuiz[]>([]);
  const [playing, setPlaying] = useState<StoredQuiz | null>(null);
  const [dueCount, setDueCount] = useState(0);
  const [openTasks, setOpenTasks] = useState(0);
  const jobs = useJobs();
  const [now, setNow] = useState(Date.now());
  const editorRef = useRef<EditorHandle>(null);
  const history = useRef<{ back: string[]; forward: string[] }>({ back: [], forward: [] });
  const currentRef = useRef<Page | null>(null);
  currentRef.current = current;
  const pagesRef = useRef<PageMeta[]>([]);
  pagesRef.current = pages;

  useEffect(() => {
    document.documentElement.classList.toggle("native", isNative);
  }, []);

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

  // Liens « @ » entre pages : titres à jour, clic pour ouvrir, nouvelle page créée depuis le menu.
  useEffect(() => setLinkPages(pages), [pages]);
  useEffect(() => {
    const onOpen = (e: Event) => void openRef.current?.((e as CustomEvent<string>).detail);
    const onChanged = () => void refresh();
    window.addEventListener("amphi-open-page", onOpen);
    window.addEventListener("amphi-pages-changed", onChanged);
    return () => {
      window.removeEventListener("amphi-open-page", onOpen);
      window.removeEventListener("amphi-pages-changed", onChanged);
    };
  }, [refresh]);

  const refreshFiles = useCallback(async (pageId?: string) => {
    const id = pageId ?? currentRef.current?.id;
    setFiles(id ? await call<FileMeta[]>("listFiles", { pageId: id }) : []);
  }, []);

  const refreshCounts = useCallback(async () => {
    const stats = await call<{ due: number }>("cardStats");
    setDueCount(stats?.due ?? 0);
    const tasks = await call<{ checked: boolean }[]>("allTasks");
    setOpenTasks((tasks ?? []).filter((t) => !t.checked).length);
  }, []);

  const open = useCallback(
    async (id: string, fromHistory = false) => {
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
      setOpenFile(null);
      call("setCurrentPage", { id });
      void refreshFiles(id);
      // Déplie les dossiers parents pour montrer la page dans la barre latérale.
      const list = pagesRef.current;
      const parents: string[] = [];
      let parent = list.find((p) => p.id === id)?.parentId;
      while (parent) {
        parents.push(parent);
        parent = list.find((p) => p.id === parent)?.parentId;
      }
      if (parents.length) setExpanded((set) => new Set([...set, ...parents]));
    },
    [refreshFiles],
  );
  const openRef = useRef(open);
  openRef.current = open;

  const showFile = useCallback(async (file: FileMeta | string) => {
    const meta = typeof file === "string" ? await call<FileMeta | null>("getFile", { id: file }) : file;
    if (!meta) return;
    await editorRef.current?.flush();
    setOpenFile(meta);
    setView("file");
  }, []);

  const create = useCallback(
    async (parentId: string | null, folder = false) => {
      const page = await call<Page>("createPage", {
        parentId,
        title: folder ? "Nouveau dossier" : "",
        view: folder ? "folder" : "doc",
      });
      if (parentId) setExpanded((set) => new Set(set).add(parentId));
      await refresh();
      await open(page.id);
      if (folder) setRenaming({ ...page, title: "Nouveau dossier" });
    },
    [open, refresh],
  );

  const remove = useCallback(
    async (id: string) => {
      const page = pages.find((p) => p.id === id);
      const count = pages.filter((p) => p.parentId === id).length;
      const ok = await call<boolean>("confirm", {
        title: `Supprimer « ${page?.title || "Sans titre"} » ?`,
        message: count || page?.fileCount ? "Ce qu'il contient sera supprimé aussi." : "",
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
      const siblings = pagesRef.current.filter((p) => p.parentId === parentId && p.id !== id);
      const sort = Math.max(0, ...siblings.map((p) => p.sort)) + 1;
      await call("movePage", { id, parentId, sort });
      if (parentId) setExpanded((set) => new Set(set).add(parentId));
      await refresh();
    },
    [refresh],
  );

  /** Déplace des pages et des fichiers (glisser-déposer depuis le dossier ou la barre latérale). */
  const moveItems = useCallback(
    async (ids: string[], parentId: string) => {
      const pageIds = new Set(pagesRef.current.map((p) => p.id));
      for (const id of ids) {
        if (pageIds.has(id)) await move(id, parentId);
        else await call("moveFile", { id, pageId: parentId });
      }
      await refresh();
      await refreshFiles();
    },
    [move, refresh, refreshFiles],
  );

  const setPageView = useCallback(
    async (id: string, mode: "doc" | "folder") => {
      await editorRef.current?.flush();
      await call("setPageView", { id, view: mode });
      await refresh();
      if (currentRef.current?.id === id) setCurrent((p) => (p ? { ...p, view: mode } : p));
    },
    [refresh],
  );

  const renamePage = useCallback(
    async (id: string, title: string, icon?: string) => {
      const page = pagesRef.current.find((p) => p.id === id);
      if (!page) return;
      if (currentRef.current?.id === id && currentRef.current.view !== "folder") {
        // Page ouverte en document : on recharge pour que l'éditeur affiche le nouveau titre.
        await editorRef.current?.flush();
        await call("renamePage", { id, title, icon: icon ?? page.icon });
        await refresh();
        const fresh = await call<Page | null>("getPage", { id });
        if (fresh) setCurrent(fresh);
        return;
      }
      await call("renamePage", { id, title, icon: icon ?? page.icon });
      await refresh();
      if (currentRef.current?.id === id) setCurrent((p) => (p ? { ...p, title, icon: icon ?? p.icon } : p));
    },
    [refresh],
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

  // --- Fichiers ---------------------------------------------------------------

  const importFiles = useCallback(async () => {
    const page = currentRef.current;
    if (!page) return;
    const added = await call<FileMeta[]>("importFiles", { pageId: page.id });
    if (added?.length) {
      await refresh();
      await refreshFiles();
      flash(`${added.length} fichier${added.length > 1 ? "s" : ""} rangé${added.length > 1 ? "s" : ""}`);
    }
  }, [refresh, refreshFiles, flash]);

  const dropFiles = useCallback(
    async (list: File[]) => {
      const page = currentRef.current;
      if (!page) return;
      for (const file of list) await call("importFileData", { pageId: page.id, name: file.name, data: await fileToBase64(file) });
      await refresh();
      await refreshFiles();
      flash(`${list.length} fichier${list.length > 1 ? "s" : ""} rangé${list.length > 1 ? "s" : ""}`);
    },
    [refresh, refreshFiles, flash],
  );

  const deleteItems = useCallback(
    async (items: Item[]) => {
      const names = items.map((i) => (i.kind === "page" ? i.page.title || "Sans titre" : i.file.name));
      const ok = await call<boolean>("confirm", {
        title: items.length > 1 ? `Supprimer ${items.length} éléments ?` : `Supprimer « ${names[0]} » ?`,
        message: items.some((i) => i.kind === "page") ? "Le contenu des dossiers sera supprimé aussi." : "",
        action: "Supprimer",
      });
      if (!ok) return;
      for (const item of items) {
        if (item.kind === "page") await call("deletePage", { id: item.page.id });
        else await call("deleteFile", { id: item.file.id });
      }
      await refresh();
      await refreshFiles();
    },
    [refresh, refreshFiles],
  );

  const renameItem = useCallback(
    async (item: Item, name: string) => {
      if (item.kind === "page") {
        if (name !== item.page.title) await renamePage(item.page.id, name);
      } else if (name !== item.file.name) {
        await call("renameFile", { id: item.file.id, name });
        await refreshFiles();
      }
    },
    [renamePage, refreshFiles],
  );

  // --- Production avec l'IA ----------------------------------------------------

  const loadQuizzes = useCallback(async (pageId: string) => {
    setQuizzes(await call<StoredQuiz[]>("listQuizzes", { pageId }));
  }, []);

  useEffect(() => {
    if (current?.id) void loadQuizzes(current.id);
  }, [current?.id, loadQuizzes]);

  /** Lance une production (fiche, quiz, flashcards, notes) sur un texte source et range le résultat. */
  const produce = useCallback(
    async (task: Task, source: { pageId: string; title: string; markdown: string; images: string[] }) => {
      const prompt =
        task === "notes"
          ? {
              system: pagePrompt("sheet", source.title, "").system,
              prompt: `Consigne : ${NOTES_TASK.instruction}\n\nDocument : « ${source.title} »\n\nContenu :\n<<<\n${source.markdown.slice(0, 60000)}\n>>>`,
            }
          : pagePrompt(task, source.title, source.markdown);
      const { id, done } = startJob({
        pageId: source.pageId,
        kind: "page",
        blockIds: [],
        mode: "insert",
        action: { id: "custom", label: taskLabel(task), icon: "✦", instruction: "" },
        custom: "",
        label: taskLabel(task),
        engine: currentEngine(),
        request: { ...prompt, images: source.images, attachImages: false },
      });
      try {
        const text = await done;
        removeJob(id);
        if (task === "sheet" || task === "notes") {
          const blocks = markdownToBlocks(cleanMarkdown(text));
          const page = await call<Page>("createPage", {
            parentId: source.pageId,
            title: `${task === "sheet" ? "Fiche" : "Notes"} — ${source.title || "Sans titre"}`,
            icon: task === "sheet" ? "📝" : "🗒️",
            content: JSON.stringify(blocks),
          });
          setExpanded((set) => new Set(set).add(source.pageId));
          await refresh();
          flash(`${taskLabel(task)} prête`, { label: "Ouvrir", run: () => void open(page.id) });
        } else if (task === "quiz") {
          const data = parseJsonReply<QuizData>(text);
          if (!data.questions?.length) throw new Error("Le quiz est vide.");
          const title = data.title || `Quiz — ${source.title}`;
          const quizId = await call<string>("saveQuiz", { pageId: source.pageId, title, data: JSON.stringify(data) });
          if (currentRef.current?.id === source.pageId) await loadQuizzes(source.pageId);
          const stored: StoredQuiz = { id: quizId, pageId: source.pageId, title, data: JSON.stringify(data), best: null, createdAt: Date.now() / 1000 };
          flash(`Quiz prêt : ${data.questions.length} questions`, { label: "Lancer", run: () => setPlaying(stored) });
        } else {
          const data = parseJsonReply<{ cards: { front: string; back: string }[] }>(text);
          const count = await call<number>("addCards", { pageId: source.pageId, cards: data.cards ?? [] });
          await refreshCounts();
          flash(`${count} flashcards ajoutées`, { label: "Réviser", run: () => setView("review") });
        }
      } catch (error) {
        removeJob(id);
        const message = error instanceof Error ? error.message : String(error);
        if (message !== "Annulé.") flash(`${taskLabel(task)} : ${message}`);
      }
    },
    [flash, open, refresh, refreshCounts, loadQuizzes],
  );

  const runPageTask = useCallback(
    async (task: PageTask) => {
      const page = currentRef.current;
      const editor = editorRef.current;
      if (!page) return;
      if (!editor) return flash("Ouvre la page en mode document pour produire à partir de ses notes.");
      await editor.flush();
      const markdown = editor.markdown();
      const images = editor.imageUrls();
      if (!markdown.replace(/!\[[^\]]*\]\([^)]*\)/g, "").trim() && !images.length) return flash("La page est vide.");
      const title = pagesRef.current.find((p) => p.id === page.id)?.title || page.title;
      await produce(task, { pageId: page.id, title, markdown, images });
    },
    [flash, produce],
  );

  const runFileTask = useCallback(
    async (file: FileMeta, task: Task) => {
      const text = await call<string>("fileText", { id: file.id });
      if (!text.trim()) return flash("Ce document ne contient pas de texte lisible (scan ?).");
      await produce(task, { pageId: file.pageId ?? currentRef.current?.id ?? "", title: file.name.replace(/\.[^.]+$/, ""), markdown: text, images: [] });
    },
    [flash, produce],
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
      const loaded = await loadSettings();
      setSettings(loaded);
      applySettings(loaded);
      const list = await refresh();
      // Tout premier lancement : l'accueil crée les pages (cours du semestre et prise en main).
      await loadOnboarding(list.length === 0);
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
      await refreshCounts();
      if (loaded.openHome) setView("home");
      setReady(true);
    })();
  }, [refresh, open, refreshCounts]);

  useEffect(() => {
    if (!ready) return;
    const state: UiState = { currentId: current?.id ?? null, expanded: [...expanded], sidebar };
    call("setState", { state: JSON.stringify(state) });
  }, [ready, current?.id, expanded, sidebar]);

  useEffect(() => {
    if (view === "page" || view === "home") void refreshCounts();
  }, [view, refreshCounts]);

  const pageJobs = jobs.filter((j) => j.kind === "page");
  const running = jobs.filter((j) => j.status === "running").length;
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [running]);

  const openLatestQuiz = useCallback(() => {
    if (quizzes[0]) setPlaying(quizzes[0]);
    else flash("Pas encore de quiz pour cette page : ✦ Produire › Quiz.");
  }, [quizzes, flash]);

  const isFolderView = current?.view === "folder";

  const openSide = useCallback(async (target: { pageId?: string; fileId?: string }) => {
    if (target.fileId) {
      const file = await call<FileMeta | null>("getFile", { id: target.fileId });
      if (file) setSide({ kind: "file", file });
      return;
    }
    if (!target.pageId) return;
    if (target.pageId === currentRef.current?.id) return flash("Cette page est déjà ouverte à gauche.");
    await sideEditorRef.current?.flush();
    const page = await call<Page | null>("getPage", { id: target.pageId });
    if (page) setSide({ kind: "page", page });
  }, [flash]);

  /** Crée une page par document importé (sous la page ouverte) et ouvre la première. */
  const importResults = useCallback(
    async (results: ImportResult[], options: Pick<ImportOptions, "format">, parentId: string | null) => {
      let first: string | null = null;
      for (const result of results) {
        const { resultToBlocks } = await import("./importer");
        const blocks = resultToBlocks(result);
        const page = await call<Page>("createPage", {
          parentId,
          title: result.name,
          icon: result.kind === "pdf" ? "📑" : "📄",
          content: JSON.stringify(blocks),
        });
        if (result.kind === "pdf" && result.fileId) await call("moveFile", { id: result.fileId, pageId: page.id });
        first ??= page.id;
      }
      if (parentId) setExpanded((set) => new Set(set).add(parentId));
      await refresh();
      if (!first) return;
      await open(first);
      flash(`${results.length} document${results.length > 1 ? "s" : ""} importé${results.length > 1 ? "s" : ""}`);
      if (options.format) window.setTimeout(() => editorRef.current?.rework("format"), 900);
    },
    [refresh, open, flash],
  );

  const convertFile = useCallback(
    async (file: FileMeta) => {
      flash(`Conversion de « ${file.name} »…`);
      const result = await call<ImportResult>("convertFile", { id: file.id, images: "auto", ocr: true });
      if (!result?.name) return flash("Ce fichier ne peut pas être converti.");
      await importResults([result], { format: false }, file.pageId ?? currentRef.current?.id ?? null);
    },
    [flash, importResults],
  );

  const doExport = useCallback(
    async (format: ExportFormat) => {
      if (!currentRef.current) return flash("Ouvre une page à exporter.");
      markStep("share");
      await editorRef.current?.flush();
      setExporting(format);
    },
    [flash],
  );

  const rework = useCallback(
    (kind: "fix" | "format") => {
      const editor = editorRef.current;
      if (!editor) return flash("Ouvre une page en mode document.");
      const count = editor.rework(kind);
      flash(count ? `${kind === "fix" ? "Correction" : "Mise en forme"} confiée à ${ENGINE_LABEL[currentEngine()]} (${count} morceau${count > 1 ? "x" : ""}) — ⇧⌘↵ pour tout accepter` : "Rien à traiter sur cette page.");
    },
    [flash],
  );

  /** Page racine du cours : la page parente (ses sous-pages partagent le vocabulaire), sinon la page elle-même. */
  const courseRootId = useMemo(() => {
    const page = pages.find((p) => p.id === current?.id);
    return page?.parentId ?? page?.id;
  }, [pages, current?.id]);

  const currentId = current?.id;
  useEffect(() => {
    if (!currentId) return setRecordings([]);
    let alive = true;
    void call<RecordingMeta[]>("listRecordings", { pageId: currentId })
      .then((list) => alive && setRecordings(list ?? []))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [currentId, recorder.state]);

  const completeFromLecture = useCallback(
    async (id: string) => {
      const rec = await call<{ segments: string; title: string; pageId: string | null } | null>("getRecording", { id });
      if (!rec) return;
      if (rec.pageId && currentRef.current?.id !== rec.pageId) await open(rec.pageId);
      const segments: { start: number; text: string }[] = JSON.parse(rec.segments || "[]");
      if (!segments.length) return flash("La transcription est vide : rien à ajouter.");
      window.setTimeout(() => {
        const ok = editorRef.current?.completeFromLecture(segments.map((x) => `[${clock(x.start)}] ${x.text}`).join("\n"), rec.title);
        flash(ok ? "L'IA compare le cours à tes notes : les compléments arrivent en bas de la page." : "Ouvre la page du cours pour la compléter.");
      }, 200);
    },
    [flash],
  );

  const toggleRecording = useCallback(async () => {
    if (recorder.state === "idle") {
      const page = currentRef.current;
      try {
        await startRecording(page?.id ?? null, lectureTitle());
        markStep("record");
        flash("Enregistrement lancé : écris tes notes, elles seront reliées au cours.");
      } catch (error) {
        flash(error instanceof Error ? error.message : String(error));
      }
      return;
    }
    if (recorder.state === "preparing") return;
    const info = await stopRecording();
    if (!info) return;
    flash(`Cours enregistré · ${clock(info.duration)} · ${info.segments} phrases`, { label: "Compléter mes notes", run: () => void completeFromLecture(info.id) });
  }, [recorder.state, flash, completeFromLecture]);

  const onboarding = useOnboarding();
  const completeWelcome = useCallback(
    async (courses: { title: string; icon: string }[]) => {
      const list = pagesRef.current;
      let guide = list.find((p) => p.title === WELCOME_TITLE || p.title === "Bienvenue dans Amphi");
      if (!guide) guide = await call<Page>("createPage", { title: WELCOME_TITLE, icon: "👋", content: JSON.stringify(welcomeBlocks) });
      if (courses.length) {
        let folder = list.find((p) => !p.parentId && p.title === "Cours");
        if (!folder) folder = await call<Page>("createPage", { title: "Cours", icon: "🎓", view: "folder" });
        const existing = new Set(list.filter((p) => p.parentId === folder!.id).map((p) => p.title.toLowerCase()));
        for (const course of courses) if (!existing.has(course.title.toLowerCase())) await call("createPage", { parentId: folder.id, ...course });
        setExpanded((set) => new Set([...set, folder!.id]));
      }
      await refresh();
      finishWelcome();
      await open(guide.id);
    },
    [refresh, open],
  );

  const toggleRecordingRef = useRef(toggleRecording);
  toggleRecordingRef.current = toggleRecording;

  const commands = useMemo<Record<string, () => void>>(
    () => ({
      newPage: () => create(null),
      newSubpage: () => create(currentRef.current?.id ?? null),
      newFolder: () => create(currentRef.current?.view === "folder" ? currentRef.current.id : currentRef.current?.parentId ?? null, true),
      importFiles: () => void importFiles(),
      palette: () => setPalette((o) => !o),
      deletePage: () => currentRef.current && remove(currentRef.current.id),
      toggleSidebar: () => setSidebar((s) => !s),
      focusMode: () => setFocusMode((f) => !f),
      toggleView: () => currentRef.current && setPageView(currentRef.current.id, currentRef.current.view === "folder" ? "doc" : "folder"),
      back: goBack,
      forward: goForward,
      aiBlock: () => editorRef.current?.openAI(),
      aiCustom: () => editorRef.current?.openAI(true),
      record: () => void toggleRecordingRef.current(),
      aiSheet: () => void runPageTask("sheet"),
      aiQuiz: () => void runPageTask("quiz"),
      aiCards: () => void runPageTask("cards"),
      aiSlides: slidesToNotes,
      aiChart: () => editorRef.current?.blockToChart(),
      transcribe: () => {
        if (!editorRef.current?.transcribe()) flash("Aucune image à transcrire dans cette page.");
      },
      transcribeRaw: () => {
        if (!editorRef.current?.transcribe(true)) flash("Aucune image dans cette page.");
      },
      toggleAutoTranscribe: () => {
        setAutoTranscribe(!getAutoTranscribe());
        flash(getAutoTranscribe() ? "Les images collées seront transcrites automatiquement" : "Transcription automatique désactivée");
      },
      engineClaude: () => setEngine("claude"),
      engineCodex: () => setEngine("codex"),
      review: () => setView((v) => (v === "review" ? "page" : "review")),
      tasks: () => setView((v) => (v === "tasks" ? "page" : "tasks")),
      openQuiz: openLatestQuiz,
      quickSearch: () => setQuickSearch({}),
      importAsPage: () => setImporting(true),
      transcribeAllReplace: () => {
        const n = editorRef.current?.transcribeAll("replace") ?? 0;
        flash(n ? `${n} image${n > 1 ? "s" : ""} confiée${n > 1 ? "s" : ""} à ${ENGINE_LABEL[currentEngine()]}` : "Aucune image dans cette page.");
      },
      transcribeAllKeep: () => {
        const n = editorRef.current?.transcribeAll("keep") ?? 0;
        flash(n ? `Texte ajouté sous ${n} image${n > 1 ? "s" : ""} (en cours)` : "Aucune image dans cette page.");
      },
      transcribeAllRaw: () => {
        const n = editorRef.current?.transcribeAll("raw") ?? 0;
        if (!n) flash("Aucune image dans cette page.");
      },
      newTask: () => setView("tasks"),
      openSide: () => {
        setPaletteMode("side");
        setPalette(true);
      },
      closeSide: () => setSide(null),
      home: () => setView((v) => (v === "home" ? "page" : "home")),
      settings: () => setSettingsOpen(true),
      fixPage: () => rework("fix"),
      formatPage: () => rework("format"),
      exportPdf: () => void doExport("pdf"),
      exportDocx: () => void doExport("docx"),
      exportOneDrive: () => void doExport("onedrive"),
      exportGoogle: () => void doExport("google"),
      exportMd: () => void doExport("md"),
      exportHtml: () => void doExport("html"),
      share: () => void doExport("google"),
      history: () => currentRef.current && setHistoryOpen(true),
      trash: () => setView("trash"),
      planning: () => setView((v) => (v === "planning" ? "page" : "planning")),
      agents: () => setView((v) => (v === "agents" ? "page" : "agents")),
    }),
    [create, importFiles, remove, setPageView, goBack, goForward, runPageTask, slidesToNotes, openLatestQuiz, flash, rework, doExport],
  );

  // Événements envoyés par l'app Mac (menus, photo reçue, état des agents).
  useEffect(
    () =>
      onNative(async (event: any) => {
        if (event.type === "command") commands[event.name]?.();
        if (event.type === "agentStatus") setAgentStatus(event.status);
        if (event.type === "openFile") void showFile(event.id);
        if (event.type === "selfTestExport") {
          const { selfTestExport } = await import("./exportSelfTest");
          await selfTestExport(event.folder);
        }
        if (event.type === "openPage") {
          await refresh();
          await open(event.id);
        }
        if (event.type === "photoIncoming") {
          markStep("photo");
          flash("Photo reçue, préparation…");
        }
        if (event.type === "insertImage") {
          if (!currentRef.current) await create(null);
          if (view !== "page") setView("page");
          if (currentRef.current?.view === "folder") await setPageView(currentRef.current.id, "doc");
          window.setTimeout(() => editorRef.current?.insertImage(event.url), 50);
          flash(event.straightened ? "Diapo insérée et redressée" : "Photo insérée");
        }
      }),
    [commands, create, flash, view, showFile, setPageView],
  );

  // Dans un navigateur il n'y a pas de menus natifs : on reproduit les raccourcis.
  useEffect(() => {
    if (isNative) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey) return;
      const key = e.key.toLowerCase();
      const map: Record<string, string> = e.shiftKey
        ? { n: "newSubpage", f: "focusMode", j: "aiCustom", r: "review", t: "tasks", e: "transcribe", d: "toggleView", i: "importFiles", " ": "quickSearch", h: "home" }
        : e.altKey
          ? { n: "newFolder", e: "transcribeRaw", o: "openSide", w: "closeSide", t: "newTask", k: "fixPage", f: "formatPage" }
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

  const currentMeta = pages.find((p) => p.id === current?.id) ?? current;

  const actions: PaletteAction[] = [
    { id: "quick", label: "Recherche rapide (web et notes)", hint: "⇧⌘Espace", run: commands.quickSearch },
    { id: "importpage", label: "Importer comme page (PDF, Word, OneNote, Pages…)", hint: "⇧⌘O", run: commands.importAsPage },
    { id: "allkeep", label: "Ajouter le texte sous chaque image de la page (IA)", run: commands.transcribeAllKeep },
    { id: "allreplace", label: "Remplacer chaque image de la page par son texte (IA)", run: commands.transcribeAllReplace },
    { id: "allraw", label: "Texte brut de toutes les images (instantané)", run: commands.transcribeAllRaw },
    { id: "home", label: "Accueil", hint: "⇧⌘H", run: () => setView("home") },
    { id: "newtask", label: "Nouvelle tâche", hint: "⌥⌘T", run: commands.newTask },
    { id: "fix", label: "Corriger les fautes de la page (IA)", hint: "⌥⌘K", run: commands.fixPage },
    { id: "format", label: "Mettre en forme la page (titres, tableaux, schémas…)", hint: "⌥⌘F", run: commands.formatPage },
    { id: "side", label: "Ouvrir une page ou un PDF à côté (écran divisé)", hint: "⌥⌘O", run: commands.openSide },
    ...(side ? [{ id: "closeside", label: "Fermer le volet de droite", hint: "⌥⌘W", run: commands.closeSide }] : []),
    { id: "share", label: "Partager le cours (Google Docs, lien pour les amis)", run: commands.share },
    { id: "history", label: "Historique de la page (revenir à une version)", hint: "⌥⌘Y", run: commands.history },
    { id: "record", label: "Enregistrer le cours (transcription en direct)", hint: "⌥⌘R", run: () => void toggleRecording() },
    { id: "welcome", label: "Revoir l'accueil d'Amphi", run: replayWelcome },
    { id: "trash", label: "Corbeille (restaurer une page supprimée)", run: commands.trash },
    {
      id: "remote-backup",
      label: "Copier mes notes sur le serveur de sauvegarde maintenant",
      run: async () => {
        flash("Copie distante…");
        type Reply = { ok: boolean; status?: { error?: string } } | null;
        const r = await call<Reply>("remoteBackupNow").catch((): Reply => null);
        const error = r?.status?.error;
        flash(r?.ok ? "Notes copiées sur le serveur." : `Copie distante impossible${error ? ` : ${error.slice(0, 120)}` : "."}`);
      },
    },
    { id: "planning", label: "Planning (emploi du temps, examens, révisions)", hint: "⇧⌘L", run: commands.planning },
    { id: "agents", label: "Agents (questions sur tes cours, synthèses de plusieurs fichiers)", hint: "⇧⌘A", run: commands.agents },
    { id: "pdf", label: "Exporter en PDF", hint: "⌃⌘E", run: commands.exportPdf },
    { id: "html", label: "Exporter en page web (HTML)", run: commands.exportHtml },
    { id: "docx", label: "Exporter en Word (.docx)", run: commands.exportDocx },
    { id: "onedrive", label: "Exporter en Word dans OneDrive", run: commands.exportOneDrive },
    { id: "google", label: "Exporter vers Google Docs", run: commands.exportGoogle },
    { id: "md", label: "Exporter en Markdown", run: commands.exportMd },
    { id: "settings", label: "Réglages (couleur, police, prédiction…)", hint: "⌘,", run: commands.settings },
    { id: "photo", label: "Photo de la diapo (iPhone)", hint: "⇧⌘P", run: () => void requestPhoto() },
    { id: "transcribe", label: "Transcrire l'image", hint: "⇧⌘E", run: commands.transcribe },
    { id: "auto", label: `${getAutoTranscribe() ? "Désactiver" : "Activer"} la transcription auto des images collées`, run: commands.toggleAutoTranscribe },
    { id: "ai", label: "Demander à l'IA sur le bloc", hint: "⌘J", run: commands.aiBlock },
    { id: "chart", label: "Transformer le bloc en graphique", run: commands.aiChart },
    { id: "sheet", label: "Créer la fiche de révision de la page", run: commands.aiSheet },
    { id: "quiz", label: "Créer un quiz sur la page", run: commands.aiQuiz },
    { id: "cards", label: "Créer des flashcards de la page", run: commands.aiCards },
    { id: "slides", label: "Transformer les diapos de la page en notes", run: commands.aiSlides },
    { id: "play", label: "Lancer le quiz de la page", run: commands.openQuiz },
    { id: "review", label: "Réviser les flashcards", hint: "⇧⌘R", run: () => setView("review") },
    { id: "tasks", label: "Tâches", hint: "⇧⌘T", run: () => setView("tasks") },
    { id: "view", label: isFolderView ? "Afficher en document" : "Afficher en dossier", hint: "⇧⌘D", run: commands.toggleView },
    { id: "import", label: "Importer des fichiers dans cette page", hint: "⇧⌘I", run: commands.importFiles },
    { id: "new", label: "Nouvelle page", hint: "⌘N", run: commands.newPage },
    { id: "folder", label: "Nouveau dossier", hint: "⌥⌘N", run: commands.newFolder },
    { id: "sub", label: "Nouvelle sous-page", hint: "⇧⌘N", run: commands.newSubpage },
    { id: "engine", label: `Utiliser ${currentEngine() === "claude" ? "Codex" : "Claude"}`, run: () => setEngine(currentEngine() === "claude" ? "codex" : "claude") },
    { id: "focus", label: focusMode ? "Quitter le mode amphi" : "Mode amphi", hint: "⇧⌘F", run: commands.focusMode },
    { id: "sidebar", label: "Afficher/masquer la barre latérale", hint: "⌃⌘S", run: commands.toggleSidebar },
    { id: "delete", label: "Supprimer cette page", run: commands.deletePage },
    { id: "photoChoose", label: "Choisir l'appareil photo / scanner un document", hint: "⌥⌘P", run: () => call("requestPhoto") },
    { id: "rawText", label: "Texte brut d'une image (instantané)", hint: "⌥⌘E", run: commands.transcribeRaw },
    { id: "newpage2", label: "Nouvelle page à la racine", run: commands.newPage },
    { id: "back", label: "Page précédente", hint: "⌘[", run: commands.back },
    { id: "forward", label: "Page suivante", hint: "⌘]", run: commands.forward },
  ];

  const showSidebar = sidebar && !focusMode;
  const currentPageJobs = pageJobs.filter((j) => j.pageId === current?.id);
  const covered =
    palette || pageMenu || Boolean(playing) || Boolean(renaming) || Boolean(quickSearch) || settingsOpen || importing || Boolean(exporting) || historyOpen;

  const recordingFiles = new Set(recordings.map((r) => r.fileId));
  const otherFiles = files.filter((f) => !recordingFiles.has(f.id));
  const attachments =
    (otherFiles.length > 0 || recordings.length > 0) && !isFolderView ? (
      <div className="attachments">
        {recordings.map((r) => (
          <button key={r.id} className="rec-chip" onClick={() => setTranscriptId(r.id)} title="Transcription et réécoute">
            <Mic size={13} /> <span className="ellipsis">{r.title}</span> <small>{clock(r.duration)}</small>
          </button>
        ))}
        {otherFiles.length > 0 && <Paperclip size={14} />}
        {otherFiles.slice(0, 6).map((f) => (
          <button key={f.id} className="attachment" onClick={() => void showFile(f)} title={f.name}>
            <FileGlyph ext={f.ext} size={14} />
            <span className="ellipsis">{f.name}</span>
          </button>
        ))}
        {otherFiles.length > 6 && <span className="muted">+{otherFiles.length - 6}</span>}
        <button className="attachment more" onClick={() => current && setPageView(current.id, "folder")}>
          Tout voir
        </button>
      </div>
    ) : null;

  const editor = current && (
    <Guard label="Cette page" key={`guard-${current.id}:${editorRev}`}>
    <PageEditor
      key={`${current.id}:${editorRev}`}
      ref={editorRef}
      page={current}
      dark={dark}
      header={attachments}
      onMetaChange={onMetaChange}
      onSaving={setSaving}
      onToast={flash}
      courseRootId={courseRootId}
      prediction={settings.prediction === "amphi"}
      recordings={recordings}
      onPlayRecording={(id, at) => {
        setTranscriptId(id);
        void playRecording(id, at);
      }}
    />
    </Guard>
  );

  return (
    <Safe full>
    <div className={`app${showSidebar ? "" : " no-sidebar"}${focusMode ? " focus" : ""}`}>
      {showSidebar && (
        <Sidebar
          pages={pages}
          currentId={view === "page" ? current?.id ?? null : null}
          view={view}
          expanded={expanded}
          dueCount={dueCount}
          openTasks={openTasks}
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
          onCreate={(parentId, folder) => void create(parentId, folder)}
          onDelete={(id) => void remove(id)}
          onRename={(id) => setRenaming(pages.find((p) => p.id === id) ?? null)}
          onMove={(id, parentId) => void move(id, parentId)}
          onMoveItems={(ids, parentId) => void moveItems(ids, parentId)}
          onSetView={(id, mode) => void setPageView(id, mode)}
          onSearch={() => setPalette(true)}
          onPhoto={() => void requestPhoto()}
          onTasks={() => setView("tasks")}
          onReview={() => setView("review")}
          onHome={() => setView("home")}
          onPlanning={() => setView("planning")}
          onAgents={() => setView("agents")}
          onTrash={() => setView("trash")}
          onOpenSide={(id) => void openSide({ pageId: id })}
          onSettings={() => setSettingsOpen(true)}
        />
      )}
      <main className="main">
        <header className="topbar">
          <div className="topbar-left">
            {!showSidebar && (
              <button className="icon-button" onClick={() => setSidebar(true)} title="Afficher la barre latérale (⌃⌘S)">
                <PanelLeft size={16} />
              </button>
            )}
            <button className="icon-button" onClick={goBack} disabled={!history.current.back.length} title="Page précédente (⌘[)">
              <ChevronLeft size={17} />
            </button>
            <button className="icon-button" onClick={goForward} disabled={!history.current.forward.length} title="Page suivante (⌘])">
              <ChevronRight size={17} />
            </button>
            <div className="breadcrumbs">
              {view === "page" || view === "file" ? (
                <>
                  {breadcrumbs.map((page, i) => (
                    <span key={page.id} className="crumb">
                      {i > 0 && <span className="crumb-sep">/</span>}
                      <button onClick={() => void open(page.id)}>
                        {page.icon && <span className="crumb-icon">{page.icon}</span>}
                        <span className="ellipsis">{page.title || "Sans titre"}</span>
                      </button>
                    </span>
                  ))}
                  {view === "file" && openFile && (
                    <span className="crumb">
                      <span className="crumb-sep">/</span>
                      <span className="crumb-file">
                        <FileGlyph ext={openFile.ext} size={14} /> <span className="ellipsis">{openFile.name}</span>
                      </span>
                    </span>
                  )}
                </>
              ) : (
                <span className="crumb">
                  <button onClick={() => setView("page")}>
                    {({ tasks: "Tâches", home: "Accueil", trash: "Corbeille", planning: "Planning", agents: "Agents", review: "Révision" } as Record<string, string>)[view] ?? ""}
                  </button>
                </span>
              )}
            </div>
          </div>
          <div className="topbar-right">
            {currentPageJobs.map((job) => (
              <span key={job.id} className={`job-chip engine-${job.engine}`}>
                <span className="mini-ring" aria-hidden />
                {ENGINE_LABEL[job.engine]} · {job.label} · {Math.round((now - job.startedAt) / 1000)} s
                <button onClick={() => cancelJob(job.id)} aria-label="Annuler">
                  <X size={11} />
                </button>
              </span>
            ))}
            {view === "page" && current && (
              <>
                {!isFolderView && <span
                    className={`save-dot ${saving}`}
                    title={saving === "saving" ? "Enregistrement…" : saving === "error" ? "Échec d'enregistrement, nouvelle tentative en cours" : "Enregistré"}
                  />}
                <div className="segmented icons" role="radiogroup" aria-label="Affichage">
                  <button className={!isFolderView ? "on" : ""} onClick={() => setPageView(current.id, "doc")} title="Document (⇧⌘D)">
                    <FileText size={15} />
                  </button>
                  <button className={isFolderView ? "on" : ""} onClick={() => setPageView(current.id, "folder")} title="Dossier (⇧⌘D)">
                    <LayoutGrid size={15} />
                  </button>
                </div>
                {quizzes.length > 0 && (
                  <button className="topbar-button" onClick={openLatestQuiz} title="Lancer le dernier quiz de la page">
                    <Target size={15} /> Quiz{quizzes[0].best != null ? ` · ${Math.round(quizzes[0].best * 100)} %` : ""}
                  </button>
                )}
                {!isFolderView && (
                  <div className="topbar-menu">
                    <button className="topbar-button ai" onClick={() => setPageMenu((m) => !m)} aria-expanded={pageMenu}>
                      <Sparkles size={15} /> Produire
                    </button>
                    {pageMenu && (
                      <Dropdown onClose={() => setPageMenu(false)}>
                        <div className="dropdown-title">Retravailler cette page</div>
                        <button
                          className="dropdown-item"
                          onClick={() => {
                            setPageMenu(false);
                            rework("format");
                          }}
                        >
                          <span className="dropdown-emoji">✨</span>
                          <span>
                            Mettre en forme joliment <kbd>⌥⌘F</kbd>
                            <small>Titres, encadrés, tableaux, gras… sans rien perdre</small>
                          </span>
                        </button>
                        <button
                          className="dropdown-item"
                          onClick={() => {
                            setPageMenu(false);
                            rework("fix");
                          }}
                        >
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
                          <button
                            key={task}
                            className="dropdown-item"
                            onClick={() => {
                              setPageMenu(false);
                              void runPageTask(task);
                            }}
                          >
                            <span className="dropdown-emoji">{emoji}</span>
                            <span>
                              {label}
                              <small>{sub}</small>
                            </span>
                          </button>
                        ))}
                        <button
                          className="dropdown-item"
                          onClick={() => {
                            setPageMenu(false);
                            slidesToNotes();
                          }}
                        >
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
                    )}
                  </div>
                )}
                <button className="topbar-button" onClick={() => void doExport("google")} title="Partager : Google Docs, Word, PDF…">
                  <Share2 size={15} /> Partager
                </button>
                <button
                  className="icon-button"
                  title="Plus d'options"
                  onClick={(e) => {
                    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                    setMoreMenu({ x: r.right - 240, y: r.bottom + 6 });
                  }}
                >
                  <MoreHorizontal size={17} />
                </button>
                <button
                  className={`icon-button rec-toggle${recorder.state !== "idle" ? " on" : ""}`}
                  onClick={() => void toggleRecording()}
                  title={recorder.state === "idle" ? "Enregistrer le cours (⌥⌘R)" : "Terminer l'enregistrement"}
                >
                  <Mic size={16} />
                </button>
                {!isFolderView && (
                  <button className="icon-button" onClick={() => void requestPhoto()} title="Photo de la diapo depuis l'iPhone (⇧⌘P)">
                    <Camera size={16} />
                  </button>
                )}
              </>
            )}
          </div>
        </header>
        <div className={`content${side ? " split" : ""}`} style={side ? ({ "--side": `${sideWidth}%` } as React.CSSProperties) : undefined}>
          {transcriptId && (
            <TranscriptPanel
              key={transcriptId}
              recordingId={transcriptId}
              onStop={() => void toggleRecording()}
              onClose={() => setTranscriptId(null)}
              onComplete={() => void completeFromLecture(transcriptId)}
              onInsert={(segments, title) => {
                if (view !== "page") return flash("Ouvre la page du cours pour y insérer la transcription.");
                editorRef.current?.insertTranscript(segments, title);
                flash("Transcription ajoutée en bas de la page (titre repliable).");
              }}
              onDeleted={() => {
                setTranscriptId(null);
                setRecordings((list) => list.filter((r) => r.id !== transcriptId));
              }}
            />
          )}
          <div className="scroll">
            <Safe>
            {view === "home" && (
              <Home
                pages={pages}
                running={running}
                onOpenPage={(id) => void open(id)}
                onOpenTasks={() => setView("tasks")}
                onOpenReview={() => setView("review")}
                onQuickSearch={() => setQuickSearch({})}
                onNewPage={() => void create(null)}
              />
            )}
            {view === "agents" && (
              <AgentsView
                pages={pages}
                currentPageId={current?.id ?? null}
                onOpenPage={(id) => void open(id)}
                onPagesChanged={() => {
                  void refresh();
                  if (currentRef.current) void loadQuizzes(currentRef.current.id);
                }}
              />
            )}
            {view === "planning" && <Planning pages={pages} onOpenPage={(id) => void open(id)} />}
            {view === "trash" && <Trash onRestored={() => void refresh()} onOpenPage={(id) => void open(id)} />}
            {view === "tasks" && <Tasks onOpenPage={(id) => void open(id)} pages={pages} onChanged={() => void refreshCounts()} />}
            {view === "review" && <Review onDone={() => setView("page")} onOpenPage={(id) => void open(id)} />}
            {view === "file" && openFile && (
              <FileView
                file={openFile}
                covered={covered}
                onClose={() => setView("page")}
                onSide={() => {
                  setSide({ kind: "file", file: openFile });
                  setView("page");
                  if (current?.view === "folder") void setPageView(current.id, "doc");
                }}
                onTask={(task) => void runFileTask(openFile, task)}
              />
            )}
            {view === "page" &&
              current &&
              (isFolderView && currentMeta ? (
                <div className="folder-page">
                  <FolderHeader page={currentMeta} onChange={(title, icon) => void renamePage(current.id, title, icon)} />
                  <Explorer
                    folder={currentMeta}
                    pages={pages}
                    files={files}
                    onOpenPage={(id) => void open(id)}
                    onOpenFile={(f) => void showFile(f)}
                    onCreate={(kind) => void create(current.id, kind === "folder")}
                    onImport={() => void importFiles()}
                    onDropFiles={(list) => void dropFiles(list)}
                    onRename={(item, name) => void renameItem(item, name)}
                    onDelete={(items) => void deleteItems(items)}
                    onMove={(items, target) => void moveItems(items.map((i) => (i.kind === "page" ? i.page.id : i.file.id)), target)}
                    onQuickLook={(list) => call("quickLook", { ids: list.map((f) => f.id) })}
                    onReveal={(f) => call("revealFile", { id: f.id })}
                    onOpenExternal={(f) => call("openFile", { id: f.id })}
                    onFileTask={(f, task) => void runFileTask(f, task)}
                    onConvert={(f) => void convertFile(f)}
                  />
                </div>
              ) : (
                editor
              ))}
            {view === "page" && !current && ready && (
              <div className="empty">
                <p>Aucune page.</p>
                <button className="primary" onClick={() => void create(null)}>
                  Créer une page
                </button>
              </div>
            )}
            </Safe>
          </div>
          {side && (
            <>
              <div
                className="split-divider"
                onMouseDown={(e) => {
                  e.preventDefault();
                  const box = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
                  const onMove = (ev: MouseEvent) => {
                    const pct = Math.min(75, Math.max(25, ((box.right - ev.clientX) / box.width) * 100));
                    setSideWidth(pct);
                  };
                  const onUp = () => {
                    window.removeEventListener("mousemove", onMove);
                    window.removeEventListener("mouseup", onUp);
                    setSideWidth((w) => {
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
                onDoubleClick={() => setSideWidth(50)}
                title="Glisser pour redimensionner, double-clic pour centrer"
              />
              <div className="side-pane">
                <Safe>
                {side.kind === "file" ? (
                  <FileView file={side.file} covered={covered} side onClose={() => setSide(null)} onTask={(task) => void runFileTask(side.file, task)} />
                ) : (
                  <>
                    <div className="file-bar">
                      <span className="file-bar-name">
                        <span>{side.page.icon || "📄"}</span>
                        <span className="ellipsis">{pages.find((p) => p.id === side.page.id)?.title || side.page.title || "Sans titre"}</span>
                      </span>
                      <div className="file-bar-actions">
                        <button
                          className="icon-text"
                          onClick={() => {
                            const id = side.page.id;
                            setSide(null);
                            void open(id);
                          }}
                          title="Ouvrir en grand"
                        >
                          Ouvrir en grand
                        </button>
                        <button className="icon-button" onClick={() => setSide(null)} title="Fermer (⌥⌘W)">
                          <X size={16} />
                        </button>
                      </div>
                    </div>
                    <div className="side-scroll">
                      <PageEditor
                        key={`side-${side.page.id}`}
                        ref={sideEditorRef}
                        page={side.page}
                        dark={dark}
                        onMetaChange={onMetaChange}
                        onSaving={() => undefined}
                        onToast={flash}
                        courseRootId={pages.find((p) => p.id === side.page.id)?.parentId ?? side.page.id}
                        prediction={settings.prediction === "amphi"}
                      />
                    </div>
                  </>
                )}
                </Safe>
              </div>
            </>
          )}
        </div>
      </main>
      <Safe>
      {palette && (
        <Palette
          pages={pages}
          actions={actions}
          pathOf={pathOf}
          mode={paletteMode}
          onOpen={(id) => (paletteMode === "side" ? void openSide({ pageId: id }) : void open(id))}
          onOpenFile={(id) => (paletteMode === "side" ? void openSide({ fileId: id }) : void showFile(id))}
          onCreatePage={async (title) => {
            const page = await call<Page>("createPage", { parentId: null, title });
            await refresh();
            if (paletteMode === "side") void openSide({ pageId: page.id });
            else await open(page.id);
          }}
          onCreateTask={async (text) => {
            const done = await call<{ pageId: string }>("addTask", { text });
            await refreshCounts();
            flash("Tâche ajoutée", { label: "Voir", run: () => setView("tasks") });
            return done;
          }}
          onAsk={(text) => setQuickSearch({ initial: text })}
          onClose={() => {
            setPalette(false);
            setPaletteMode("open");
          }}
        />
      )}
      {quickSearch && (
        <QuickSearch
          initial={quickSearch.initial}
          onClose={() => setQuickSearch(null)}
          onOpenPage={(id) => void open(id)}
          onOpenFile={(id) => void showFile(id)}
          onInsert={view === "page" && editorRef.current ? (md) => editorRef.current?.insertMarkdown(md) : undefined}
        />
      )}
      {exporting && currentMeta && (
        <ExportDialog
          page={currentMeta as PageMeta}
          pages={pages}
          initial={exporting}
          live={async () => {
            if (view !== "page" || currentRef.current?.view === "folder") return null;
            await editorRef.current?.flush();
            return editorRef.current?.blocks() ?? null;
          }}
          onClose={() => setExporting(null)}
          onToast={flash}
          onOpenSettings={() => {
            setExporting(null);
            setSettingsOpen(true);
          }}
        />
      )}
      {historyOpen && currentMeta && (
        <PageHistory
          page={currentMeta as PageMeta}
          onClose={() => setHistoryOpen(false)}
          onRestored={async () => {
            setHistoryOpen(false);
            const id = currentRef.current?.id;
            if (!id) return;
            const fresh = await call<Page | null>("getPage", { id });
            if (fresh) {
              setCurrent(fresh);
              setEditorRev((r) => r + 1);
              await refresh();
              flash("Version restaurée (la précédente reste dans l'historique)");
            }
          }}
        />
      )}
      {importing && (
        <ImportDialog
          onClose={() => setImporting(false)}
          onDone={(results, options) => {
            setImporting(false);
            void importResults(results, options, currentRef.current?.id ?? null);
          }}
        />
      )}
      {settingsOpen && (
        <Settings
          value={settings}
          onChange={(next) => {
            setSettings(next);
            applySettings(next);
          }}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      {playing && (
        <QuizPlayer
          quiz={playing}
          onClose={() => {
            setPlaying(null);
            if (current?.id) void loadQuizzes(current.id);
          }}
        />
      )}
      {renaming && (
        <RenameDialog
          title={renaming.title}
          onDone={(value) => {
            const target = renaming;
            setRenaming(null);
            if (value && value !== target.title) void renamePage(target.id, value);
          }}
        />
      )}
      </Safe>
      {moreMenu && (
        <ContextMenu
          x={moreMenu.x}
          y={moreMenu.y}
          onClose={() => setMoreMenu(null)}
          items={
            [
              { label: "Historique de la page", icon: <HistoryIcon size={15} />, hint: "⌥⌘Y", run: commands.history },
              { label: "Partager ou exporter…", icon: <FileDown size={15} />, hint: "⌥⌘S", run: commands.share },
              { label: "Importer comme page…", icon: <FileUp size={15} />, hint: "⇧⌘O", run: commands.importAsPage },
              "separator",
              { label: isFolderView ? "Afficher en document" : "Afficher en dossier", icon: isFolderView ? <FileText size={15} /> : <LayoutGrid size={15} />, hint: "⇧⌘D", run: commands.toggleView },
              { label: "Ouvrir une page à côté…", icon: <Columns2 size={15} />, hint: "⌥⌘O", run: commands.openSide },
              { label: focusMode ? "Quitter le mode amphi" : "Mode amphi (plein cadre)", icon: <Maximize2 size={15} />, hint: "⇧⌘F", run: commands.focusMode },
              "separator",
              { label: "Supprimer la page", icon: <Trash2 size={15} />, danger: true, run: commands.deletePage },
            ] as MenuItem[]
          }
        />
      )}
      {onboarding.loaded && !onboarding.welcomed && <Welcome onDone={(courses) => void completeWelcome(courses)} />}
      <RecorderBar onStop={() => void toggleRecording()} onOpen={(id) => setTranscriptId(id)} hidden={Boolean(transcriptId && transcriptId === recorder.id)} />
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
    </Safe>
  );
}
