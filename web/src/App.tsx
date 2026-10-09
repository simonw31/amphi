import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BlockNoteEditor } from "@blocknote/core";
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  FileText,
  LayoutGrid,
  PanelLeft,
  Paperclip,
  Sparkles,
  Target,
  X,
} from "lucide-react";
import { call, isNative, onNative, type FileMeta, type Page, type PageMeta } from "./bridge";
import { PageEditor, fileToBase64, type EditorHandle } from "./PageEditor";
import { Palette, type PaletteAction } from "./Palette";
import { Sidebar } from "./Sidebar";
import { seedCourses, welcomeBlocks } from "./welcome";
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
import { QuizPlayer, type QuizData, type StoredQuiz } from "./Quiz";
import { Review } from "./Review";
import { Tasks } from "./Tasks";
import { Explorer, type Item } from "./Explorer";
import { FileView } from "./FileView";
import { FileGlyph } from "./icons";
import { EmojiPicker } from "./EmojiPicker";

type UiState = { currentId: string | null; expanded: string[]; sidebar: boolean };
type View = "page" | "tasks" | "review" | "file";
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
  const [side, setSide] = useState<FileMeta | null>(null);
  const [view, setView] = useState<View>("page");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [sidebar, setSidebar] = useState(true);
  const [focusMode, setFocusMode] = useState(false);
  const [palette, setPalette] = useState(false);
  const [pageMenu, setPageMenu] = useState(false);
  const [renaming, setRenaming] = useState<PageMeta | null>(null);
  const [saving, setSaving] = useState<"saving" | "saved">("saved");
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
      let list = await refresh();
      if (list.length === 0) {
        await call("createPage", { title: "Bienvenue dans Amphi", icon: "👋", content: JSON.stringify(welcomeBlocks) });
        const folder = await call<Page>("createPage", { title: "Cours", icon: "🎓", view: "folder" });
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
      await refreshCounts();
      setReady(true);
    })();
  }, [refresh, open, refreshCounts]);

  useEffect(() => {
    if (!ready) return;
    const state: UiState = { currentId: current?.id ?? null, expanded: [...expanded], sidebar };
    call("setState", { state: JSON.stringify(state) });
  }, [ready, current?.id, expanded, sidebar]);

  useEffect(() => {
    if (view === "page") void refreshCounts();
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
    }),
    [create, importFiles, remove, setPageView, goBack, goForward, runPageTask, slidesToNotes, openLatestQuiz, flash],
  );

  // Événements envoyés par l'app Mac (menus, photo reçue, état des agents).
  useEffect(
    () =>
      onNative(async (event: any) => {
        if (event.type === "command") commands[event.name]?.();
        if (event.type === "agentStatus") setAgentStatus(event.status);
        if (event.type === "openFile") void showFile(event.id);
        if (event.type === "photoIncoming") flash("Photo reçue, préparation…");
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
        ? { n: "newSubpage", f: "focusMode", j: "aiCustom", r: "review", t: "tasks", e: "transcribe", d: "toggleView", i: "importFiles" }
        : e.altKey
          ? { n: "newFolder", e: "transcribeRaw" }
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
  ];

  const showSidebar = sidebar && !focusMode;
  const currentPageJobs = pageJobs.filter((j) => j.pageId === current?.id);
  const covered = palette || pageMenu || Boolean(playing) || Boolean(renaming);

  const attachments =
    files.length > 0 && !isFolderView ? (
      <div className="attachments">
        <Paperclip size={14} />
        {files.slice(0, 6).map((f) => (
          <button key={f.id} className="attachment" onClick={() => void showFile(f)} title={f.name}>
            <FileGlyph ext={f.ext} size={14} />
            <span className="ellipsis">{f.name}</span>
          </button>
        ))}
        {files.length > 6 && <span className="muted">+{files.length - 6}</span>}
        <button className="attachment more" onClick={() => current && setPageView(current.id, "folder")}>
          Tout voir
        </button>
      </div>
    ) : null;

  const editor = current && (
    <PageEditor
      key={current.id}
      ref={editorRef}
      page={current}
      dark={dark}
      header={attachments}
      onMetaChange={onMetaChange}
      onSaving={setSaving}
      onToast={flash}
    />
  );

  return (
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
                  <button onClick={() => setView("page")}>{view === "tasks" ? "Tâches" : "Révision"}</button>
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
                {!isFolderView && <span className={`save-dot ${saving}`} title={saving === "saving" ? "Enregistrement…" : "Enregistré"} />}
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
                {!isFolderView && (
                  <button className="icon-button" onClick={() => void requestPhoto()} title="Photo de la diapo depuis l'iPhone (⇧⌘P)">
                    <Camera size={16} />
                  </button>
                )}
              </>
            )}
          </div>
        </header>
        <div className={`content${side && view === "page" && !isFolderView ? " split" : ""}`}>
          <div className="scroll">
            {view === "tasks" && <Tasks onOpenPage={(id) => void open(id)} />}
            {view === "review" && <Review onDone={() => setView("page")} onOpenPage={(id) => void open(id)} />}
            {view === "file" && openFile && (
              <FileView
                file={openFile}
                covered={covered}
                onClose={() => setView("page")}
                onSide={() => {
                  setSide(openFile);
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
          </div>
          {side && view === "page" && !isFolderView && (
            <div className="side-pane">
              <FileView file={side} covered={covered} side onClose={() => setSide(null)} onTask={(task) => void runFileTask(side, task)} />
            </div>
          )}
        </div>
      </main>
      {palette && (
        <Palette
          pages={pages}
          actions={actions}
          pathOf={pathOf}
          onOpen={(id) => void open(id)}
          onOpenFile={(id) => void showFile(id)}
          onClose={() => setPalette(false)}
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
