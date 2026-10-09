import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, Plus } from "lucide-react";
import { call, type PageMeta } from "./bridge";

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

export function Tasks({ onOpenPage, pages = [], onChanged }: { onOpenPage(id: string): void; pages?: PageMeta[]; onChanged?(): void }) {
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [draft, setDraft] = useState("");
  const [date, setDate] = useState("");
  const [target, setTarget] = useState("");
  const input = useRef<HTMLInputElement>(null);

  const reload = () => call<Task[]>("allTasks").then(setTasks);
  useEffect(() => {
    void reload();
    input.current?.focus();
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

  const toggle = async (task: Task) => {
    setTasks((list) => list?.map((t) => (t.blockId === task.blockId ? { ...t, checked: !t.checked } : t)) ?? null);
    await call("setTaskChecked", { pageId: task.pageId, blockId: task.blockId, checked: !task.checked });
  };

  const open = (tasks ?? []).filter((t) => !t.checked).length;

  return (
    <div className="view">
      <div className="view-head">
        <h1 className="view-title">Tâches</h1>
        <label className="view-option">
          <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Afficher les tâches faites
        </label>
      </div>
      <p className="view-sub">
        Toutes les cases à cocher de tes pages ({open} à faire). Une date dans le texte planifie la tâche : « 12/10 », « demain »,
        « vendredi », « le 3 novembre ». Dans une page, tape « [] » pour créer une case à cocher.
      </p>
      <form
        className="task-new"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <Plus size={16} />
        <input ref={input} value={draft} placeholder="Nouvelle tâche… (ex. Rendre le dossier de stratégie vendredi)" onChange={(e) => setDraft(e.target.value)} />
        <label className="task-date-input" title="Échéance">
          <CalendarDays size={15} />
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <select value={target} onChange={(e) => setTarget(e.target.value)} title="Page où ranger la tâche">
          <option value="">📥 Tâches</option>
          {pages
            .filter((p) => p.title && p.title !== "Tâches")
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.icon ? `${p.icon} ` : ""}
                {p.title}
              </option>
            ))}
        </select>
        <button type="submit" className="primary" disabled={!draft.trim()}>
          Ajouter
        </button>
      </form>
      {tasks && groups.length === 0 && <div className="view-empty">Aucune tâche pour l'instant.</div>}
      {groups.map((g) => (
        <section key={g.name} className={`task-group${g.name === "En retard" ? " late" : ""}`}>
          <h2>
            {g.name} <span>{g.items.length}</span>
          </h2>
          {g.items.map(({ task, date }, i) => (
            <div key={`${task.pageId}:${task.blockId ?? i}`} className={`task${task.checked ? " done" : ""}`}>
              <input type="checkbox" checked={task.checked} onChange={() => toggle(task)} aria-label={task.text} />
              <button className="task-text" onClick={() => onOpenPage(task.pageId)}>
                {task.text}
              </button>
              {date && <span className="task-date">{date.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" })}</span>}
              <button className="task-page" onClick={() => onOpenPage(task.pageId)}>
                {task.pageIcon || "📄"} {task.pageTitle || "Sans titre"}
              </button>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
