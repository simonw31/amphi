import "./home.css";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type JSX, type ReactNode } from "react";
import {
  Bot,
  CalendarClock,
  CalendarDays,
  EyeOff,
  FilePlus,
  FileText,
  Folder,
  GripVertical,
  History,
  Layers,
  ListChecks,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  SkipForward,
  Shapes,
  SlidersHorizontal,
  StickyNote,
  Timer,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { call, type PageMeta } from "./bridge";
import { DAY, datedTask, dueDate, startOfDay, useToday } from "./dates";
import { composing } from "./keys";
import { addTask, setTaskChecked } from "./notesSync";
import { registerFlusher } from "./PageEditor";
import { StreakChip } from "./StreakUI";
import { useDetections } from "./detectStore";
import "./detections.css";

type HomeProps = {
  pages: PageMeta[];
  running: number;
  onOpenPage(id: string): void;
  onOpenTasks(): void;
  onOpenReview(): void;
  onQuickSearch(): void;
  onNewPage(): void;
};

type WidgetId = "tasks" | "review" | "recent" | "exams" | "focus" | "scratch" | "shortcuts" | "agents";
type Size = 1 | 2;
type Layout = { order: WidgetId[]; hidden: WidgetId[]; sizes: Partial<Record<WidgetId, Size>> };

const WIDGETS: { id: WidgetId; title: string; icon: LucideIcon; size: Size }[] = [
  { id: "tasks", title: "Tâches du jour", icon: ListChecks, size: 2 },
  { id: "review", title: "À réviser", icon: Layers, size: 1 },
  { id: "recent", title: "Pages récentes", icon: History, size: 1 },
  { id: "exams", title: "Examens", icon: CalendarClock, size: 1 },
  { id: "focus", title: "Concentration", icon: Timer, size: 1 },
  { id: "scratch", title: "Note rapide", icon: StickyNote, size: 1 },
  { id: "shortcuts", title: "Raccourcis", icon: Zap, size: 1 },
  { id: "agents", title: "Agents IA", icon: Bot, size: 1 },
];

const IDS = WIDGETS.map((w) => w.id);
const widget = (id: WidgetId) => WIDGETS.find((w) => w.id === id)!;
const sizeOf = (layout: Layout, id: WidgetId): Size => layout.sizes[id] ?? widget(id).size;
const DEFAULT_LAYOUT: Layout = { order: IDS, hidden: [], sizes: {} };

/** Relit la disposition enregistrée en ignorant les widgets inconnus et en ajoutant les nouveaux. */
function parseLayout(raw: string | null): Layout {
  try {
    const data = JSON.parse(raw ?? "");
    const known = (list: unknown): WidgetId[] => (Array.isArray(list) ? list.filter((id): id is WidgetId => IDS.includes(id)) : []);
    const order = [...new Set(known(data.order))];
    const sizes: Layout["sizes"] = {};
    for (const id of IDS) if (data.sizes?.[id] === 1 || data.sizes?.[id] === 2) sizes[id] = data.sizes[id];
    return { order: [...order, ...IDS.filter((id) => !order.includes(id))], hidden: known(data.hidden), sizes };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

const daysFrom = (date: Date, today = startOfDay()) => Math.round((startOfDay(date).getTime() - today.getTime()) / DAY);
const shortDate = (d: Date) => d.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" });
const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? "s" : ""}`;

function greeting(hour: number) {
  if (hour >= 5 && hour < 12) return "Bonjour";
  if (hour >= 12 && hour < 18) return "Bon après-midi";
  return "Bonsoir";
}

// ---------------------------------------------------------------------------
// Page d'accueil
// ---------------------------------------------------------------------------

export function Home(props: HomeProps): JSX.Element {
  const [layout, setLayout] = useState<Layout | null>(null);
  const [editing, setEditing] = useState(false);
  const [dragId, setDragId] = useState<WidgetId | null>(null);
  const [overId, setOverId] = useState<WidgetId | null>(null);
  const [focusHandle, setFocusHandle] = useState<WidgetId | null>(null);
  const [announce, setAnnounce] = useState("");
  const gridRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    call<string | null>("getPref", { key: "home.layout" }).then((raw) => setLayout(parseLayout(raw)));
  }, []);

  const update = useCallback((change: (l: Layout) => Layout) => {
    setLayout((current) => {
      const next = change(current ?? DEFAULT_LAYOUT);
      void call("setPref", { key: "home.layout", value: JSON.stringify(next) });
      return next;
    });
  }, []);

  // Déplacer un widget dans le DOM lui fait perdre le focus : on le rend à la poignée.
  useEffect(() => {
    if (!focusHandle) return;
    gridRef.current?.querySelector<HTMLElement>(`[data-handle="${focusHandle}"]`)?.focus();
    setFocusHandle(null);
  }, [focusHandle, layout]);

  const visible = layout ? layout.order.filter((id) => !layout.hidden.includes(id)) : [];
  const hidden = layout ? layout.order.filter((id) => layout.hidden.includes(id)) : [];

  const moveTo = (id: WidgetId, target: WidgetId) => {
    if (id === target) return;
    update((l) => {
      const index = l.order.indexOf(target);
      const order = l.order.filter((x) => x !== id);
      order.splice(index, 0, id);
      return { ...l, order };
    });
  };

  const step = (id: WidgetId, delta: number) => {
    const target = visible[visible.indexOf(id) + delta];
    if (!target) return;
    moveTo(id, target);
    setFocusHandle(id);
    setAnnounce(`${widget(id).title} : position ${visible.indexOf(id) + delta + 1} sur ${visible.length}`);
  };

  const hide = (id: WidgetId) => update((l) => ({ ...l, hidden: [...l.hidden, id] }));
  const show = (id: WidgetId) => update((l) => ({ ...l, hidden: l.hidden.filter((x) => x !== id), order: [...l.order.filter((x) => x !== id), id] }));
  const resize = (id: WidgetId, size: Size) => update((l) => ({ ...l, sizes: { ...l.sizes, [id]: size } }));

  useToday(); // La date et les comptes à rebours changent à minuit.
  const now = new Date();
  const today = now.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });

  const render = (id: WidgetId): { body: ReactNode; action?: ReactNode } => {
    switch (id) {
      case "tasks":
        return { body: <TasksWidget onOpenPage={props.onOpenPage} />, action: <HeadLink onClick={props.onOpenTasks}>Tout voir</HeadLink> };
      case "review":
        return { body: <ReviewWidget onOpenReview={props.onOpenReview} /> };
      case "recent":
        return { body: <RecentWidget pages={props.pages} onOpenPage={props.onOpenPage} /> };
      case "exams":
        return { body: <ExamsWidget /> };
      case "focus":
        return { body: <FocusWidget /> };
      case "scratch":
        return { body: <ScratchWidget /> };
      case "shortcuts":
        return { body: <ShortcutsWidget {...props} /> };
      case "agents":
        return { body: <AgentsWidget running={props.running} /> };
    }
  };

  return (
    <div className="home">
      <header className="home-head">
        <div>
          <h1 className="home-title">{greeting(now.getHours())}</h1>
          <p className="home-date">{today.charAt(0).toUpperCase() + today.slice(1)}</p>
        </div>
        <StreakChip />
        {editing ? (
          <button className="primary" onClick={() => setEditing(false)}>
            Terminé
          </button>
        ) : (
          <button className="home-button" onClick={() => setEditing(true)}>
            <SlidersHorizontal size={15} /> Personnaliser
          </button>
        )}
      </header>
      <SmartStrip onOpenTasks={props.onOpenTasks} />

      {editing && <p className="home-hint">Glisse les widgets pour les réordonner, ou utilise les flèches sur la poignée.</p>}

      {layout && (
        <div ref={gridRef} className={`home-grid${editing ? " editing" : ""}`}>
          {visible.map((id, index) => {
            const meta = widget(id);
            const size = sizeOf(layout, id);
            const { body, action } = render(id);
            const Icon = meta.icon;
            return (
              <section
                key={id}
                className={`home-card${size === 2 ? " wide" : ""}${dragId === id ? " dragging" : ""}${overId === id && dragId !== id ? " over" : ""}`}
                aria-labelledby={`home-w-${id}`}
                draggable={editing}
                onDragStart={(e) => {
                  e.dataTransfer.setData("text/plain", id);
                  e.dataTransfer.effectAllowed = "move";
                  setDragId(id);
                }}
                onDragOver={(e) => {
                  if (!dragId) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  if (overId !== id) setOverId(id);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragId) moveTo(dragId, id);
                  setDragId(null);
                  setOverId(null);
                }}
                onDragEnd={() => {
                  setDragId(null);
                  setOverId(null);
                }}
              >
                <header className="home-card-head">
                  {editing && (
                    <button
                      className="home-handle"
                      data-handle={id}
                      aria-label={`Déplacer ${meta.title} (position ${index + 1} sur ${visible.length}, flèches pour déplacer)`}
                      title="Glisser pour déplacer"
                      onKeyDown={(e) => {
                        if (e.key === "ArrowUp" || e.key === "ArrowLeft") (e.preventDefault(), step(id, -1));
                        if (e.key === "ArrowDown" || e.key === "ArrowRight") (e.preventDefault(), step(id, 1));
                      }}
                    >
                      <GripVertical size={15} />
                    </button>
                  )}
                  <Icon size={15} className="home-card-icon" />
                  <h2 id={`home-w-${id}`}>{meta.title}</h2>
                  <span className="home-spacer" />
                  {editing ? (
                    <>
                      <div className="segmented" role="group" aria-label="Largeur">
                        {([1, 2] as const).map((n) => (
                          <button key={n} className={size === n ? "on" : ""} aria-pressed={size === n} onClick={() => resize(id, n)}>
                            {n === 1 ? "1 col." : "2 col."}
                          </button>
                        ))}
                      </div>
                      <button className="icon-button" aria-label={`Masquer ${meta.title}`} title="Masquer" onClick={() => hide(id)}>
                        <EyeOff size={15} />
                      </button>
                    </>
                  ) : (
                    action
                  )}
                </header>
                <div className="home-card-body" inert={editing}>
                  {body}
                </div>
              </section>
            );
          })}
          {visible.length === 0 && !editing && (
            <div className="home-empty">
              Aucun widget affiché.{" "}
              <button className="home-inline" onClick={() => setEditing(true)}>
                Personnaliser
              </button>
            </div>
          )}
        </div>
      )}

      {editing && layout && (
        <section className="home-tray" aria-labelledby="home-tray-title">
          <div className="home-tray-head">
            <h2 id="home-tray-title">Ajouter un widget</h2>
            <button className="home-inline" onClick={() => update(() => DEFAULT_LAYOUT)}>
              Disposition par défaut
            </button>
          </div>
          {hidden.length === 0 ? (
            <p className="home-muted">Tous les widgets sont affichés.</p>
          ) : (
            <div className="home-chips">
              {hidden.map((id) => {
                const { icon: Icon, title } = widget(id);
                return (
                  <button key={id} className="home-chip" onClick={() => show(id)}>
                    <Plus size={14} />
                    <Icon size={15} />
                    {title}
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      <div className="home-sr" aria-live="polite">
        {announce}
      </div>
    </div>
  );
}

function HeadLink({ onClick, children }: { onClick(): void; children: ReactNode }) {
  return (
    <button className="home-link" onClick={onClick}>
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Tâches du jour
// ---------------------------------------------------------------------------

type Task = { pageId: string; pageTitle: string; pageIcon: string; blockId: string; text: string; checked: boolean };

function TasksWidget({ onOpenPage }: { onOpenPage(id: string): void }) {
  const [tasks, setTasks] = useState<Task[] | null>(null);
  // Tâches cochées ou ajoutées ici : on les garde visibles jusqu'au prochain passage.
  const [kept, setKept] = useState<Set<string>>(new Set());
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const today = useToday();

  const load = useCallback(() => call<Task[]>("allTasks").then((list) => setTasks(list ?? [])), []);
  useEffect(() => void load(), [load]);

  const items = useMemo(() => {
    return (tasks ?? [])
      .map((task) => ({ task, date: dueDate(task.text, today) }))
      .filter(({ task, date }) => kept.has(task.blockId) || (!task.checked && date !== null && date.getTime() <= today.getTime()))
      .sort((a, b) => (a.date?.getTime() ?? Infinity) - (b.date?.getTime() ?? Infinity));
  }, [tasks, kept, today]);

  const toggle = async (task: Task) => {
    setKept((s) => new Set(s).add(task.blockId));
    setTasks((list) => list?.map((t) => (t.blockId === task.blockId ? { ...t, checked: !t.checked } : t)) ?? null);
    await setTaskChecked(task, !task.checked);
  };

  const add = async () => {
    const text = draft.trim();
    if (!text || adding) return;
    setAdding(true);
    try {
      const { blockId } = await addTask(datedTask(text));
      setKept((s) => new Set(s).add(blockId));
      setDraft((now) => (now.trim() === text ? "" : now));
      await load();
    } finally {
      setAdding(false);
    }
  };

  const draftDate = draft.trim() ? dueDate(draft) : null;
  const late = items.filter(({ task, date }) => !task.checked && date && daysFrom(date) < 0).length;

  return (
    <div className="home-tasks">
      {tasks && items.length === 0 && <p className="home-muted">Rien de prévu aujourd'hui. Tu es à jour.</p>}
      {late > 0 && <p className="home-late-note">{plural(late, "tâche")} en retard</p>}
      <ul className="home-list">
        {items.map(({ task, date }) => {
          const diff = date ? daysFrom(date) : null;
          const label = diff === null ? "Sans date" : diff < 0 ? shortDate(date!) : diff === 0 ? "Aujourd'hui" : diff === 1 ? "Demain" : shortDate(date!);
          return (
            <li key={task.blockId} className={`home-task${task.checked ? " done" : ""}`}>
              <input type="checkbox" checked={task.checked} onChange={() => void toggle(task)} aria-label={task.text} />
              <button className="home-task-text" onClick={() => onOpenPage(task.pageId)} title={`Ouvrir ${task.pageTitle || "Sans titre"}`}>
                {task.text}
              </button>
              <span className={`home-task-date${diff !== null && diff < 0 && !task.checked ? " late" : ""}`}>{label}</span>
            </li>
          );
        })}
      </ul>
      <div className="home-add">
        <Plus size={15} />
        <input
          value={draft}
          placeholder="Ajouter une tâche…"
          aria-label="Ajouter une tâche"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (composing(e)) return;
            if (e.key === "Enter") {
              e.preventDefault();
              void add();
            } else if (e.key === "Escape") setDraft("");
          }}
        />
        {draftDate && (
          <span className="home-add-date">
            <CalendarDays size={13} />
            {daysFrom(draftDate) === 0 ? "aujourd'hui" : daysFrom(draftDate) === 1 ? "demain" : shortDate(draftDate)}
          </span>
        )}
      </div>
      {draft.trim() && !draftDate && <p className="home-tip">Sans date, elle ira dans la page Tâches. Écris « demain » ou « 12/10 » pour la dater.</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Révision
// ---------------------------------------------------------------------------

function ReviewWidget({ onOpenReview }: { onOpenReview(): void }) {
  const [stats, setStats] = useState<{ total: number; due: number } | null>(null);

  useEffect(() => {
    call<{ total: number; due: number }>("cardStats").then((s) => setStats(s ?? { total: 0, due: 0 }));
  }, []);

  if (!stats) return null;
  if (stats.total === 0)
    return <p className="home-muted">Pas encore de flashcards. Crée-les depuis une page : menu IA › Flashcards de la page.</p>;

  return (
    <div className="home-review">
      <div className="home-stat">
        <span className={`home-big${stats.due ? "" : " calm"}`}>{stats.due}</span>
        <span>{stats.due ? `carte${stats.due > 1 ? "s" : ""} à réviser` : "Rien à réviser"}</span>
      </div>
      <p className="home-muted">sur {plural(stats.total, "flashcard")}</p>
      <div className="home-foot">
        <button className={stats.due ? "primary" : "home-button"} onClick={onOpenReview}>
          <Layers size={15} /> Réviser
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pages récentes
// ---------------------------------------------------------------------------

function ago(timestamp: number) {
  const seconds = timestamp > 1e12 ? timestamp / 1000 : timestamp;
  const diff = Date.now() / 1000 - seconds;
  if (diff < 60) return "à l'instant";
  if (diff < 3600) return `il y a ${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `il y a ${Math.floor(diff / 3600)} h`;
  const days = -daysFrom(new Date(seconds * 1000));
  if (days <= 1) return "hier";
  if (days < 7) return `il y a ${days} jours`;
  return new Date(seconds * 1000).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
}

function RecentWidget({ pages, onOpenPage }: { pages: PageMeta[]; onOpenPage(id: string): void }) {
  const recent = useMemo(() => [...pages].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6), [pages]);

  if (recent.length === 0) return <p className="home-muted">Aucune page pour l'instant.</p>;

  return (
    <ul className="home-list">
      {recent.map((page) => (
        <li key={page.id}>
          <button className="home-row" onClick={() => onOpenPage(page.id)}>
            <span className="home-row-icon">
              {page.icon || (page.view === "folder" ? <Folder size={15} /> : page.view === "board" ? <Shapes size={15} /> : <FileText size={15} />)}
            </span>
            <span className="home-row-title">{page.title || "Sans titre"}</span>
            <span className="home-row-meta">{ago(page.updatedAt)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Compte à rebours des examens
// ---------------------------------------------------------------------------

type Exam = { id: string; name: string; date: string };

const parseDay = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
};

function countdown(diff: number) {
  if (diff < 0) return "passé";
  if (diff === 0) return "aujourd'hui";
  if (diff === 1) return "demain";
  return `dans ${diff} jours`;
}

function ExamsWidget() {
  const [exams, setExams] = useState<Exam[] | null>(null);
  const [name, setName] = useState("");
  const [date, setDate] = useState("");
  const dateRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    call<string | null>("getPref", { key: "home.exams" }).then((raw) => {
      try {
        const list = JSON.parse(raw ?? "[]");
        setExams(Array.isArray(list) ? list.filter((e) => e && typeof e.name === "string" && /^\d{4}-\d{2}-\d{2}$/.test(e.date)) : []);
      } catch {
        setExams([]);
      }
    });
  }, []);

  const save = (list: Exam[]) => {
    setExams(list);
    void call("setPref", { key: "home.exams", value: JSON.stringify(list) });
  };

  const add = () => {
    if (!name.trim() || !exams) return;
    if (!date) return dateRef.current?.focus();
    save([...(exams ?? []), { id: crypto.randomUUID(), name: name.trim(), date }]);
    setName("");
    setDate("");
  };

  const sorted = [...(exams ?? [])].sort((a, b) => a.date.localeCompare(b.date));

  return (
    <div className="home-exams">
      {exams && sorted.length === 0 && <p className="home-muted">Ajoute tes partiels pour voir le temps qu'il te reste.</p>}
      <ul className="home-list">
        {sorted.map((exam) => {
          const day = parseDay(exam.date);
          const diff = daysFrom(day);
          const tone = diff < 0 ? "past" : diff <= 3 ? "soon" : diff <= 10 ? "near" : "far";
          return (
            <li key={exam.id} className={`home-exam ${tone}`}>
              <div className="home-exam-main">
                <span className="home-exam-name">{exam.name}</span>
                <span className="home-exam-day">{day.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })}</span>
              </div>
              <span className="home-exam-left">{countdown(diff)}</span>
              <button className="icon-button home-exam-del" aria-label={`Supprimer ${exam.name}`} title="Supprimer" onClick={() => save(sorted.filter((e) => e.id !== exam.id))}>
                <X size={14} />
              </button>
            </li>
          );
        })}
      </ul>
      <form
        className="home-exam-form"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input className="home-input" value={name} placeholder="Nom de l'examen" aria-label="Nom de l'examen" onChange={(e) => setName(e.target.value)} />
        <input ref={dateRef} className="home-input home-date-input" type="date" value={date} aria-label="Date de l'examen" onChange={(e) => setDate(e.target.value)} />
        <button type="submit" className="icon-button home-exam-add" aria-label="Ajouter l'examen" title="Ajouter" disabled={!name.trim()}>
          <Plus size={16} />
        </button>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Minuteur de concentration (25/5)
// ---------------------------------------------------------------------------

// L'état vit hors du composant : le minuteur continue quand on quitte l'accueil.
type Phase = "focus" | "break";
const DURATION: Record<Phase, number> = { focus: 25 * 60, break: 5 * 60 };
type TimerState = { phase: Phase; running: boolean; endAt: number; left: number; rounds: number; rang: boolean };

let timer: TimerState = { phase: "focus", running: false, endAt: 0, left: DURATION.focus, rounds: 0, rang: false };
let timeout: number | undefined;
const timerListeners = new Set<() => void>();

function setTimer(patch: Partial<TimerState>) {
  timer = { ...timer, ...patch };
  timerListeners.forEach((listener) => listener());
}

const subscribeTimer = (listener: () => void) => {
  timerListeners.add(listener);
  return () => void timerListeners.delete(listener);
};

function notify(title: string, body: string) {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  try {
    new Notification(title, { body, silent: false });
  } catch {
    // notifications indisponibles : l'état visuel suffit
  }
}

function finishPhase(silent = false) {
  window.clearTimeout(timeout);
  const next: Phase = timer.phase === "focus" ? "break" : "focus";
  if (!silent)
    timer.phase === "focus"
      ? notify("Pause bien méritée", "25 minutes de concentration. Souffle 5 minutes.")
      : notify("C'est reparti", "La pause est finie. On relance 25 minutes ?");
  setTimer({ phase: next, running: false, left: DURATION[next], rang: !silent, rounds: timer.phase === "focus" && !silent ? timer.rounds + 1 : timer.rounds });
}

function startTimer() {
  if (typeof Notification !== "undefined" && Notification.permission === "default") void Notification.requestPermission().catch(() => {});
  const endAt = Date.now() + timer.left * 1000;
  setTimer({ running: true, endAt, rang: false });
  window.clearTimeout(timeout);
  timeout = window.setTimeout(() => finishPhase(), timer.left * 1000);
}

function pauseTimer() {
  window.clearTimeout(timeout);
  setTimer({ running: false, left: Math.max(1, Math.round((timer.endAt - Date.now()) / 1000)) });
}

function resetTimer() {
  window.clearTimeout(timeout);
  setTimer({ phase: "focus", running: false, left: DURATION.focus, rang: false });
}

const clock = (seconds: number) => `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;

function FocusWidget() {
  const state = useSyncExternalStore(subscribeTimer, () => timer);
  const [, tick] = useState(0);

  useEffect(() => {
    if (!state.running) return;
    const id = window.setInterval(() => tick((n) => n + 1), 250);
    return () => window.clearInterval(id);
  }, [state.running]);

  const left = state.running ? Math.max(0, Math.ceil((state.endAt - Date.now()) / 1000)) : state.left;
  const total = DURATION[state.phase];
  const progress = 1 - left / total;
  const R = 52;
  const C = 2 * Math.PI * R;
  const idle = !state.running && left === total;

  const message = state.rang
    ? state.phase === "break"
      ? "Session terminée. Prends 5 minutes."
      : "Pause finie. Prêt pour la suite ?"
    : state.phase === "focus"
      ? state.running
        ? "Concentre-toi, le reste attendra."
        : idle
          ? "25 minutes de travail, puis 5 de pause."
          : "En pause."
      : state.running
        ? "Lève-toi, bois un verre d'eau."
        : "Pause de 5 minutes.";

  return (
    <div className={`home-focus ${state.phase}${state.rang ? " rang" : ""}`}>
      <div className="home-ring">
        <svg viewBox="0 0 120 120" width="112" height="112" aria-hidden="true">
          <circle cx="60" cy="60" r={R} className="home-ring-track" />
          <circle
            cx="60"
            cy="60"
            r={R}
            className="home-ring-bar"
            strokeDasharray={C}
            strokeDashoffset={C * (1 - progress)}
            transform="rotate(-90 60 60)"
          />
        </svg>
        <div className="home-ring-label">
          <span className="home-ring-time" role="timer" aria-label={`${state.phase === "focus" ? "Concentration" : "Pause"} : ${clock(left)} restantes`}>
            {clock(left)}
          </span>
          <span className="home-ring-phase">{state.phase === "focus" ? "Travail" : "Pause"}</span>
        </div>
      </div>
      <div className="home-focus-side">
        <p className="home-focus-msg" aria-live="polite">
          {message}
        </p>
        {state.rounds > 0 && <p className="home-muted">{plural(state.rounds, "session")} terminée{state.rounds > 1 ? "s" : ""}</p>}
        <div className="home-focus-buttons">
          {state.running ? (
            <button className="home-button" onClick={pauseTimer}>
              <Pause size={15} /> Pause
            </button>
          ) : (
            <button className="primary" onClick={startTimer}>
              <Play size={15} /> {idle ? "Démarrer" : "Reprendre"}
            </button>
          )}
          <button className="icon-button" aria-label="Réinitialiser" title="Réinitialiser" onClick={resetTimer} disabled={idle && state.phase === "focus"}>
            <RotateCcw size={15} />
          </button>
          <button
            className="icon-button"
            aria-label={state.phase === "focus" ? "Passer à la pause" : "Passer la pause"}
            title={state.phase === "focus" ? "Passer à la pause" : "Passer la pause"}
            onClick={() => finishPhase(true)}
          >
            <SkipForward size={15} />
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Note rapide
// ---------------------------------------------------------------------------

function ScratchWidget() {
  const [text, setText] = useState<string | null>(null);
  const [saved, setSaved] = useState(true);
  const pending = useRef<number | undefined>(undefined);
  const latest = useRef("");

  useEffect(() => {
    call<string | null>("getPref", { key: "home.scratch" }).then((raw) => {
      latest.current = raw ?? "";
      setText(raw ?? "");
    });
    // On enregistre ce qui reste en attente si l'accueil se ferme, ou si l'app se quitte.
    const flush = async () => {
      if (pending.current === undefined) return;
      window.clearTimeout(pending.current);
      pending.current = undefined;
      await call("setPref", { key: "home.scratch", value: latest.current });
      setSaved(true);
    };
    const unregister = registerFlusher(flush);
    return () => {
      unregister();
      void flush();
    };
  }, []);

  const change = (value: string) => {
    setText(value);
    setSaved(false);
    latest.current = value;
    window.clearTimeout(pending.current);
    pending.current = window.setTimeout(async () => {
      pending.current = undefined;
      await call("setPref", { key: "home.scratch", value });
      if (latest.current === value) setSaved(true);
    }, 500);
  };

  if (text === null) return null;

  return (
    <div className="home-scratch">
      <textarea
        value={text}
        placeholder="Une idée, un numéro de salle, une question pour le prof…"
        aria-label="Note rapide"
        onChange={(e) => change(e.target.value)}
      />
      <span className="home-scratch-status" aria-live="polite">
        {text ? (saved ? "Enregistré" : "…") : ""}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Raccourcis et agents
// ---------------------------------------------------------------------------

function ShortcutsWidget(props: HomeProps) {
  const items: { label: string; icon: LucideIcon; hint: string; run(): void }[] = [
    { label: "Nouvelle page", icon: FilePlus, hint: "⌘N", run: props.onNewPage },
    { label: "Recherche rapide", icon: Search, hint: "⇧⌘Espace", run: props.onQuickSearch },
    { label: "Tâches", icon: ListChecks, hint: "⇧⌘T", run: props.onOpenTasks },
    { label: "Réviser", icon: Layers, hint: "⇧⌘R", run: props.onOpenReview },
  ];
  return (
    <div className="home-shortcuts">
      {items.map(({ label, icon: Icon, hint, run }) => (
        <button key={label} className="home-shortcut" onClick={run}>
          <Icon size={16} />
          <span>{label}</span>
          <kbd>{hint}</kbd>
        </button>
      ))}
    </div>
  );
}

function AgentsWidget({ running }: { running: number }) {
  return (
    <div className="home-agents">
      <div className="home-stat">
        {running > 0 && <span className="mini-ring home-agents-ring" aria-hidden="true" />}
        <span className={`home-big${running ? " ai" : " calm"}`}>{running}</span>
        <span>{running ? `agent${running > 1 ? "s" : ""} au travail` : "agent en cours"}</span>
      </div>
      <p className="home-muted">
        {running ? "Tu peux continuer à écrire, le résultat s'affichera dans la page." : "Lance un agent depuis le menu IA d'une page."}
      </p>
    </div>
  );
}

/** Ce que l'app a repéré seule dans tes notes : échéances à dater, points signalés pour l'examen. */
function SmartStrip({ onOpenTasks }: { onOpenTasks(): void }) {
  const { items, examPoints } = useDetections();
  if (!items || (!items.length && !examPoints.length)) return null;
  const undated = items.filter((d) => !d.date).length;
  return (
    <div className="home-smart">
      {items.length > 0 && (
        <button className="home-smart-chip" onClick={onOpenTasks}>
          <CalendarClock size={14} aria-hidden />
          <strong>{plural(items.length, "échéance")}</strong> repérée{items.length > 1 ? "s" : ""} dans tes cours
          {undated > 0 && <span>· {undated} à dater</span>}
        </button>
      )}
      {examPoints.length > 0 && (
        <button className="home-smart-chip" onClick={onOpenTasks} style={{ animationDelay: "80ms" }}>
          <Search size={14} aria-hidden />
          <strong>{plural(examPoints.length, "point")}</strong> signalé{examPoints.length > 1 ? "s" : ""} pour l'examen
        </button>
      )}
    </div>
  );
}
