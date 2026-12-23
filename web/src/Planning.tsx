import "./screens-base.css";
import "./planning.css";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, FileText, GraduationCap, Plus, Repeat, Sparkles, Trash2, X } from "lucide-react";
import { call, type PageMeta } from "./bridge";
import { cancelJob, currentEngine, ENGINE_LABEL, parseJsonReply, removeJob, startJob } from "./ai";
import { dueDate, fold } from "./dates";
import { composing, typingElsewhere } from "./keys";
import { setTaskChecked } from "./notesSync";

type Kind = "cours" | "examen" | "revision" | "rendu" | "event";

type CalEvent = {
  id: string;
  title: string;
  start: number;
  end: number;
  allDay: boolean;
  kind: Kind;
  pageId: string | null;
  recurrence: "" | "weekly";
  until: number | null;
  notes: string;
  color: string;
  done: boolean;
};

type Task = { pageId: string; pageTitle: string; pageIcon: string; blockId: string; text: string; checked: boolean };
type Exam = { id: string; name: string; date: string };
type View = "week" | "month" | "list";

/** Une occurrence affichée (start/end en millisecondes). */
type Occ = { key: string; ev: CalEvent; start: number; end: number };

type Drag =
  | { mode: "create"; day: number; a: number; b: number; moved: boolean }
  | { mode: "move" | "resize"; occ: Occ; days: number; mins: number; moved: boolean }
  | { mode: "day"; occ: Occ; target: string | null; moved: boolean };

type Draft = {
  id: string | null;
  title: string;
  kind: Kind;
  date: string;
  start: string;
  end: string;
  allDay: boolean;
  weekly: boolean;
  until: string;
  pageId: string;
  notes: string;
  done: boolean;
  color: string;
  span: number;
  base: CalEvent | null;
  occStart: number | null;
};

const DAY = 86400000;
const FIRST_HOUR = 7;
const LAST_HOUR = 22;
const HOUR_PX = 48;
const PX_MIN = HOUR_PX / 60;
const SNAP = 15;

const KINDS: { id: Kind; label: string; color: string }[] = [
  { id: "cours", label: "Cours", color: "var(--accent)" },
  { id: "examen", label: "Examen", color: "var(--danger)" },
  { id: "revision", label: "Révision", color: "var(--success)" },
  { id: "rendu", label: "Rendu", color: "var(--warning)" },
  { id: "event", label: "Autre", color: "var(--ai)" },
];

const kindOf = (kind: string) => KINDS.find((k) => k.id === kind) ?? KINDS[4];
const colorOf = (ev: CalEvent) => ev.color || kindOf(ev.kind).color;

// ---------------------------------------------------------------------------
// Dates (heure locale ; les jours se décalent avec setDate pour passer les changements d'heure)

const pad = (n: number) => String(n).padStart(2, "0");
const dayStart = (t: number | Date) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d;
};
const addDays = (d: Date, n: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};
const weekStart = (d: Date) => addDays(dayStart(d), -((d.getDay() + 6) % 7));
const ymd = (t: number | Date) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const parseYmd = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const hhmm = (t: number | Date) => {
  const d = new Date(t);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fmtTime = (t: number) => {
  const d = new Date(t);
  return `${d.getHours()}:${pad(d.getMinutes())}`;
};
const toMin = (s: string) => {
  const [h, m] = s.split(":").map(Number);
  return h * 60 + (m || 0);
};
const minToHhmm = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const at = (day: Date, minutes: number) => {
  const d = new Date(day);
  d.setHours(0, minutes, 0, 0);
  return d.getTime();
};
const shift = (t: number, days: number, minutes: number) => {
  const d = new Date(t);
  d.setDate(d.getDate() + days);
  d.setMinutes(d.getMinutes() + minutes);
  return d.getTime();
};
const diffDays = (a: Date | number, b: Date | number) => Math.round((dayStart(a).getTime() - dayStart(b).getTime()) / DAY);
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

const fr = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("fr-FR", opts);
const F_MONTH = fr({ month: "long", year: "numeric" });
const F_RANGE = fr({ day: "numeric", month: "long", year: "numeric" });
const F_WEEKDAY = fr({ weekday: "short" });
const F_DAY_LONG = fr({ weekday: "long", day: "numeric", month: "long" });
const F_DAY_SHORT = fr({ weekday: "short", day: "numeric", month: "short" });
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function isoWeek(d: Date) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  return Math.ceil(((t.getTime() - Date.UTC(t.getUTCFullYear(), 0, 1)) / DAY + 1) / 7);
}

const normalize = (s: string) => fold(s).trim();

function cleanEvent(raw: any): CalEvent {
  const kind = KINDS.some((k) => k.id === raw?.kind) ? (raw.kind as Kind) : "event";
  const start = Number(raw?.start) || 0;
  return {
    id: String(raw?.id ?? ""),
    title: String(raw?.title ?? ""),
    start,
    end: Math.max(Number(raw?.end) || start, start),
    allDay: Boolean(raw?.allDay),
    kind,
    pageId: raw?.pageId ? String(raw.pageId) : null,
    recurrence: raw?.recurrence === "weekly" ? "weekly" : "",
    until: Number(raw?.until) || null,
    notes: String(raw?.notes ?? ""),
    color: String(raw?.color ?? ""),
    done: Boolean(raw?.done),
  };
}

/** Développe les événements (et les séries hebdomadaires) sur [from, to[. */
function occurrences(events: CalEvent[], from: Date, to: Date): Occ[] {
  const a = from.getTime();
  const b = to.getTime();
  const out: Occ[] = [];
  const keep = (s: number, e: number) => s < b && (e > a || (e === s && s >= a));
  for (const ev of events) {
    const s = ev.start * 1000;
    const e = ev.end * 1000;
    const span = Math.max(1, Math.round((e - s) / DAY));
    const endOf = (os: number) => (ev.allDay ? shift(os, span, 0) : os + (e - s));
    if (ev.recurrence !== "weekly") {
      if (keep(s, endOf(s))) out.push({ key: ev.id, ev, start: s, end: endOf(s) });
      continue;
    }
    const limit = ev.until ? ev.until * 1000 : Infinity;
    for (let k = Math.max(0, Math.floor((a - e) / (7 * DAY))); k < 5000; k++) {
      const os = shift(s, 7 * k, 0);
      if (os >= b || os > limit) break;
      const oe = endOf(os);
      if (keep(os, oe)) out.push({ key: `${ev.id}@${ymd(os)}`, ev, start: os, end: oe });
    }
  }
  return out.sort((x, y) => x.start - y.start || y.end - x.end);
}

type Seg = { occ: Occ; top: number; bottom: number; col: number; cols: number };

/** Place les événements d'une journée en colonnes quand ils se chevauchent. */
function layoutDay(occs: Occ[], day: Date): Seg[] {
  const d0 = day.getTime();
  const d1 = addDays(day, 1).getTime();
  const lo = FIRST_HOUR * 60;
  const hi = LAST_HOUR * 60;
  const segs: Seg[] = [];
  for (const occ of occs) {
    if (occ.ev.allDay || occ.start >= d1 || Math.max(occ.end, occ.start + 1) <= d0) continue;
    const s = occ.start <= d0 ? 0 : minutesFrom(day, occ.start);
    const e = occ.end >= d1 ? 24 * 60 : minutesFrom(day, occ.end);
    const top = clamp(s, lo, hi - SNAP);
    const bottom = clamp(Math.max(e, top + 20), top + 20, hi);
    segs.push({ occ, top, bottom, col: 0, cols: 1 });
  }
  segs.sort((x, y) => x.top - y.top || y.bottom - x.bottom);
  let cluster: Seg[] = [];
  let ends: number[] = [];
  let clusterEnd = -Infinity;
  const flush = () => {
    cluster.forEach((s) => (s.cols = ends.length));
    cluster = [];
    ends = [];
  };
  for (const seg of segs) {
    if (seg.top >= clusterEnd) flush();
    let col = ends.findIndex((end) => end <= seg.top);
    if (col < 0) col = ends.push(seg.bottom) - 1;
    else ends[col] = seg.bottom;
    seg.col = col;
    cluster.push(seg);
    clusterEnd = cluster.length === 1 ? seg.bottom : Math.max(clusterEnd, seg.bottom);
  }
  flush();
  return segs;
}

/** Minutes depuis minuit (heure affichée), pour un instant situé dans la journée. */
const minutesFrom = (_day: Date, t: number) => {
  const d = new Date(t);
  return d.getHours() * 60 + d.getMinutes();
};

// ---------------------------------------------------------------------------

export function Planning({ pages, onOpenPage }: { pages: PageMeta[]; onOpenPage(id: string): void }) {
  const [view, setView] = useState<View>("week");
  const [anchor, setAnchor] = useState(() => dayStart(Date.now()));
  const [now, setNow] = useState(() => Date.now());
  const [events, setEvents] = useState<CalEvent[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [notice, setNotice] = useState("");
  // Sens du dernier changement de période, pour faire glisser la grille du bon côté.
  const [dir, setDir] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const colsRef = useRef<HTMLDivElement>(null);

  const reloadEvents = useCallback(async () => {
    const list = await call<unknown[]>("listEvents");
    setEvents((list ?? []).map(cleanEvent).filter((e) => e.id));
  }, []);

  useEffect(() => {
    void reloadEvents();
    call<Task[]>("allTasks").then((list) => setTasks(list ?? []));
    call<string | null>("getPref", { key: "home.exams" }).then((raw) => {
      try {
        const list = JSON.parse(raw || "[]");
        setExams(Array.isArray(list) ? list.filter((e) => e && typeof e.name === "string" && /^\d{4}-\d{2}-\d{2}$/.test(e.date)) : []);
      } catch {
        setExams([]);
      }
    });
  }, [reloadEvents]);

  // Une seule minuterie : la ligne « maintenant ».
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(""), 4000);
    return () => window.clearTimeout(t);
  }, [notice]);

  // En arrivant sur la semaine, on commence vers 8 h.
  useLayoutEffect(() => {
    if (view === "week" && scrollRef.current) scrollRef.current.scrollTop = (8 - FIRST_HOUR) * HOUR_PX - 10;
  }, [view]);

  const range = useMemo(() => {
    if (view === "week") {
      const from = weekStart(anchor);
      return { from, to: addDays(from, 7) };
    }
    if (view === "month") {
      const from = weekStart(new Date(anchor.getFullYear(), anchor.getMonth(), 1));
      return { from, to: addDays(from, 42) };
    }
    return { from: anchor, to: addDays(anchor, 14) };
  }, [view, anchor]);

  const days = useMemo(() => Array.from({ length: diffDays(range.to, range.from) }, (_, i) => addDays(range.from, i)), [range]);

  // L'occurrence en cours de déplacement est dessinée à sa nouvelle place.
  const occs = useMemo(() => {
    const list = occurrences(events, range.from, range.to);
    if (!drag || (drag.mode !== "move" && drag.mode !== "resize") || !drag.moved) return list;
    return list.map((o) => {
      if (o.key !== drag.occ.key) return o;
      if (drag.mode === "move") return { ...o, start: shift(o.start, drag.days, drag.mins), end: shift(o.end, drag.days, drag.mins) };
      return { ...o, end: Math.max(o.start + SNAP * 60000, shift(o.end, 0, drag.mins)) };
    });
  }, [events, range, drag]);

  const tasksByDay = useMemo(() => {
    const map = new Map<string, Task[]>();
    const today = new Date(now);
    for (const task of tasks) {
      if (task.checked) continue;
      const date = dueDate(task.text, today);
      if (date) map.set(ymd(date), [...(map.get(ymd(date)) ?? []), task]);
    }
    return map;
  }, [tasks, now]);

  const examsByDay = useMemo(() => {
    const map = new Map<string, Exam[]>();
    for (const exam of exams) map.set(exam.date, [...(map.get(exam.date) ?? []), exam]);
    return map;
  }, [exams]);

  const pageById = useMemo(() => new Map(pages.map((p) => [p.id, p])), [pages]);

  const step = useCallback(
    (dir: number) => {
      setDir(dir);
      setAnchor((a) => (view === "week" ? addDays(a, 7 * dir) : view === "month" ? new Date(a.getFullYear(), a.getMonth() + dir, 1) : addDays(a, 14 * dir)));
    },
    [view],
  );
  const goToday = useCallback(() => {
    const today = dayStart(Date.now());
    setDir(Math.sign(today.getTime() - anchor.getTime()));
    setAnchor(today);
  }, [anchor]);

  // Raccourcis : ← → T S M L, hors champs de saisie et fenêtres ouvertes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (draft || aiOpen || drag || e.metaKey || e.ctrlKey || e.altKey || typingElsewhere(e)) return;
      const key = e.key.toLowerCase();
      if (e.key === "ArrowLeft") step(-1);
      else if (e.key === "ArrowRight") step(1);
      else if (key === "t") goToday();
      else if (key === "s") setView("week");
      else if (key === "m") setView("month");
      else if (key === "l") setView("list");
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [draft, aiOpen, drag, step, goToday]);

  // -------------------------------------------------------------------------
  // Enregistrement

  const persist = async (event: Partial<CalEvent>): Promise<string | null> => {
    let problem: string | null = null;
    try {
      await call("saveEvent", { event });
    } catch (error) {
      problem = `Impossible d'enregistrer : ${error instanceof Error ? error.message : String(error)}`;
      setNotice(problem);
    }
    await reloadEvents();
    return problem;
  };

  const updateEvent = (next: CalEvent) => {
    setEvents((list) => list.map((e) => (e.id === next.id ? next : e)));
    void persist(next);
  };

  const openNew = (day: Date, startMin: number, endMin: number, allDay = false) =>
    setDraft({
      id: null,
      title: "",
      kind: "cours",
      date: ymd(day),
      start: minToHhmm(startMin),
      end: minToHhmm(Math.min(endMin, 24 * 60 - 1)),
      allDay,
      weekly: false,
      until: "",
      pageId: "",
      notes: "",
      done: false,
      color: "",
      span: 1,
      base: null,
      occStart: null,
    });

  const openOcc = (occ: Occ) => {
    const ev = occ.ev;
    setDraft({
      id: ev.id,
      title: ev.title,
      kind: ev.kind,
      date: ymd(occ.start),
      start: hhmm(occ.start),
      end: hhmm(occ.end),
      allDay: ev.allDay,
      weekly: ev.recurrence === "weekly",
      until: ev.until ? ymd(ev.until * 1000) : "",
      pageId: ev.pageId ?? "",
      notes: ev.notes,
      done: ev.done,
      color: ev.color,
      span: ev.allDay ? Math.max(1, Math.round((ev.end - ev.start) / 86400)) : 1,
      base: ev,
      occStart: occ.start,
    });
  };

  const saveDraft = async (d: Draft): Promise<string | null> => {
    const day = parseYmd(d.date);
    if (isNaN(day.getTime())) return "Choisis une date.";
    // Pour une série, on décale toute la série du même écart que l'occurrence modifiée.
    const seriesDay =
      d.weekly && d.base?.recurrence === "weekly" && d.occStart != null ? addDays(dayStart(d.base.start * 1000), diffDays(day, d.occStart)) : day;
    let start: number;
    let end: number;
    if (d.allDay) {
      start = at(seriesDay, 0);
      end = addDays(new Date(start), d.span).getTime();
    } else {
      const s = toMin(d.start);
      const e = toMin(d.end);
      if (isNaN(s) || isNaN(e)) return "Indique l'heure de début et de fin.";
      if (e <= s) return "La fin doit être après le début.";
      start = at(seriesDay, s);
      end = at(seriesDay, e);
    }
    const until = d.weekly && d.until ? (addDays(parseYmd(d.until), 1).getTime() - 1000) / 1000 : null;
    if (until && until * 1000 < start) return "La fin de la répétition est avant le premier cours.";
    const problem = await persist({
      ...(d.id ? { id: d.id } : {}),
      title: d.title.trim() || kindOf(d.kind).label,
      start: start / 1000,
      end: end / 1000,
      allDay: d.allDay,
      kind: d.kind,
      pageId: d.pageId || null,
      recurrence: d.weekly ? "weekly" : "",
      until,
      notes: d.notes,
      color: d.color,
      done: d.done,
    });
    // Échec : la fenêtre reste ouverte, avec ce qui a été tapé.
    if (problem) return problem;
    setDraft(null);
    return null;
  };

  const deleteDraft = async (d: Draft) => {
    if (!d.id) return;
    if (d.base?.recurrence === "weekly") {
      const ok = await call<boolean>("confirm", {
        title: `Supprimer « ${d.base.title || "Sans titre"} » ?`,
        message: "Toutes les séances de la série seront supprimées.",
        action: "Supprimer",
      });
      if (!ok) return;
    }
    await call("deleteEvent", { id: d.id });
    setDraft(null);
    await reloadEvents();
  };

  const toggleTask = (task: Task) => {
    setTasks((list) => list.map((t) => (t.blockId === task.blockId && t.pageId === task.pageId ? { ...t, checked: true } : t)));
    void setTaskChecked(task, true);
  };

  // -------------------------------------------------------------------------
  // Glisser : créer, déplacer, redimensionner

  const begin = (e: ReactPointerEvent, first: Drag, el: HTMLElement | null, originDay: number) => {
    e.preventDefault();
    const x0 = e.clientX;
    const y0 = e.clientY;
    let cur = first;
    setDrag(cur);
    const update = (next: Drag) => {
      cur = next;
      setDrag(next);
    };
    const move = (ev: PointerEvent) => {
      const moved = cur.moved || Math.abs(ev.clientX - x0) > 3 || Math.abs(ev.clientY - y0) > 3;
      if (cur.mode === "create" && el) {
        const rect = el.getBoundingClientRect();
        const m = clamp(Math.round((FIRST_HOUR * 60 + (ev.clientY - rect.top) / PX_MIN) / SNAP) * SNAP, FIRST_HOUR * 60, LAST_HOUR * 60);
        update({ ...cur, b: m, moved });
      } else if (cur.mode === "move" || cur.mode === "resize") {
        const mins = Math.round((ev.clientY - y0) / PX_MIN / SNAP) * SNAP;
        let dayShift = 0;
        if (cur.mode === "move" && colsRef.current) {
          const rect = colsRef.current.getBoundingClientRect();
          dayShift = clamp(Math.floor((ev.clientX - rect.left) / (rect.width / 7)), 0, 6) - originDay;
        }
        update({ ...cur, days: dayShift, mins, moved });
      } else if (cur.mode === "day") {
        const cell = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>("[data-day]");
        update({ ...cur, target: cell?.dataset.day ?? null, moved });
      }
    };
    const stop = (commit: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      setDrag(null);
      if (commit) finish(cur);
    };
    const up = () => stop(true);
    const cancel = () => stop(false);
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      stop(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
  };

  const finish = (d: Drag) => {
    if (d.mode === "create") {
      const day = days[d.day];
      if (!d.moved) {
        const s = clamp(Math.floor(d.a / 30) * 30, FIRST_HOUR * 60, LAST_HOUR * 60 - 30);
        return openNew(day, s, s + 60);
      }
      const s = Math.min(d.a, d.b);
      const e = Math.max(d.a, d.b);
      return openNew(day, s, Math.max(e, s + SNAP));
    }
    if (!d.moved) return openOcc(d.occ);
    const ev = d.occ.ev;
    if (d.mode === "move") {
      if (!d.days && !d.mins) return;
      return updateEvent({ ...ev, start: shift(ev.start * 1000, d.days, d.mins) / 1000, end: shift(ev.end * 1000, d.days, d.mins) / 1000 });
    }
    if (d.mode === "resize") {
      if (!d.mins) return;
      return updateEvent({ ...ev, end: Math.max(ev.start * 1000 + SNAP * 60000, shift(ev.end * 1000, 0, d.mins)) / 1000 });
    }
    if (d.mode === "day" && d.target) {
      const delta = diffDays(parseYmd(d.target), d.occ.start);
      if (delta) updateEvent({ ...ev, start: shift(ev.start * 1000, delta, 0) / 1000, end: shift(ev.end * 1000, delta, 0) / 1000 });
    }
  };

  const onColumnDown = (e: ReactPointerEvent<HTMLDivElement>, dayIndex: number) => {
    if (e.button !== 0 || e.target !== e.currentTarget) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const minute = clamp(Math.floor((FIRST_HOUR * 60 + (e.clientY - rect.top) / PX_MIN) / SNAP) * SNAP, FIRST_HOUR * 60, LAST_HOUR * 60 - SNAP);
    begin(e, { mode: "create", day: dayIndex, a: minute, b: minute + SNAP, moved: false }, e.currentTarget, dayIndex);
  };

  const onEventDown = (e: ReactPointerEvent, occ: Occ, dayIndex: number, mode: "move" | "resize") => {
    if (e.button !== 0) return;
    e.stopPropagation();
    begin(e, { mode, occ, days: 0, mins: 0, moved: false }, null, dayIndex);
  };

  const onPillDown = (e: ReactPointerEvent, occ: Occ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    begin(e, { mode: "day", occ, target: null, moved: false }, null, 0);
  };

  const keyOpen = (occ: Occ) => (e: ReactKeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openOcc(occ);
    }
  };

  // -------------------------------------------------------------------------
  // Morceaux communs

  const todayKey = ymd(now);

  const allDayItems = (day: Date) => {
    const d0 = day.getTime();
    const d1 = addDays(day, 1).getTime();
    const key = ymd(day);
    return {
      events: occs.filter((o) => o.ev.allDay && o.start < d1 && o.end > d0),
      exams: examsByDay.get(key) ?? [],
      tasks: tasksByDay.get(key) ?? [],
    };
  };

  const examChip = (exam: Exam) => (
    <div key={exam.id} className="plan-chip filled" style={{ "--ev": "var(--danger)" } as CSSProperties} title="Examen (géré depuis l'accueil)">
      <GraduationCap size={11} />
      <span className="ellipsis">{exam.name}</span>
    </div>
  );

  const taskChip = (task: Task) => (
    <div key={`${task.pageId}:${task.blockId}`} className="plan-chip task" title={`${task.text} — ${task.pageTitle || "Sans titre"}`}>
      <button className="plan-check" aria-label={`Cocher « ${task.text} »`} onClick={() => toggleTask(task)} onPointerDown={(e) => e.stopPropagation()} />
      <button className="ellipsis plan-chip-text" onClick={() => onOpenPage(task.pageId)} onPointerDown={(e) => e.stopPropagation()}>
        {task.text}
      </button>
    </div>
  );

  const eventChip = (occ: Occ) => (
    <div
      key={occ.key}
      role="button"
      tabIndex={0}
      className={`plan-chip filled${occ.ev.done ? " done" : ""}${drag?.mode === "day" && drag.moved && drag.occ.key === occ.key ? " dragging" : ""}`}
      style={{ "--ev": colorOf(occ.ev) } as CSSProperties}
      onPointerDown={(e) => onPillDown(e, occ)}
      onKeyDown={keyOpen(occ)}
      title={occ.ev.title}
    >
      {occ.ev.recurrence === "weekly" && <Repeat size={10} />}
      <span className="ellipsis">{occ.ev.title || "Sans titre"}</span>
    </div>
  );

  // -------------------------------------------------------------------------
  // Vue Semaine

  const renderWeek = () => {
    const nowDay = days.findIndex((d) => ymd(d) === todayKey);
    const nowMin = minutesFrom(dayStart(now), now);
    const showNow = nowDay >= 0 && nowMin >= FIRST_HOUR * 60 && nowMin <= LAST_HOUR * 60;
    const hours = Array.from({ length: LAST_HOUR - FIRST_HOUR + 1 }, (_, i) => FIRST_HOUR + i);
    return (
      <div className="plan-week" ref={scrollRef}>
        <div className="plan-week-head">
          <div className="plan-row plan-slide" key={`h${ymd(range.from)}`}>
            <div className="plan-gutter-cell" />
            {days.map((day) => (
              <div key={ymd(day)} className={`plan-dayhead${ymd(day) === todayKey ? " today" : ""}`}>
                <span>{F_WEEKDAY.format(day)}</span>
                <b>{day.getDate()}</b>
              </div>
            ))}
          </div>
          <div className="plan-row plan-allday plan-slide" key={`a${ymd(range.from)}`}>
            <div className="plan-gutter-cell plan-allday-label">Toute la journée</div>
            {days.map((day) => {
              const items = allDayItems(day);
              return (
                <div
                  key={ymd(day)}
                  data-day={ymd(day)}
                  className={`plan-allday-cell${drag?.mode === "day" && drag.moved && drag.target === ymd(day) ? " drop" : ""}`}
                  onClick={(e) => e.target === e.currentTarget && openNew(day, 9 * 60, 10 * 60, true)}
                  title="Clique pour ajouter un événement sur toute la journée"
                >
                  {items.exams.map(examChip)}
                  {items.events.map(eventChip)}
                  {items.tasks.map(taskChip)}
                </div>
              );
            })}
          </div>
        </div>
        <div className="plan-grid" style={{ "--hour": `${HOUR_PX}px`, height: (LAST_HOUR - FIRST_HOUR) * HOUR_PX } as CSSProperties}>
          <div className="plan-gutter">
            {hours.slice(1).map((h) => (
              <span key={h} style={{ top: (h - FIRST_HOUR) * HOUR_PX }}>
                {h} h
              </span>
            ))}
            {showNow && (
              <span className="plan-now-label" style={{ top: (nowMin - FIRST_HOUR * 60) * PX_MIN }}>
                {fmtTime(now)}
              </span>
            )}
          </div>
          <div className="plan-cols plan-slide" ref={colsRef} key={`c${ymd(range.from)}`}>
            {days.map((day, i) => {
              const segs = layoutDay(occs, day);
              const weekend = day.getDay() === 0 || day.getDay() === 6;
              return (
                <div key={ymd(day)} className={`plan-col${weekend ? " weekend" : ""}`} onPointerDown={(e) => onColumnDown(e, i)}>
                  {segs.map(({ occ, top, bottom, col, cols }) => {
                    const height = (bottom - top) * PX_MIN;
                    const page = occ.ev.pageId ? pageById.get(occ.ev.pageId) : undefined;
                    const active = drag && drag.mode !== "create" && drag.mode !== "day" && drag.moved && drag.occ.key === occ.key;
                    return (
                      <div
                        key={occ.key}
                        role="button"
                        tabIndex={0}
                        className={`plan-ev${occ.ev.done ? " done" : ""}${active ? " dragging" : ""}${height < 30 ? " short" : ""}`}
                        style={
                          {
                            "--ev": colorOf(occ.ev),
                            top: (top - FIRST_HOUR * 60) * PX_MIN,
                            height: height - 1,
                            left: `calc(${(col / cols) * 100}% + 1px)`,
                            width: `calc(${100 / cols}% - 4px)`,
                          } as CSSProperties
                        }
                        onPointerDown={(e) => onEventDown(e, occ, i, "move")}
                        onKeyDown={keyOpen(occ)}
                        title={`${occ.ev.title} · ${fmtTime(occ.start)}–${fmtTime(occ.end)}`}
                      >
                        <div className="plan-ev-title">
                          {occ.ev.title || "Sans titre"}
                          {height < 30 && <span className="plan-ev-time"> {fmtTime(occ.start)}</span>}
                        </div>
                        {height >= 30 && (
                          <div className="plan-ev-time">
                            {fmtTime(occ.start)} – {fmtTime(occ.end)}
                            {occ.ev.recurrence === "weekly" && <Repeat size={10} />}
                          </div>
                        )}
                        {height >= 52 && page && (
                          <div className="plan-ev-page ellipsis">
                            {page.icon || <FileText size={10} />} {page.title || "Sans titre"}
                          </div>
                        )}
                        <div className="plan-ev-resize" onPointerDown={(e) => onEventDown(e, occ, i, "resize")} />
                      </div>
                    );
                  })}
                  {drag?.mode === "create" && drag.day === i && (
                    <div
                      className="plan-ev ghost"
                      style={
                        {
                          "--ev": "var(--accent)",
                          top: (Math.min(drag.a, drag.b) - FIRST_HOUR * 60) * PX_MIN,
                          height: Math.max(Math.abs(drag.b - drag.a), SNAP) * PX_MIN - 1,
                        } as CSSProperties
                      }
                    >
                      <div className="plan-ev-time">
                        {minToHhmm(Math.min(drag.a, drag.b))} – {minToHhmm(Math.max(drag.a, drag.b, Math.min(drag.a, drag.b) + SNAP))}
                      </div>
                    </div>
                  )}
                  {showNow && i === nowDay && <div className="plan-now" style={{ top: (nowMin - FIRST_HOUR * 60) * PX_MIN }} />}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  // -------------------------------------------------------------------------
  // Vue Mois

  const renderMonth = () => {
    const month = anchor.getMonth();
    return (
      <div className="plan-month">
        <div className="plan-month-head">
          {days.slice(0, 7).map((d) => (
            <span key={ymd(d)}>{F_WEEKDAY.format(d)}</span>
          ))}
        </div>
        <div className="plan-month-grid plan-slide" key={ymd(range.from)}>
          {days.map((day) => {
            const key = ymd(day);
            const items = allDayItems(day);
            const d0 = day.getTime();
            const d1 = addDays(day, 1).getTime();
            const timed = occs.filter((o) => !o.ev.allDay && o.start < d1 && Math.max(o.end, o.start + 1) > d0);
            const all = [
              ...items.exams.map((x) => ({ key: x.id, node: examChip(x) })),
              ...items.events.map((o) => ({ key: o.key, node: eventChip(o) })),
              ...timed.map((o) => ({
                key: o.key,
                node: (
                  <div
                    key={o.key}
                    role="button"
                    tabIndex={0}
                    className={`plan-pill${o.ev.done ? " done" : ""}${drag?.mode === "day" && drag.moved && drag.occ.key === o.key ? " dragging" : ""}`}
                    style={{ "--ev": colorOf(o.ev) } as CSSProperties}
                    onPointerDown={(e) => onPillDown(e, o)}
                    onKeyDown={keyOpen(o)}
                    title={`${o.ev.title} · ${fmtTime(o.start)}–${fmtTime(o.end)}`}
                  >
                    <i />
                    <span className="plan-pill-time">{fmtTime(o.start)}</span>
                    <span className="ellipsis">{o.ev.title || "Sans titre"}</span>
                  </div>
                ),
              })),
              ...items.tasks.map((t) => ({ key: t.blockId, node: taskChip(t) })),
            ];
            const visible = all.length > 4 ? all.slice(0, 3) : all;
            return (
              <div
                key={key}
                data-day={key}
                className={`plan-cell${day.getMonth() !== month ? " out" : ""}${key === todayKey ? " today" : ""}${
                  drag?.mode === "day" && drag.moved && drag.target === key ? " drop" : ""
                }`}
                onClick={(e) => e.target === e.currentTarget && openNew(day, 9 * 60, 10 * 60)}
              >
                <button
                  className="plan-cell-day"
                  onClick={() => {
                    setAnchor(day);
                    setView("week");
                  }}
                  title="Voir la semaine"
                >
                  {day.getDate() === 1 ? `${day.getDate()} ${fr({ month: "short" }).format(day)}` : day.getDate()}
                </button>
                {visible.map((item) => item.node)}
                {all.length > visible.length && (
                  <button
                    className="plan-more"
                    onClick={() => {
                      setAnchor(day);
                      setView("week");
                    }}
                  >
                    +{all.length - visible.length}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  // -------------------------------------------------------------------------
  // Vue Liste

  const renderList = () => {
    const groups = days
      .map((day) => {
        const d0 = day.getTime();
        const d1 = addDays(day, 1).getTime();
        const items = allDayItems(day);
        const timed = occs.filter((o) => !o.ev.allDay && o.start < d1 && Math.max(o.end, o.start + 1) > d0);
        return { day, ...items, timed };
      })
      .filter((g) => g.exams.length + g.events.length + g.tasks.length + g.timed.length > 0);
    const label = (day: Date) => {
      const diff = diffDays(day, now);
      const base = cap(F_DAY_LONG.format(day));
      return diff === 0 ? `Aujourd'hui · ${base}` : diff === 1 ? `Demain · ${base}` : base;
    };
    const row = (o: Occ) => {
      const page = o.ev.pageId ? pageById.get(o.ev.pageId) : undefined;
      return (
        <div
          key={o.key}
          role="button"
          tabIndex={0}
          className={`plan-item${o.ev.done ? " done" : ""}`}
          style={{ "--ev": colorOf(o.ev) } as CSSProperties}
          onClick={() => openOcc(o)}
          onKeyDown={keyOpen(o)}
        >
          <span className="plan-item-time">{o.ev.allDay ? "Journée" : `${fmtTime(o.start)} – ${fmtTime(o.end)}`}</span>
          <i />
          <span className="plan-item-title ellipsis">{o.ev.title || "Sans titre"}</span>
          {o.ev.recurrence === "weekly" && <Repeat size={12} className="plan-item-icon" />}
          <span className="plan-item-kind">{kindOf(o.ev.kind).label}</span>
          {page && (
            <button
              className="plan-item-page"
              onClick={(e) => {
                e.stopPropagation();
                onOpenPage(page.id);
              }}
            >
              {page.icon || <FileText size={12} />} <span className="ellipsis">{page.title || "Sans titre"}</span>
            </button>
          )}
        </div>
      );
    };
    return (
      <div className="plan-list">
        <div className="plan-list-inner plan-slide" key={ymd(range.from)}>
        {groups.length === 0 && (
          <div className="sx-empty">
            <span className="sx-empty-icon">
              <CalendarDays size={20} strokeWidth={1.6} />
            </span>
            <p className="sx-empty-title">Rien de prévu sur ces 14 jours.</p>
            <p>Clique sur « Nouveau », ou laisse l'IA proposer des séances de révision.</p>
          </div>
        )}
        {groups.map((g) => (
          <section key={ymd(g.day)} className={ymd(g.day) === todayKey ? "today" : ""}>
            <h2>{label(g.day)}</h2>
            {g.exams.map((exam) => (
              <div key={exam.id} className="plan-item" style={{ "--ev": "var(--danger)" } as CSSProperties}>
                <span className="plan-item-time">Journée</span>
                <i />
                <span className="plan-item-title ellipsis">{exam.name}</span>
                <span className="plan-item-kind">Examen</span>
              </div>
            ))}
            {g.events.map(row)}
            {g.timed.map(row)}
            {g.tasks.map((task) => (
              <div key={`${task.pageId}:${task.blockId}`} className="plan-item task">
                <span className="plan-item-time">Tâche</span>
                <button className="plan-check" aria-label={`Cocher « ${task.text} »`} onClick={() => toggleTask(task)} />
                <span className="plan-item-title ellipsis">{task.text}</span>
                <button className="plan-item-page" onClick={() => onOpenPage(task.pageId)}>
                  {task.pageIcon || <FileText size={12} />} <span className="ellipsis">{task.pageTitle || "Sans titre"}</span>
                </button>
              </div>
            ))}
          </section>
        ))}
        </div>
      </div>
    );
  };

  // -------------------------------------------------------------------------

  const period =
    view === "month"
      ? cap(F_MONTH.format(anchor))
      : F_RANGE.formatRange(range.from, addDays(range.to, -1));

  const views = [
    ["week", "Semaine", "S"],
    ["month", "Mois", "M"],
    ["list", "Liste", "L"],
  ] as const;

  return (
    <div className="planning sx">
      <div className="plan-frame" style={{ "--dir": dir } as CSSProperties}>
      <header className="plan-head">
        <div className="plan-heading">
          <h1 className="sx-title">Planning</h1>
          <span className="plan-period" key={period}>
            {period}
          </span>
          {view === "week" && <span className="plan-weekno">S{isoWeek(range.from)}</span>}
        </div>
        <div className="plan-tools">
          <div className="plan-nav">
            <button className="sx-icon" onClick={() => step(-1)} title="Précédent (←)" aria-label="Précédent">
              <ChevronLeft size={16} />
            </button>
            <button className="sx-btn quiet plan-today" onClick={goToday} title="Aujourd'hui (T)">
              Aujourd'hui
            </button>
            <button className="sx-icon" onClick={() => step(1)} title="Suivant (→)" aria-label="Suivant">
              <ChevronRight size={16} />
            </button>
          </div>
          <div className="sx-seg" role="tablist" aria-label="Affichage" style={{ "--i": views.findIndex(([id]) => id === view), "--n": views.length } as CSSProperties}>
            {views.map(([id, label, key]) => (
              <button key={id} className={view === id ? "on" : ""} onClick={() => setView(id)} title={`${label} (${key})`} role="tab" aria-selected={view === id}>
                {label}
              </button>
            ))}
          </div>
          <span className="plan-tools-gap" />
          <button className="sx-btn plan-ai" onClick={() => setAiOpen(true)} title="Planifier mes révisions avec l'IA" aria-label="Planifier mes révisions">
            <Sparkles size={14} />
            <span className="plan-label">Planifier mes révisions</span>
          </button>
          <button
            className="sx-btn primary plan-new"
            onClick={() => {
              const base = view === "week" && !days.some((d) => ymd(d) === todayKey) ? range.from : new Date(now);
              const s = clamp((new Date(now).getHours() + 1) * 60, 8 * 60, 20 * 60);
              openNew(dayStart(base), s, s + 60);
            }}
            title="Nouvel événement"
            aria-label="Nouvel événement"
          >
            <Plus size={15} />
            <span className="plan-label">Nouveau</span>
          </button>
        </div>
      </header>
      <div className="plan-body" key={view}>
        {view === "week" && renderWeek()}
        {view === "month" && renderMonth()}
        {view === "list" && renderList()}
      </div>
      </div>
      {notice && <div className="toast plan-toast">{notice}</div>}
      {draft && (
        <EventEditor
          draft={draft}
          pages={pages}
          onChange={setDraft}
          onSave={saveDraft}
          onDelete={() => void deleteDraft(draft)}
          onClose={() => setDraft(null)}
          onOpenPage={(id) => {
            setDraft(null);
            onOpenPage(id);
          }}
        />
      )}
      {aiOpen && (
        <RevisionPlanner
          events={events}
          exams={exams}
          tasks={tasks}
          pages={pages}
          onClose={() => setAiOpen(false)}
          onAdded={(count) => {
            setAiOpen(false);
            setNotice(`${count} séance${count > 1 ? "s" : ""} de révision ajoutée${count > 1 ? "s" : ""}`);
            if (view !== "list") setView("week");
            goToday();
            void reloadEvents();
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Fenêtre d'édition

/** Échap ferme la fenêtre, même quand le focus n'est plus dedans. */
function useEscape(fn: () => void) {
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || composing(e)) return;
      e.preventDefault();
      latest.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

function usePageOptions(pages: PageMeta[]) {
  return useMemo(() => {
    const byParent = new Map<string | null, PageMeta[]>();
    for (const p of pages) byParent.set(p.parentId, [...(byParent.get(p.parentId) ?? []), p]);
    const out: { page: PageMeta; depth: number }[] = [];
    const walk = (parent: string | null, depth: number) =>
      [...(byParent.get(parent) ?? [])]
        .sort((a, b) => a.sort - b.sort)
        .forEach((p) => {
          out.push({ page: p, depth });
          if (depth < 4) walk(p.id, depth + 1);
        });
    walk(null, 0);
    return out;
  }, [pages]);
}

function EventEditor({
  draft,
  pages,
  onChange,
  onSave,
  onDelete,
  onClose,
  onOpenPage,
}: {
  draft: Draft;
  pages: PageMeta[];
  onChange(d: Draft): void;
  onSave(d: Draft): Promise<string | null>;
  onDelete(): void;
  onClose(): void;
  onOpenPage(id: string): void;
}) {
  const [error, setError] = useState("");
  const options = usePageOptions(pages);
  const set = (patch: Partial<Draft>) => {
    setError("");
    onChange({ ...draft, ...patch });
  };
  // Un double ↵ créait deux fois l'événement.
  const saving = useRef(false);
  const save = async () => {
    if (saving.current) return;
    saving.current = true;
    try {
      setError((await onSave(draft)) ?? "");
    } finally {
      saving.current = false;
    }
  };

  // Changer le début garde la durée, comme dans Calendrier.
  const setStart = (value: string) => {
    if (!value) return set({ start: value });
    const length = toMin(draft.end) - toMin(draft.start);
    const end = toMin(value) + (length > 0 ? length : 60);
    set({ start: value, end: minToHhmm(Math.min(end, 24 * 60 - 1)) });
  };

  useEscape(onClose);

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === "Enter" && !composing(e) && !e.shiftKey) {
      const target = e.target as HTMLElement;
      if (target.tagName === "BUTTON" || (target.tagName === "TEXTAREA" && !e.metaKey)) return;
      e.preventDefault();
      void save();
    }
  };

  const kind = kindOf(draft.kind);
  return (
    <div className="overlay sx-overlay sx" onMouseDown={onClose}>
      <div
        className="sx-dialog plan-dialog plan-editor"
        role="dialog"
        aria-label={draft.id ? "Modifier l'événement" : "Nouvel événement"}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
        style={{ "--ev": draft.color || kind.color } as CSSProperties}
      >
        <div className="plan-editor-head">
          <span className="plan-editor-dot" aria-hidden />
          <input
            className="plan-editor-title"
            autoFocus
            value={draft.title}
            placeholder={draft.id ? "Sans titre" : `${kind.label} (titre)`}
            onChange={(e) => set({ title: e.target.value })}
          />
          <button className="sx-icon" onClick={onClose} aria-label="Fermer" title="Fermer (Échap)">
            <X size={16} />
          </button>
        </div>
        <div className="sx-dialog-body plan-editor-body">
          <div className="plan-kinds" role="radiogroup" aria-label="Type">
            {KINDS.map((k) => (
              <button
                key={k.id}
                role="radio"
                aria-checked={draft.kind === k.id}
                className={draft.kind === k.id ? "on" : ""}
                style={{ "--ev": k.color } as CSSProperties}
                onClick={() => set({ kind: k.id, color: "" })}
              >
                <i /> {k.label}
              </button>
            ))}
          </div>
          <div className="sx-group">
            <div className="sx-row">
              <span className="sx-row-text">Quand</span>
              <span className="sx-row-ctl plan-fields">
                <input className="sx-field" type="date" value={draft.date} onChange={(e) => set({ date: e.target.value })} aria-label="Date" />
                {!draft.allDay && (
                  <span className="plan-times">
                    <input className="sx-field" type="time" step={300} value={draft.start} onChange={(e) => setStart(e.target.value)} aria-label="Début" />
                    <span className="plan-dash">–</span>
                    <input className="sx-field" type="time" step={300} value={draft.end} onChange={(e) => set({ end: e.target.value })} aria-label="Fin" />
                  </span>
                )}
              </span>
            </div>
            <label className="sx-row">
              <span className="sx-row-text">Toute la journée</span>
              <input className="sx-switch" type="checkbox" checked={draft.allDay} onChange={(e) => set({ allDay: e.target.checked })} />
            </label>
            <label className="sx-row">
              <span className="sx-row-text">
                Répéter chaque semaine
                <small>Pour ton emploi du temps. Déplacer une séance déplace toute la série.</small>
              </span>
              <input className="sx-switch" type="checkbox" checked={draft.weekly} onChange={(e) => set({ weekly: e.target.checked })} />
            </label>
            {draft.weekly && (
              <div className="sx-row plan-reveal">
                <span className="sx-row-text">
                  Jusqu'au
                  <small>Laisse vide pour répéter sans fin.</small>
                </span>
                <span className="sx-row-ctl plan-fields">
                  <input className={`sx-field${draft.until ? "" : " empty"}`} type="date" value={draft.until} min={draft.date} onChange={(e) => set({ until: e.target.value })} aria-label="Jusqu'au" />
                </span>
              </div>
            )}
            <div className="sx-row">
              <span className="sx-row-text">Cours lié</span>
              <span className="sx-row-ctl plan-fields">
                {draft.pageId && (
                  <button className="sx-link plan-link" onClick={() => onOpenPage(draft.pageId)}>
                    Ouvrir la page
                  </button>
                )}
                <select className="sx-field" value={draft.pageId} onChange={(e) => set({ pageId: e.target.value })} aria-label="Cours lié">
                  <option value="">Aucun</option>
                  {options.map(({ page, depth }) => (
                    <option key={page.id} value={page.id}>
                      {"   ".repeat(depth)}
                      {page.icon ? `${page.icon} ` : ""}
                      {page.title || "Sans titre"}
                    </option>
                  ))}
                </select>
              </span>
            </div>
            {(draft.kind === "rendu" || draft.kind === "revision") && (
              <label className="sx-row plan-reveal">
                <span className="sx-row-text">{draft.kind === "rendu" ? "Rendu" : "Révision faite"}</span>
                <input className="sx-switch" type="checkbox" checked={draft.done} onChange={(e) => set({ done: e.target.checked })} />
              </label>
            )}
          </div>
          <textarea className="sx-field plan-notes" value={draft.notes} placeholder="Notes (salle, consignes…)" rows={3} onChange={(e) => set({ notes: e.target.value })} />
          {error && <p className="sx-note error plan-error">{error}</p>}
        </div>
        <div className="sx-dialog-foot">
          {draft.id && (
            <button className="sx-btn danger plan-delete" onClick={onDelete}>
              <Trash2 size={14} /> {draft.base?.recurrence === "weekly" ? "Supprimer la série" : "Supprimer"}
            </button>
          )}
          <span className="sx-gap" />
          <button className="sx-btn" onClick={onClose}>
            Annuler
          </button>
          <button className="sx-btn primary" onClick={() => void save()}>
            Enregistrer <kbd>↵</kbd>
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Planifier mes révisions avec l'IA

type Proposal = { key: string; title: string; date: string; start: string; end: string; pageId: string | null; pageLabel: string; on: boolean; clash: boolean };
type AISettings = { days: 7 | 14; maxHours: number; from: number; to: number };

const SYSTEM_PLAN =
  "Tu es l'assistant de planification intégré à Amphi, l'app de notes de cours d'un étudiant en master de management. " +
  "Tu construis un planning de révisions réaliste. Réponds UNIQUEMENT avec un JSON valide, sans texte autour ni bloc de code.";

/** Nombre borné. On tape librement (« 1 » puis « 0 ») : la valeur n'est ramenée dans les bornes qu'en quittant le champ. */
function NumField({ value, min, max, label, onChange }: { value: number; min: number; max: number; label: string; onChange(n: number): void }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      className="sx-field plan-num"
      type="number"
      min={min}
      max={max}
      value={text ?? value}
      onChange={(e) => {
        setText(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value && n >= min && n <= max) onChange(n);
      }}
      onBlur={() => {
        if (text) onChange(clamp(Math.round(Number(text)) || value, min, max));
        setText(null);
      }}
      aria-label={label}
    />
  );
}

function RevisionPlanner({
  events,
  exams,
  tasks,
  pages,
  onClose,
  onAdded,
}: {
  events: CalEvent[];
  exams: Exam[];
  tasks: Task[];
  pages: PageMeta[];
  onClose(): void;
  onAdded(count: number): void;
}) {
  const [settings, setSettings] = useState<AISettings>({ days: 7, maxHours: 3, from: 9, to: 20 });
  const [phase, setPhase] = useState<"form" | "running" | "results" | "error">("form");
  const [error, setError] = useState("");
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [started, setStarted] = useState(0);
  const [tick, setTick] = useState(0);
  const [saving, setSaving] = useState(false);
  const jobRef = useRef<string | null>(null);

  useEffect(() => {
    call<string | null>("getPref", { key: "planning.ai" }).then((raw) => {
      try {
        const saved = JSON.parse(raw || "null");
        if (saved && typeof saved === "object") setSettings((s) => ({ ...s, ...saved }));
      } catch {
        // réglages par défaut
      }
    });
    return () => {
      if (jobRef.current) cancelJob(jobRef.current);
    };
  }, []);

  // Compteur de secondes, seulement pendant le calcul.
  useEffect(() => {
    if (phase !== "running") return;
    const t = window.setInterval(() => setTick(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [phase]);

  const courses = useMemo(() => {
    const top = pages.filter((p) => !p.parentId && p.title.trim() && p.title !== "Tâches").sort((a, b) => a.sort - b.sort);
    const lines: string[] = [];
    for (const p of top) {
      lines.push(`- ${p.title}`);
      for (const c of pages.filter((x) => x.parentId === p.id && x.title.trim()).sort((a, b) => a.sort - b.sort)) lines.push(`  - ${c.title}`);
    }
    return lines.slice(0, 200);
  }, [pages]);

  const findPage = (title: string) => {
    const t = normalize(title || "");
    if (!t) return null;
    const exact = pages.find((p) => normalize(p.title) === t);
    if (exact) return exact;
    return pages.find((p) => normalize(p.title).length >= 3 && (t.includes(normalize(p.title)) || normalize(p.title).includes(t))) ?? null;
  };

  const run = async () => {
    void call("setPref", { key: "planning.ai", value: JSON.stringify(settings) });
    const now = new Date();
    const from = dayStart(now);
    const to = addDays(from, settings.days);
    const label = (d: Date) => `${ymd(d)} (${d.toLocaleDateString("fr-FR", { weekday: "long" })})`;
    const today = ymd(now);
    const upcoming = exams
      .filter((e) => e.date >= today)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((e) => `- ${label(parseYmd(e.date))} : ${e.name} (dans ${diffDays(parseYmd(e.date), now)} jours)`);
    const dated = tasks
      .filter((t) => !t.checked)
      .map((t) => ({ t, d: dueDate(t.text, now) }))
      .filter((x): x is { t: Task; d: Date } => Boolean(x.d) && diffDays(x.d!, now) >= -7)
      .sort((a, b) => a.d.getTime() - b.d.getTime())
      .map(({ t, d }) => `- ${label(d)}${d < from ? " (en retard)" : ""} : ${t.text}${t.pageTitle ? ` (page « ${t.pageTitle} »)` : ""}`);
    const busy = occurrences(events, from, to).map((o) =>
      o.ev.allDay
        ? `- ${ymd(o.start)} toute la journée : ${o.ev.title} (${kindOf(o.ev.kind).label})`
        : `- ${ymd(o.start)} ${hhmm(o.start)}–${hhmm(o.end)} : ${o.ev.title} (${kindOf(o.ev.kind).label})`,
    );
    const none = "- aucun";
    const prompt = [
      `Nous sommes le ${label(now)}, il est ${hhmm(now)}.`,
      `Planifie mes séances de révision du ${ymd(from)} au ${ymd(addDays(to, -1))} (${settings.days} jours).`,
      "",
      "Règles :",
      `- Au plus ${settings.maxHours} h de révision par jour, entre ${settings.from} h et ${settings.to} h.`,
      "- Aucune séance ne chevauche un créneau occupé (liste ci-dessous) ; aucune séance ne commence avant maintenant.",
      "- Séances de 45 min à 2 h, avec au moins 15 min de pause entre deux séances. Horaires ronds (quarts d'heure).",
      "- Priorité aux examens les plus proches. Répartis les révisions d'un même cours sur plusieurs jours et prévois une dernière révision la veille de l'examen.",
      "- Prévois aussi du temps pour les tâches datées, avant leur échéance.",
      "- Titre : « Révision — <cours> : <sujet précis> ». pageTitle : le titre exact d'un cours de la liste, ou \"\" si aucun ne correspond.",
      "",
      "Examens à venir :",
      ...(upcoming.length ? upcoming : [none]),
      "",
      "Tâches datées :",
      ...(dated.length ? dated : [none]),
      "",
      "Cours (pages de l'étudiant, premier et second niveau) :",
      ...(courses.length ? courses : [none]),
      "",
      "Créneaux occupés sur la période :",
      ...(busy.length ? busy : [none]),
      "",
      'Réponds UNIQUEMENT avec ce JSON : {"sessions":[{"title":"Révision — Stratégie : 5 forces","date":"AAAA-MM-JJ","start":"HH:MM","end":"HH:MM","pageTitle":"..."}]}',
    ].join("\n");

    setPhase("running");
    setError("");
    setStarted(Date.now());
    setTick(Date.now());
    const { id, done } = startJob({
      pageId: null,
      kind: "agent",
      blockIds: [],
      mode: "insert",
      action: { id: "custom", label: "Planning", icon: "✦", instruction: "" },
      custom: "",
      label: "Planifier mes révisions",
      engine: currentEngine(),
      request: { system: SYSTEM_PLAN, prompt, images: [], attachImages: false },
    });
    jobRef.current = id;
    try {
      const text = await done;
      jobRef.current = null;
      removeJob(id);
      const data = parseJsonReply<{ sessions?: any[] }>(text);
      const busyOccs = occurrences(events, from, to).filter((o) => !o.ev.allDay);
      const list: Proposal[] = (Array.isArray(data.sessions) ? data.sessions : [])
        .filter(
          (s) =>
            s &&
            /^\d{4}-\d{2}-\d{2}$/.test(String(s.date)) &&
            /^\d{1,2}:\d{2}$/.test(String(s.start)) &&
            /^\d{1,2}:\d{2}$/.test(String(s.end)) &&
            toMin(s.end) > toMin(s.start),
        )
        .map((s, i) => {
          const page = findPage(String(s.pageTitle ?? ""));
          const day = parseYmd(s.date);
          const a = at(day, toMin(s.start));
          const b = at(day, toMin(s.end));
          return {
            key: `${i}`,
            title: String(s.title || "Révision"),
            date: s.date,
            start: minToHhmm(toMin(s.start)),
            end: minToHhmm(toMin(s.end)),
            pageId: page?.id ?? null,
            pageLabel: page ? `${page.icon ? `${page.icon} ` : ""}${page.title}` : "",
            on: true,
            clash: busyOccs.some((o) => o.start < b && o.end > a),
          };
        })
        .sort((x, y) => (x.date + x.start).localeCompare(y.date + y.start));
      if (!list.length) throw new Error("L'IA n'a proposé aucune séance. Réessaie, ou ajoute tes examens sur l'accueil.");
      setProposals(list);
      setPhase("results");
    } catch (e) {
      removeJob(id);
      jobRef.current = null;
      const message = e instanceof Error ? e.message : String(e);
      if (message === "Annulé.") return setPhase("form");
      setError(message);
      setPhase("error");
    }
  };

  const cancel = () => {
    if (jobRef.current) cancelJob(jobRef.current);
    jobRef.current = null;
    setPhase("form");
  };

  const add = async () => {
    const chosen = proposals.filter((p) => p.on);
    setSaving(true);
    setError("");
    const saved = new Set<string>();
    try {
      for (const p of chosen) {
        await saveSession(p);
        saved.add(p.key);
      }
      onAdded(chosen.length);
    } catch (e) {
      // Celles déjà enregistrées quittent la liste : réessayer ne les ajoute pas deux fois.
      setProposals((list) => list.filter((p) => !saved.has(p.key)));
      setError(`Impossible d'enregistrer : ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSaving(false);
    }
  };

  const saveSession = (p: Proposal) => {
    const day = parseYmd(p.date);
    return call("saveEvent", {
      event: {
        title: p.title,
        start: at(day, toMin(p.start)) / 1000,
        end: at(day, toMin(p.end)) / 1000,
        allDay: false,
        kind: "revision",
        pageId: p.pageId,
        recurrence: "",
        until: null,
        notes: "",
        color: "",
        done: false,
      },
    });
  };

  const close = () => {
    if (jobRef.current) cancelJob(jobRef.current);
    jobRef.current = null;
    onClose();
  };

  useEscape(close);

  const chosen = proposals.filter((p) => p.on).length;
  const seconds = Math.max(0, Math.round((tick - started) / 1000));

  return (
    <div className="overlay sx-overlay sx" onMouseDown={close}>
      <div className="sx-dialog plan-dialog plan-planner" role="dialog" aria-label="Planifier mes révisions" onMouseDown={(e) => e.stopPropagation()}>
        <div className="sx-dialog-head">
          <h2 className="sx-dialog-title plan-planner-title">
            <Sparkles size={15} /> Planifier mes révisions
          </h2>
          <button className="sx-icon" onClick={close} aria-label="Fermer" autoFocus={phase === "form"}>
            <X size={16} />
          </button>
        </div>

        {(phase === "form" || phase === "error") && (
          <>
            <div className="sx-dialog-body plan-phase">
              <p className="plan-help">
                L'IA lit tes examens, tes tâches datées, tes cours et ton agenda, puis propose des séances sur tes créneaux libres. Tu choisis ce que tu
                gardes.
              </p>
              <div className="sx-group">
                <div className="sx-row">
                  <span className="sx-row-text">Période</span>
                  <div className="sx-row-ctl">
                    <div className="sx-seg" style={{ "--i": settings.days === 14 ? 1 : 0, "--n": 2 } as CSSProperties}>
                      {([7, 14] as const).map((n) => (
                        <button key={n} className={settings.days === n ? "on" : ""} onClick={() => setSettings({ ...settings, days: n })}>
                          {n} jours
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="sx-row">
                  <span className="sx-row-text">
                    Heures de révision max par jour
                    <small>Sans compter tes cours.</small>
                  </span>
                  <span className="sx-row-ctl plan-fields">
                    <NumField min={1} max={10} value={settings.maxHours} onChange={(n) => setSettings((s) => ({ ...s, maxHours: n }))} label="Heures max par jour" />
                    <span className="plan-unit">h</span>
                  </span>
                </div>
                <div className="sx-row">
                  <span className="sx-row-text">
                    Plage de travail
                    <small>Tes événements existants sont évités.</small>
                  </span>
                  <span className="sx-row-ctl plan-fields">
                    <NumField min={6} max={22} value={settings.from} onChange={(n) => setSettings((s) => ({ ...s, from: n }))} label="De" />
                    <span className="plan-unit">h à</span>
                    <NumField min={7} max={23} value={settings.to} onChange={(n) => setSettings((s) => ({ ...s, to: n }))} label="À" />
                    <span className="plan-unit">h</span>
                  </span>
                </div>
              </div>
              {exams.filter((e) => e.date >= ymd(Date.now())).length === 0 && (
                <p className="sx-note plan-hint">Aucun examen à venir : ajoute tes partiels dans le widget Examens de l'accueil pour un meilleur planning.</p>
              )}
              {phase === "error" && <p className="sx-note error plan-error">{error}</p>}
            </div>
            <div className="sx-dialog-foot">
              <button className="sx-btn" onClick={close}>
                Annuler
              </button>
              <button className="sx-btn primary" onClick={() => void run()} disabled={settings.to <= settings.from}>
                <Sparkles size={14} /> {phase === "error" ? "Réessayer" : "Proposer un planning"}
              </button>
            </div>
          </>
        )}

        {phase === "running" && (
          <div className="plan-running">
            <span className="sx-spin" />
            <span className="plan-running-text">
              {ENGINE_LABEL[currentEngine()]} prépare ton planning… <span className="plan-secs">{seconds} s</span>
            </span>
            <button className="sx-btn" onClick={cancel}>
              Annuler
            </button>
          </div>
        )}

        {phase === "results" && (
          <>
            <div className="sx-dialog-body plan-phase">
              <p className="plan-help">
                {proposals.length} séance{proposals.length > 1 ? "s" : ""} proposée{proposals.length > 1 ? "s" : ""}. Décoche celles que tu ne veux pas.
              </p>
              <div className="plan-proposals">
                {proposals.map((p, i) => (
                  <label key={p.key} className={`plan-proposal${p.on ? "" : " off"}`} style={{ animationDelay: `${Math.min(i, 14) * 30}ms` }}>
                    <input
                      className="plan-box"
                      type="checkbox"
                      checked={p.on}
                      onChange={(e) => setProposals((list) => list.map((x) => (x.key === p.key ? { ...x, on: e.target.checked } : x)))}
                    />
                    <span className="plan-proposal-when">
                      {F_DAY_SHORT.format(parseYmd(p.date))}
                      <small>
                        {p.start} – {p.end}
                      </small>
                    </span>
                    <span className="plan-proposal-what">
                      <span className="ellipsis">{p.title}</span>
                      <small className="ellipsis">
                        {p.pageLabel || "Sans cours lié"}
                        {p.clash && <em> · chevauche un événement</em>}
                      </small>
                    </span>
                  </label>
                ))}
              </div>
            </div>
            {error && <p className="sx-note error plan-error">{error}</p>}
            <div className="sx-dialog-foot">
              <button className="sx-btn quiet" onClick={() => setPhase("form")}>
                Modifier les réglages
              </button>
              <span className="sx-gap" />
              <button className="sx-btn primary" onClick={() => void add()} disabled={!chosen || saving}>
                {saving && <span className="sx-spin" />} Ajouter au planning ({chosen})
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
