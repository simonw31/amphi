import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Guard, Safe } from "./Guard";
import { setLinkPages } from "./pageLinks";
import { RecorderBar, TranscriptPanel } from "./Recorder";
import { playRecording, useRecorder } from "./recordingStore";
import { call, isNative, type FileMeta, type Page, type PageMeta } from "./bridge";
import { PageEditor, type EditorHandle } from "./PageEditor";
import { Palette } from "./Palette";
import { Sidebar } from "./Sidebar";
import { WELCOME_TITLE, welcomeBlocks } from "./welcome";
import { finishWelcome, markStep, useOnboarding } from "./onboardingStore";
import { Welcome } from "./Onboarding";
import { AIPanel } from "./AIPanel";
import { SidePicker } from "./SidePicker";
import { NewPagePicker, templatePage, type PickerChoice } from "./NewPagePicker";
import { StreakBurst } from "./StreakUI";
import { playSound } from "./sounds";
import { useWorkingPages } from "./working";
import { Sparkles } from "lucide-react";
import { currentEngine, ENGINE_LABEL, getAutoTranscribe, setAutoTranscribe, setEngine, useJobs } from "./ai";
import type { StoredQuiz } from "./Quiz";
import { ContextMenu, useMenuOpen } from "./ContextMenu";
import { useOverlayFocus } from "./overlayFocus";
import { lazyNow } from "./lazyNow";
import { addTask, flushNotes } from "./notesSync";
import { datedTask } from "./dates";
import { applySettings, DEFAULT_SETTINGS, type UiSettings } from "./settingsCore";
import type { ExportFormat } from "./ExportDialog";
import { TopBar, type View } from "./TopBar";
import { readSideWidth, SidePane, type Side } from "./SidePane";
import { FolderHeader } from "./FolderHeader";
import { RenameDialog } from "./RenameDialog";
import { attachmentsHeader } from "./Attachments";
import { moreMenuItems, paletteActions } from "./paletteActions";
import { useProduce } from "./useProduce";
import { useLecture } from "./useLecture";
import { useFileActions } from "./useFileActions";
import { useBrowserShortcuts, useNativeEvents } from "./useNativeEvents";
import { useBoot } from "./useBoot";
import { useDarkMode } from "./useDarkMode";

// Écrans secondaires : chargés seulement quand on les ouvre.
const QuizPlayer = lazyNow(() => import("./Quiz").then((m) => ({ default: m.QuizPlayer })));
const Review = lazyNow(() => import("./Review").then((m) => ({ default: m.Review })));
const Tasks = lazyNow(() => import("./Tasks").then((m) => ({ default: m.Tasks })));
const Explorer = lazyNow(() => import("./Explorer").then((m) => ({ default: m.Explorer })));
const BoardView = lazyNow(() => import("./BoardView").then((m) => ({ default: m.BoardView })));
const FileView = lazyNow(() => import("./FileView").then((m) => ({ default: m.FileView })));
const Home = lazyNow(() => import("./Home").then((m) => ({ default: m.Home })));
const QuickSearch = lazyNow(() => import("./QuickSearch").then((m) => ({ default: m.QuickSearch })));
const Settings = lazyNow(() => import("./Settings").then((m) => ({ default: m.Settings })));
const ExportDialog = lazyNow(() => import("./ExportDialog").then((m) => ({ default: m.ExportDialog })));
const ImportDialog = lazyNow(() => import("./ImportDialog").then((m) => ({ default: m.ImportDialog })));
const OneNoteImport = lazyNow(() => import("./OneNoteImport").then((m) => ({ default: m.OneNoteImport })));
const PageHistory = lazyNow(() => import("./Safety").then((m) => ({ default: m.PageHistory })));
const Trash = lazyNow(() => import("./Safety").then((m) => ({ default: m.Trash })));
const Planning = lazyNow(() => import("./Planning").then((m) => ({ default: m.Planning })));
const AgentsView = lazyNow(() => import("./AgentsView").then((m) => ({ default: m.AgentsView })));

type Toast = { message: string; action?: { label: string; run(): void } };

export function App() {
  const dark = useDarkMode();
  const [pages, setPages] = useState<PageMeta[]>([]);
  const [current, setCurrent] = useState<Page | null>(null);
  const [files, setFiles] = useState<FileMeta[]>([]);
  const [openFile, setOpenFile] = useState<FileMeta | null>(null);
  // Enregistrement du cours : état du micro et panneau de transcription.
  const recorder = useRecorder();
  const [transcriptId, setTranscriptId] = useState<string | null>(null);
  const [side, setSide] = useState<Side | null>(null);
  const [sideWidth, setSideWidth] = useState(readSideWidth);
  const [paletteMode, setPaletteMode] = useState<"open" | "side">("open");
  const [quickSearch, setQuickSearch] = useState<{ initial?: string } | null>(null);
  const [settings, setSettings] = useState<UiSettings>(DEFAULT_SETTINGS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [oneNote, setOneNote] = useState(false);
  // Vue « Mise en page » : retenue sur ce Mac d'une session à l'autre.
  const [sheet, setSheetState] = useState(() => {
    try {
      return localStorage.getItem("amphi-sheet") === "1";
    } catch {
      return false;
    }
  });
  const setSheet = useCallback((on: boolean) => {
    setSheetState(on);
    try {
      localStorage.setItem("amphi-sheet", on ? "1" : "0");
    } catch {
      // Stockage indisponible : le choix vaut pour cette session.
    }
  }, []);
  const [exporting, setExporting] = useState<ExportFormat | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [moreMenu, setMoreMenu] = useState<{ x: number; y: number } | null>(null);
  const [editorRev, setEditorRev] = useState(0);
  const sideEditorRef = useRef<EditorHandle>(null);
  const [view, setView] = useState<View>("page");
  const viewRef = useRef<View>("page");
  viewRef.current = view;
  const sideRef = useRef<Side | null>(null);
  sideRef.current = side;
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
  const workingPages = useWorkingPages();
  // Panneau Assistant : il s'ouvre dès qu'une demande d'IA arrive sur la page ouverte.
  const [aiOpen, setAiOpen] = useState(false);
  const seenJobs = useRef(new Set<string>());
  useEffect(() => {
    const fresh = jobs.filter((j) => j.kind === "block" && !seenJobs.current.has(j.id));
    fresh.forEach((j) => seenJobs.current.add(j.id));
    if (fresh.some((j) => j.pageId === currentRef.current?.id)) setAiOpen(true);
  }, [jobs]);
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

  // Page dont on a demandé les fichiers en dernier : une réponse en retard ne remplace pas la bonne liste.
  const filesOf = useRef<string | undefined>(undefined);
  const refreshFiles = useCallback(async (pageId?: string) => {
    const id = pageId ?? currentRef.current?.id;
    filesOf.current = id;
    const list = id ? await call<FileMeta[]>("listFiles", { pageId: id }) : [];
    if (filesOf.current === id) setFiles(list);
  }, []);

  const refreshCounts = useCallback(async () => {
    const stats = await call<{ due: number }>("cardStats");
    setDueCount(stats?.due ?? 0);
    const tasks = await call<{ checked: boolean }[]>("allTasks");
    setOpenTasks((tasks ?? []).filter((t) => !t.checked).length);
  }, []);
  // Un enregistrement raté a fini par passer, même si la page n'est plus à l'écran.
  useEffect(() => {
    const onSaved = () => setSaving((s) => (s === "error" ? "saved" : s));
    window.addEventListener("amphi:saved", onSaved);
    return () => window.removeEventListener("amphi:saved", onSaved);
  }, []);
  // Une tâche cochée ou ajoutée, où que ce soit : le compteur de la barre latérale suit.
  useEffect(() => {
    const onTasks = () => void refreshCounts();
    window.addEventListener("amphi-tasks-changed", onTasks);
    return () => window.removeEventListener("amphi-tasks-changed", onTasks);
  }, [refreshCounts]);

  // Une page modifiée hors de l'éditeur (par un agent, ou une annulation) : on recharge la page ouverte.
  const reloadPages = useCallback(async (ids: string[]) => {
    const id = currentRef.current?.id;
    if (id && ids.includes(id)) {
      const fresh = await call<Page | null>("getPage", { id });
      if (fresh && currentRef.current?.id === id) {
        setCurrent(fresh);
        setEditorRev((r) => r + 1);
      }
    }
    // Même chose pour la page ouverte à droite.
    const beside = sideRef.current;
    if (beside?.kind === "page" && ids.includes(beside.page.id)) {
      const fresh = await call<Page | null>("getPage", { id: beside.page.id });
      if (fresh) setSide((s) => (s?.kind === "page" && s.page.id === fresh.id ? { ...s, page: fresh, rev: (s.rev ?? 0) + 1 } : s));
    }
  }, []);
  useEffect(() => {
    const onEdited = (event: Event) => void reloadPages((event as CustomEvent<string[]>).detail ?? []);
    window.addEventListener("amphi:pages-edited", onEdited);
    return () => window.removeEventListener("amphi:pages-edited", onEdited);
  }, [reloadPages]);
  /** « Réessayer » après une erreur d'affichage : les pages ouvertes repartent de ce qui est enregistré. */
  const reloadOpen = useCallback(async () => {
    await flushNotes();
    await reloadPages([currentRef.current?.id, sideRef.current?.kind === "page" ? sideRef.current.page.id : undefined].filter((id) => id !== undefined));
  }, [reloadPages]);

  // Numéro de la dernière navigation : si l'on clique vite, seule la dernière demande s'affiche.
  const trip = useRef(0);
  // Enregistrement lancé en quittant la page, à attendre avant de la relire.
  const leaving = useRef<Promise<unknown>>(Promise.resolve());

  /**
   * Change d'écran. L'éditeur est démonté quand on quitte la page : au retour, on relit la page enregistrée.
   * (Remonté avec le contenu lu à l'ouverture, il effaçait à la frappe suivante tout ce qui avait été écrit entre-temps.)
   */
  const goTo = useCallback(async (next: View) => {
    const from = viewRef.current;
    const ticket = ++trip.current;
    if (from === next) return;
    if (from === "page") leaving.current = flushNotes();
    const id = currentRef.current?.id;
    if (next === "page" && id) {
      await leaving.current;
      const fresh = await call<Page | null>("getPage", { id });
      if (ticket !== trip.current) return;
      setCurrent(fresh);
    }
    viewRef.current = next;
    setView(next);
  }, []);
  const toggleTo = useCallback((v: View) => goTo(viewRef.current === v ? "page" : v), [goTo]);

  const open = useCallback(
    async (id: string, fromHistory = false) => {
      const ticket = ++trip.current;
      await leaving.current;
      await flushNotes();
      const page = await call<Page | null>("getPage", { id });
      if (!page || ticket !== trip.current) return;
      const previous = currentRef.current?.id;
      if (!fromHistory && previous && previous !== id) {
        history.current.back.push(previous);
        history.current.forward = [];
      }
      // Jamais la même page des deux côtés : chaque éditeur effacerait ce que l'autre écrit.
      if (sideRef.current?.kind === "page" && sideRef.current.page.id === id) setSide(null);
      setCurrent(page);
      viewRef.current = "page";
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
    setOpenFile(meta);
    await goTo("file");
  }, [goTo]);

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

  // « Nouvelle page » : le sélecteur (notes, tableau blanc, feuilles, dossier, modèles, import).
  const [picker, setPicker] = useState<{ parentId: string | null } | null>(null);
  const [sidePicker, setSidePicker] = useState(false);
  const askCreate = useCallback((parentId: string | null) => setPicker({ parentId }), []);
  const createFrom = useCallback(
    async (parentId: string | null, choice: PickerChoice) => {
      setPicker(null);
      if (choice.kind === "folder") return create(parentId, true);
      if (choice.kind === "import") return setImporting(true);
      const template = choice.kind === "template" ? templatePage(choice.template) : null;
      const page = await call<Page>("createPage", {
        parentId,
        title: template?.title ?? "",
        icon: template?.icon ?? "",
        content: template ? JSON.stringify(template.blocks) : "",
        view: choice.kind === "board" ? "board" : "doc",
      });
      if (choice.kind === "sheet" || choice.kind === "doc") {
        setSheetState(choice.kind === "sheet");
        try {
          localStorage.setItem("amphi-sheet", choice.kind === "sheet" ? "1" : "0");
        } catch {
          // Stockage indisponible.
        }
      }
      if (parentId) setExpanded((set) => new Set(set).add(parentId));
      await refresh();
      await open(page.id);
    },
    [create, open, refresh],
  );

  /** La page affichée vient de partir à la corbeille : on ouvre sa page parente, sans quitter l'écran où l'on est. */
  const leaveDeleted = useCallback(
    async (list: PageMeta[], parentId: string | null | undefined) => {
      const id = currentRef.current?.id;
      if (!id || list.some((p) => p.id === id)) return;
      const fallback = list.find((p) => p.id === parentId) ?? list[0];
      if (!fallback) return setCurrent(null);
      if (viewRef.current === "page" || viewRef.current === "file") return open(fallback.id, true);
      setCurrent(await call<Page | null>("getPage", { id: fallback.id }));
    },
    [open],
  );

  // La page (ou le document) de droite n'existe plus : le volet se ferme, on n'écrit pas dans une page supprimée.
  useEffect(() => {
    if (ready && side?.kind === "page" && !pages.some((p) => p.id === side.page.id)) setSide(null);
  }, [ready, pages, side]);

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
      await leaveDeleted(await refresh(), page?.parentId);
    },
    [pages, refresh, leaveDeleted],
  );

  // Glisser vers la corbeille : pas de question (comme dans le Finder), mais « Annuler » pendant quelques secondes.
  const trashDrop = useCallback(
    async (ids: string[]) => {
      const all = pagesRef.current;
      const pageIds = ids.filter((id) => all.some((p) => p.id === id));
      // Une sous-page dont le dossier part aussi suit son dossier.
      const inside = (id: string): boolean => {
        const parent = all.find((p) => p.id === id)?.parentId;
        return Boolean(parent && (pageIds.includes(parent) || inside(parent)));
      };
      const topPages = pageIds.filter((id) => !inside(id));
      const fileIds = ids.filter((id) => !pageIds.includes(id));
      const files = (await Promise.all(fileIds.map((id) => call<FileMeta | null>("getFile", { id }).catch(() => null)))).filter((f): f is FileMeta => Boolean(f));
      if (!topPages.length && !files.length) return;
      for (const id of topPages) await call("deletePage", { id });
      for (const f of files) await call("deleteFile", { id: f.id });
      playSound("apply");
      const list = await refresh();
      await refreshFiles();
      if (sideRef.current?.kind === "file" && fileIds.includes(sideRef.current.file.id)) setSide(null);
      await leaveDeleted(list, all.find((p) => p.id === currentRef.current?.id)?.parentId);
      const names = [...topPages.map((id) => all.find((p) => p.id === id)?.title || "Sans titre"), ...files.map((f) => f.name)];
      flash(names.length === 1 ? `« ${names[0]} » mis à la corbeille` : `${names.length} éléments mis à la corbeille`, {
        label: "Annuler",
        run: async () => {
          for (const id of topPages) await call("restorePage", { id });
          for (const f of files) await call("restoreFile", { id: f.id });
          await refresh();
          await refreshFiles();
          flash(names.length === 1 ? `« ${names[0]} » est revenu` : `${names.length} éléments sont revenus`);
        },
      });
    },
    [refresh, refreshFiles, leaveDeleted, flash],
  );

  const move = useCallback(
    async (id: string, parentId: string | null) => {
      // Jamais dans elle-même ni dans une de ses sous-pages : la branche entière disparaîtrait de la barre latérale.
      for (let at = parentId; at; at = pagesRef.current.find((p) => p.id === at)?.parentId ?? null) if (at === id) return;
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
    async (ids: string[], parentId: string | null) => {
      const pageIds = new Set(pagesRef.current.map((p) => p.id));
      for (const id of ids) {
        if (pageIds.has(id)) await move(id, parentId);
        else if (parentId) await call("moveFile", { id, pageId: parentId });
      }
      await refresh();
      await refreshFiles();
    },
    [move, refresh, refreshFiles],
  );

  const setPageView = useCallback(
    async (id: string, mode: "doc" | "folder") => {
      if (currentRef.current?.id === id && (currentRef.current.view ?? "doc") === mode) return;
      await flushNotes();
      await call("setPageView", { id, view: mode });
      await refresh();
      if (currentRef.current?.id !== id) return;
      // Relue : de retour en document, l'éditeur repart de ce qui vient d'être écrit.
      const fresh = await call<Page | null>("getPage", { id });
      if (fresh && currentRef.current?.id === id) setCurrent(fresh);
    },
    [refresh],
  );

  const renamePage = useCallback(
    async (id: string, title: string, icon?: string) => {
      const page = pagesRef.current.find((p) => p.id === id);
      if (!page) return;
      const next = { title, icon: icon ?? page.icon };
      const beside = sideRef.current?.kind === "page" && sideRef.current.page.id === id;
      const here = currentRef.current?.id === id;
      const editor = beside ? sideEditorRef.current : here && viewRef.current === "page" ? editorRef.current : null;
      if (editor) {
        // Page ouverte dans un éditeur : c'est lui qui enregistre, titre compris. Le curseur ne bouge pas.
        editor.setMeta(next);
        await editor.flush();
        await refresh();
        if (here) setCurrent((p) => (p?.id === id ? { ...p, ...next } : p));
        return;
      }
      await flushNotes();
      await call("renamePage", { id, ...next });
      await refresh();
      // Tableau blanc ouvert : il se recharge avec son nouveau titre.
      const board = (p: Page) => p.view === "board";
      if (here) {
        const fresh = await call<Page | null>("getPage", { id });
        if (fresh && currentRef.current?.id === id) {
          setCurrent(fresh);
          if (board(fresh)) setEditorRev((r) => r + 1);
        }
      } else if (beside) window.dispatchEvent(new CustomEvent("amphi:pages-edited", { detail: [id] }));
    },
    [refresh],
  );

  /** Dernière page de la pile qui existe encore (une page supprimée ne bloque pas le retour). */
  const lastAlive = (stack: string[]) => {
    for (let id = stack.pop(); id; id = stack.pop()) if (id !== currentRef.current?.id && pagesRef.current.some((p) => p.id === id)) return id;
    return null;
  };

  const goBack = useCallback(() => {
    const id = lastAlive(history.current.back);
    if (!id) return;
    if (currentRef.current) history.current.forward.push(currentRef.current.id);
    void open(id, true);
  }, [open]);

  const goForward = useCallback(() => {
    const id = lastAlive(history.current.forward);
    if (!id) return;
    if (currentRef.current) history.current.back.push(currentRef.current.id);
    void open(id, true);
  }, [open]);

  const requestPhoto = useCallback(() => call("requestPhoto"), []);

  const { importFiles, dropFiles, deleteItems, renameItem, importResults, convertFile } = useFileActions({
    currentRef,
    editorRef,
    refresh,
    refreshFiles,
    open,
    renamePage,
    setExpanded,
    onFilesDeleted: (ids) => {
      if (sideRef.current?.kind === "file" && ids.includes(sideRef.current.file.id)) setSide(null);
    },
    flash,
  });

  // --- Production avec l'IA ----------------------------------------------------

  const loadQuizzes = useCallback(async (pageId: string) => {
    const list = await call<StoredQuiz[]>("listQuizzes", { pageId });
    if (!currentRef.current || currentRef.current.id === pageId) setQuizzes(list);
  }, []);

  useEffect(() => {
    if (current?.id) void loadQuizzes(current.id);
  }, [current?.id, loadQuizzes]);

  const showReview = useCallback(() => void goTo("review"), [goTo]);
  const showHome = useCallback(() => void goTo("home"), [goTo]);
  const { runPageTask, runFileTask, slidesToNotes } = useProduce({
    currentRef,
    pagesRef,
    editorRef,
    flash,
    open,
    refresh,
    refreshCounts,
    loadQuizzes,
    setExpanded,
    setPlaying,
    onReview: showReview,
  });

  // Fenêtres ouvertes au clavier en pleine frappe : chargées d'avance, les premières lettres ne se perdent pas.
  useEffect(() => {
    if (!ready) return;
    const timer = window.setTimeout(() => {
      for (const screen of [QuickSearch, Tasks, Settings, PageHistory]) screen.preload();
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [ready]);

  useBoot({ ready, currentId: current?.id ?? null, expanded, sidebar, refresh, open, refreshCounts, setSettings, setExpanded, setSidebar, onHome: showHome, setReady });

  useEffect(() => {
    void refreshCounts();
  }, [view, refreshCounts]);

  // Passage en clair ou en sombre (au coucher du soleil par exemple) : la couleur d'accent suit.
  useEffect(() => {
    if (ready) applySettings(settings);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dark]);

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
  const blockJobs = jobs.filter((j) => j.kind === "block" && j.pageId === current?.id).length;

  const openSide = useCallback(async (target: { pageId?: string; fileId?: string; page?: number }) => {
    if (target.fileId) {
      const file = await call<FileMeta | null>("getFile", { id: target.fileId });
      // `at` change à chaque fois : recliquer sur « p. 12 » ramène à la page 12 même si le PDF est déjà ouvert.
      if (file) setSide({ kind: "file", file, page: target.page, at: Date.now() });
      else flash("Ce document n'est plus rangé dans Amphi.");
      return;
    }
    if (!target.pageId) return;
    if (target.pageId === currentRef.current?.id) return flash("Cette page est déjà ouverte à gauche.");
    await flushNotes();
    const page = await call<Page | null>("getPage", { id: target.pageId });
    // Entre-temps, cette page a pu s'ouvrir à gauche.
    if (page && page.id !== currentRef.current?.id) setSide({ kind: "page", page });
  }, [flash]);

  // Liens « 📄 document · p. 12 » des notes : ouvrir le document à côté, à la bonne page.
  const openSideRef = useRef(openSide);
  openSideRef.current = openSide;
  useEffect(() => {
    const onOpenFile = (e: Event) => {
      const { fileId, page } = (e as CustomEvent<{ fileId: string; page?: number }>).detail;
      void openSideRef.current({ fileId, page });
    };
    window.addEventListener("amphi-open-file", onOpenFile);
    return () => window.removeEventListener("amphi-open-file", onOpenFile);
  }, []);

  /** « Citer dans mes notes » : le passage sélectionné dans le document de droite (ou sa page) arrive au curseur, à gauche. */
  const citeFile = useCallback(
    async (file: FileMeta) => {
      if (!editorRef.current || view !== "page") return flash("Ouvre une page de notes à gauche pour y citer ce document.");
      const anchor = await call<{ page?: number; selection?: string } | null>("pdfAnchor").catch(() => null);
      const page = file.ext.toLowerCase() === "pdf" ? anchor?.page ?? 0 : 0;
      editorRef.current.insertFileRef({ fileId: file.id, name: file.name, page, quote: anchor?.selection });
      playSound("apply");
      flash(anchor?.selection ? `Passage cité${page ? `, page ${page}` : ""}` : `Lien vers ${file.name}${page ? `, page ${page}` : ""} ajouté`);
    },
    [view, flash],
  );

  const doExport = useCallback(
    async (format: ExportFormat) => {
      if (!currentRef.current) return flash("Ouvre une page à exporter.");
      markStep("share");
      await flushNotes();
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

  const { recordings, setRecordings, completeFromLecture, toggleRecording } = useLecture({
    currentId: current?.id,
    recorderState: recorder.state,
    currentRef,
    editorRef,
    open,
    flash,
  });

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

  /** Une seule petite fenêtre de choix à la fois : la palette, « Nouvelle page » et « Ouvrir à côté » se remplacent. */
  const closePickers = useCallback(() => {
    setPalette(false);
    setPicker(null);
    setSidePicker(false);
  }, []);

  const commands = useMemo<Record<string, () => void>>(
    () => ({
      newPage: () => (closePickers(), askCreate(null)),
      newSubpage: () => (closePickers(), askCreate(currentRef.current?.id ?? null)),
      newFolder: () => create(currentRef.current?.view === "folder" ? currentRef.current.id : currentRef.current?.parentId ?? null, true),
      importFiles: () => void importFiles(),
      palette: () => (setPicker(null), setSidePicker(false), setPalette((o) => !o)),
      deletePage: () => currentRef.current && remove(currentRef.current.id),
      toggleSidebar: () => setSidebar((s) => !s),
      focusMode: () => setFocusMode((f) => !f),
      drawMath: () => {
        if (!editorRef.current) return flash("Ouvre une page pour y écrire une formule.");
        editorRef.current.drawMath();
      },
      toggleSheet: () => setSheetState((on) => {
        try {
          localStorage.setItem("amphi-sheet", on ? "0" : "1");
        } catch {
          // Stockage indisponible.
        }
        return !on;
      }),
      toggleView: () =>
        currentRef.current && currentRef.current.view !== "board" && setPageView(currentRef.current.id, currentRef.current.view === "folder" ? "doc" : "folder"),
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
      review: () => void toggleTo("review"),
      tasks: () => void toggleTo("tasks"),
      openQuiz: openLatestQuiz,
      quickSearch: () => setQuickSearch({}),
      importAsPage: () => setImporting(true),
      importOneNote: () => setOneNote(true),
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
      newTask: () => {
        void goTo("tasks");
        // Déjà sur l'écran Tâches : le curseur revient quand même dans « Nouvelle tâche ».
        window.dispatchEvent(new CustomEvent("amphi-new-task"));
      },
      openSide: () => (closePickers(), setSidePicker(true)),
      closeSide: () => setSide(null),
      home: () => void toggleTo("home"),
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
      history: () => currentRef.current && void flushNotes().then(() => setHistoryOpen(true)),
      trash: () => void goTo("trash"),
      planning: () => void toggleTo("planning"),
      agents: () => void toggleTo("agents"),
    }),
    [create, importFiles, remove, setPageView, goTo, toggleTo, askCreate, closePickers, goBack, goForward, runPageTask, slidesToNotes, openLatestQuiz, flash, rework, doExport],
  );

  useNativeEvents({ commands, view, currentRef, editorRef, goTo, create, open, refresh, showFile, setPageView, flash });
  useBrowserShortcuts(commands, requestPhoto);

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

  const actions = paletteActions(commands, {
    side: Boolean(side),
    folder: isFolderView,
    focusMode,
    flash,
    onHome: () => void goTo("home"),
    onReview: () => void goTo("review"),
    onTasks: () => void goTo("tasks"),
    onRecord: () => void toggleRecording(),
    onPhoto: () => void requestPhoto(),
  });

  const showSidebar = sidebar && !focusMode;
  const currentPageJobs = pageJobs.filter((j) => j.pageId === current?.id);
  const onboarding = useOnboarding();
  const welcome = onboarding.loaded && !onboarding.welcomed;
  const menuOpen = useMenuOpen();
  // Fenêtres ouvertes par-dessus la page : le clavier va dedans, puis revient dans la note.
  const overlay =
    palette || pageMenu || Boolean(playing) || Boolean(renaming) || Boolean(quickSearch) || settingsOpen || importing || oneNote || Boolean(exporting) || historyOpen ||
    Boolean(picker) || sidePicker || welcome;
  useOverlayFocus(overlay || Boolean(moreMenu));
  // L'aperçu natif (PDF…) est posé au-dessus de l'interface : il se masque sous une fenêtre ou un menu.
  const covered = overlay || menuOpen;

  const attachments = attachmentsHeader({
    recordings,
    files,
    folder: isFolderView,
    onRecording: setTranscriptId,
    // Un PDF rangé sur la page s'ouvre à côté des notes ; les autres fichiers en grand.
    onFile: (f) => (f.ext.toLowerCase() === "pdf" && !isFolderView ? void openSide({ fileId: f.id }) : void showFile(f)),
    onShowAll: () => current && setPageView(current.id, "folder"),
  });

  const editor = current && (
    <Guard label="Cette page" key={`guard-${current.id}:${editorRev}`} onRetry={reloadOpen}>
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
      sheet={sheet}
      aiPanel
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
          busyPages={new Set([...jobs.filter((j) => j.status === "running" && j.pageId).map((j) => j.pageId!), ...workingPages])}
          onToggle={(id) =>
            setExpanded((set) => {
              const next = new Set(set);
              if (next.has(id)) next.delete(id);
              else next.add(id);
              return next;
            })
          }
          onOpen={(id) => void open(id)}
          onCreate={(parentId, folder) => (folder ? void create(parentId, true) : askCreate(parentId))}
          onDelete={(id) => void remove(id)}
          onTrashDrop={(ids) => void trashDrop(ids)}
          onRename={(id) => setRenaming(pages.find((p) => p.id === id) ?? null)}
          onMove={(id, parentId) => void move(id, parentId)}
          onMoveItems={(ids, parentId) => void moveItems(ids, parentId)}
          onSetView={(id, mode) => void setPageView(id, mode)}
          onSearch={() => setPalette(true)}
          onPhoto={() => void requestPhoto()}
          onTasks={() => void goTo("tasks")}
          onReview={() => void goTo("review")}
          onHome={() => void goTo("home")}
          onPlanning={() => void goTo("planning")}
          onAgents={() => void goTo("agents")}
          onTrash={() => void goTo("trash")}
          onOpenSide={(id) => void openSide({ pageId: id })}
          onSettings={() => setSettingsOpen(true)}
        />
      )}
      <main className="main">
        <TopBar
          view={view}
          current={current}
          isFolderView={isFolderView}
          breadcrumbs={breadcrumbs}
          openFile={openFile}
          showSidebar={showSidebar}
          canBack={history.current.back.length > 0}
          canForward={history.current.forward.length > 0}
          jobs={currentPageJobs}
          now={now}
          saving={saving}
          quizzes={quizzes}
          pageMenu={pageMenu}
          recording={recorder.state !== "idle"}
          onShowSidebar={() => setSidebar(true)}
          onBack={goBack}
          onForward={goForward}
          onOpenPage={(id) => void open(id)}
          onLeaveScreen={() => void goTo("page")}
          onSetPageView={setPageView}
          sheet={sheet}
          onSheet={setSheet}
          onSplit={() => setSidePicker(true)}
          onOpenQuiz={openLatestQuiz}
          onPageMenu={setPageMenu}
          onRework={rework}
          onPageTask={(task) => void runPageTask(task)}
          onSlides={slidesToNotes}
          onShare={() => void doExport("google")}
          onMore={(r) => setMoreMenu({ x: r.right - 240, y: r.bottom + 6 })}
          onRecord={() => void toggleRecording()}
          onPhoto={() => void requestPhoto()}
        />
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
            <Safe onRetry={reloadOpen}>
            {view === "home" && (
              <Home
                pages={pages}
                running={running}
                onOpenPage={(id) => void open(id)}
                onOpenTasks={() => void goTo("tasks")}
                onOpenReview={() => void goTo("review")}
                onQuickSearch={() => setQuickSearch({})}
                onNewPage={() => askCreate(null)}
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
            {view === "trash" && <Trash onRestored={refresh} onOpenPage={(id) => void open(id)} />}
            {view === "tasks" && <Tasks onOpenPage={(id) => void open(id)} pages={pages} />}
            {view === "review" && <Review onDone={() => void goTo("page")} onOpenPage={(id) => void open(id)} />}
            {view === "file" && openFile && (
              <FileView
                file={openFile}
                covered={covered}
                onClose={() => void goTo("page")}
                onSide={() => {
                  setSide({ kind: "file", file: openFile });
                  void goTo("page");
                  if (current?.view === "folder") void setPageView(current.id, "doc");
                }}
                onTask={(task) => void runFileTask(openFile, task)}
              />
            )}
            {view === "page" &&
              current &&
              (isFolderView && currentMeta ? (
                <div className="folder-page">
                  <FolderHeader key={current.id} page={currentMeta} onChange={(title, icon) => void renamePage(current.id, title, icon)} />
                  <Explorer
                    folder={currentMeta}
                    pages={pages}
                    files={files}
                    onOpenPage={(id) => void open(id)}
                    onOpenFile={(f) => void showFile(f)}
                    onCreate={(kind) => (kind === "folder" ? void create(current.id, true) : askCreate(current.id))}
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
              ) : current.view === "board" ? (
                <Suspense fallback={<div className="board" />}>
                  <BoardView key={`board-${current.id}:${editorRev}`} page={current} dark={dark} onSaving={setSaving} onMetaChange={onMetaChange} />
                </Suspense>
              ) : (
                editor
              ))}
            {view === "page" && !current && ready && (
              <div className="empty">
                <p>Aucune page.</p>
                <button className="primary" onClick={() => askCreate(null)}>
                  Créer une page
                </button>
              </div>
            )}
            </Safe>
          </div>
          {side && (
            <SidePane
              side={side}
              pages={pages}
              dark={dark}
              covered={covered}
              prediction={settings.prediction === "amphi"}
              editorRef={sideEditorRef}
              onResize={setSideWidth}
              onClose={() => setSide(null)}
              onRetry={reloadOpen}
              onOpenFull={(id) => {
                setSide(null);
                void open(id);
              }}
              onFileTask={(file, task) => void runFileTask(file, task)}
              onMetaChange={onMetaChange}
              onToast={flash}
              onCite={(file) => void citeFile(file)}
            />
          )}
          {view === "page" && current && !isFolderView && current.view !== "board" && (aiOpen ? (
            <AIPanel
              pageId={current.id}
              onApply={(job, how) => editorRef.current?.applyJob(job, how)}
              onApplyAll={() => editorRef.current?.acceptAll()}
              onAsk={(text, blockIds) => editorRef.current?.askAI(text, blockIds) ?? false}
              onReveal={(ids) => editorRef.current?.revealBlocks(ids)}
              onClose={() => setAiOpen(false)}
            />
          ) : (
            blockJobs > 0 && (
              <button className="aip-reopen" onClick={() => setAiOpen(true)}>
                <Sparkles size={13} aria-hidden /> Assistant · {blockJobs}
              </button>
            )
          ))}
        </div>
      </main>
      <StreakBurst />
      {sidePicker && (
        <SidePicker
          pages={pages}
          currentId={current?.id ?? null}
          onClose={() => setSidePicker(false)}
          onPickFile={(f) => {
            setSidePicker(false);
            void openSide({ fileId: f.id });
          }}
          onPickPage={(p) => {
            setSidePicker(false);
            void openSide({ pageId: p.id });
          }}
        />
      )}
      {picker && (
        <NewPagePicker
          where={picker.parentId ? pages.find((p) => p.id === picker.parentId)?.title || "Sans titre" : null}
          onPick={(choice) => void createFrom(picker.parentId, choice)}
          onClose={() => setPicker(null)}
        />
      )}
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
            try {
              await addTask(datedTask(text));
              flash("Tâche ajoutée", { label: "Voir", run: () => void goTo("tasks") });
            } catch {
              flash(`La tâche « ${text} » n'a pas pu être ajoutée.`);
            }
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
      {oneNote && (
        <OneNoteImport
          pages={pages}
          onClose={() => setOneNote(false)}
          onDone={(openId) => {
            setOneNote(false);
            void refresh().then(() => openId && void open(openId));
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
        <ContextMenu x={moreMenu.x} y={moreMenu.y} onClose={() => setMoreMenu(null)} items={moreMenuItems(commands, { folder: isFolderView, focusMode })} />
      )}
      {welcome && <Welcome onDone={(courses) => void completeWelcome(courses)} />}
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
