import "./screens-base.css";
import "./screens-tasks.css";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ArrowUp, CalendarDays, FileText, Inbox, ListChecks } from "lucide-react";
import { call, type PageMeta } from "./bridge";
import { Detections } from "./Detections";
import "./detections.css";

type Task = {
  pageId: string;
  pageTitle: string;
  pageIcon: string;
  blockId: string;
  text: string;
  checked: boolean;
};

const DAY = 86400000;
const MONTHS = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"];
const WEEKDAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];

const normalize = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

/** Repère une échéance dans le texte : 12/10, 12/10/2026, « le 12 octobre », demain, vendredi… */
export function dueDate(text: string, today = new Date()): Date | null {
  const t = normalize(text);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const numeric = t.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (numeric) {
    const year = numeric[3] ? (numeric[3].length === 2 ? 2000 + Number(numeric[3]) : Number(numeric[3])) : start.getFullYear();
    const date = new Date(year, Number(numeric[2]) - 1, Number(numeric[1]));
    if (!numeric[3] && date.getTime() < start.getTime() - 60 * DAY) date.setFullYear(year + 1);
    return isNaN(date.getTime()) ? null : date;
  }
  const named = t.match(new RegExp(`\\b(\\d{1,2})(?:er)?\\s+(${MONTHS.join("|")})\\b`));
  if (named) {
    const date = new Date(start.getFullYear(), MONTHS.indexOf(named[2]), Number(named[1]));
    if (date.getTime() < start.getTime() - 60 * DAY) date.setFullYear(date.getFullYear() + 1);
    return date;
  }
  if (/\baujourd'?hui\b|\bce soir\b/.test(t)) return start;
  if (/\bapres-demain\b/.test(t)) return new Date(start.getTime() + 2 * DAY);
  if (/\bdemain\b/.test(t)) return new Date(start.getTime() + DAY);
  const weekday = t.match(new RegExp(`\\b(${WEEKDAYS.join("|")})\\b`));
  if (weekday) {
    const target = WEEKDAYS.indexOf(weekday[1]);
    const diff = (target - start.getDay() + 7) % 7 || 7;
    return new Date(start.getTime() + diff * DAY);
  }
  return null;
}

function group(date: Date | null, today: Date) {
  if (!date) return "Sans date";
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const diff = Math.round((date.getTime() - start) / DAY);
  if (diff < 0) return "En retard";
  if (diff === 0) return "Aujourd'hui";
  if (diff === 1) return "Demain";
  if (diff < 7) return "Cette semaine";
  return "Plus tard";
}

const ORDER = ["En retard", "Aujourd'hui", "Demain", "Cette semaine", "Plus tard", "Sans date"];
const keyOf = (task: Task) => `${task.pageId}:${task.blockId}`;
/** Temps laissé à la coche pour s'animer avant que la tâche ne quitte la liste. */
const LEAVE_MS = 620;

export function Tasks({ onOpenPage, pages = [], onChanged }: { onOpenPage(id: string): void; pages?: PageMeta[]; onChanged?(): void }) {
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [draft, setDraft] = useState("");
  const [date, setDate] = useState("");
  const [target, setTarget] = useState("");
  const [leaving, setLeaving] = useState<Set<string>>(() => new Set());
  const input = useRef<HTMLInputElement>(null);
  const timers = useRef<number[]>([]);

  const reload = () => call<Task[]>("allTasks").then(setTasks);
  useEffect(() => {
    void reload();
    input.current?.focus();
    return () => timers.current.forEach((t) => window.clearTimeout(t));
  }, []);

  const add = async () => {
    const text = draft.trim();
    if (!text) return;
    const [y, m, d] = date.split("-");
    const full = date && !dueDate(text) ? `${text} — ${d}/${m}${y !== String(new Date().getFullYear()) ? `/${y}` : ""}` : text;
    await call("addTask", { text: full, pageId: target || undefined });
    setDraft("");
    setDate("");
    await reload();
    onChanged?.();
  };

  const groups = useMemo(() => {
    const today = new Date();
    const map = new Map<string, { task: Task; date: Date | null }[]>();
    for (const task of tasks ?? []) {
      if (task.checked && !showDone) continue;
      const date = dueDate(task.text, today);
      const name = task.checked ? "Faites" : group(date, today);
      map.set(name, [...(map.get(name) ?? []), { task, date }]);
    }
    for (const list of map.values()) list.sort((a, b) => (a.date?.getTime() ?? Infinity) - (b.date?.getTime() ?? Infinity));
    return [...ORDER, "Faites"].filter((g) => map.has(g)).map((g) => ({ name: g, items: map.get(g)! }));
  }, [tasks, showDone]);

  const flip = (task: Task) => setTasks((list) => list?.map((t) => (t.blockId === task.blockId ? { ...t, checked: !t.checked } : t)) ?? null);

  const toggle = async (task: Task) => {
    const key = keyOf(task);
    if (leaving.has(key)) return;
    // Cochée alors que les tâches faites sont masquées : on laisse la coche se dessiner, puis la ligne s'en va.
    if (!task.checked && !showDone) {
      setLeaving((s) => new Set(s).add(key));
      timers.current.push(
        window.setTimeout(() => {
          flip(task);
          setLeaving((s) => {
            const next = new Set(s);
            next.delete(key);
            return next;
          });
        }, LEAVE_MS),
      );
    } else flip(task);
    await call("setTaskChecked", { pageId: task.pageId, blockId: task.blockId, checked: !task.checked });
  };

  const open = (tasks ?? []).filter((t) => !t.checked).length - leaving.size;
  const canAdd = Boolean(draft.trim());
  let row = 0;

  return (
    <div className="sx-screen sx tk">
      <div className="sx-page">
        <header className="sx-head">
          <h1 className="sx-title">Tâches</h1>
          {tasks && <span className="sx-count">{open > 0 ? `${open} à faire` : "Tout est fait"}</span>}
          <span className="sx-gap" />
          <label className="tk-show">
            <span>Afficher les faites</span>
            <input className="sx-switch" type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} />
          </label>
        </header>
        <p className="sx-sub">Toutes les cases à cocher de tes pages, rangées par échéance.</p>

        <form
          className={`tk-new${canAdd ? " ready" : ""}`}
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <input
            ref={input}
            className="tk-new-input"
            value={draft}
            placeholder="Nouvelle tâche… ex. Rendre le dossier de stratégie vendredi"
            onChange={(e) => setDraft(e.target.value)}
            aria-label="Nouvelle tâche"
          />
          <div className="tk-new-meta">
            <label className={`tk-chip${date ? " set" : ""}`} title="Échéance">
              <CalendarDays size={14} />
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Échéance" />
            </label>
            <label className="tk-chip" title="Page où ranger la tâche">
              <Inbox size={14} />
              <select value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Page où ranger la tâche">
                <option value="">Tâches</option>
                {pages
                  .filter((p) => p.title && p.title !== "Tâches")
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.icon ? `${p.icon} ` : ""}
                      {p.title}
                    </option>
                  ))}
              </select>
            </label>
            <span className="sx-gap" />
            <button type="submit" className="tk-add" disabled={!canAdd} aria-label="Ajouter la tâche" title="Ajouter (↵)">
              <ArrowUp size={15} strokeWidth={2.2} />
            </button>
          </div>
        </form>
        <p className="tk-hint">
          Une date dans le texte planifie la tâche : « 12/10 », « demain », « vendredi », « le 3 novembre ». Dans une page, tape « [] » pour créer une case.
        </p>

        <Detections onOpenPage={onOpenPage} onAdded={() => void reload().then(() => onChanged?.())} />

        {tasks && groups.length === 0 && (
          <div className="sx-empty">
            <span className="sx-empty-icon">
              <ListChecks size={20} strokeWidth={1.6} />
            </span>
            <p className="sx-empty-title">Aucune tâche pour l'instant</p>
            <p>Écris-en une ci-dessus, ou coche « [] » dans n'importe quelle page.</p>
          </div>
        )}

        {groups.map((g) => (
          <section key={g.name} className={`tk-group${g.name === "En retard" ? " late" : ""}${g.name === "Faites" ? " done" : ""}`}>
            <h2 className="tk-group-head">
              {g.name}
              <span>{g.items.length}</span>
            </h2>
            {g.items.map(({ task, date }) => {
              const key = keyOf(task);
              const gone = leaving.has(key);
              const checked = task.checked || gone;
              return (
                <div
                  key={key}
                  className={`tk-row${checked ? " checked" : ""}${gone ? " leaving" : ""}`}
                  style={{ "--d": `${Math.min(row++, 14) * 22}ms` } as CSSProperties}
                >
                  <input className="tk-box" type="checkbox" checked={checked} onChange={() => void toggle(task)} aria-label={task.text} />
                  <button className="tk-text" onClick={() => onOpenPage(task.pageId)}>
                    {task.text}
                  </button>
                  {date && <span className="tk-date">{date.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" })}</span>}
                  <button className="tk-page" onClick={() => onOpenPage(task.pageId)} title={task.pageTitle || "Sans titre"}>
                    {task.pageIcon ? <span className="tk-page-icon">{task.pageIcon}</span> : <FileText size={12} />}
                    <span className="ellipsis">{task.pageTitle || "Sans titre"}</span>
                  </button>
                </div>
              );
            })}
          </section>
        ))}
      </div>
    </div>
  );
}
