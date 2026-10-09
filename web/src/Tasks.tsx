import { useEffect, useMemo, useState } from "react";
import { call } from "./bridge";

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

export function Tasks({ onOpenPage }: { onOpenPage(id: string): void }) {
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [showDone, setShowDone] = useState(false);

  useEffect(() => {
    call<Task[]>("allTasks").then(setTasks);
  }, []);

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
        Toutes les cases à cocher de tes pages ({open} à faire). Écris une date dans la tâche pour la planifier : « 12/10 »,
        « demain », « vendredi », « le 3 novembre ».
      </p>
      {tasks && groups.length === 0 && <div className="view-empty">Aucune tâche. Tape « [] » dans une page pour en créer une.</div>}
      {groups.map((g) => (
        <section key={g.name} className={`task-group${g.name === "En retard" ? " late" : ""}`}>
          <h2>
            {g.name} <span>{g.items.length}</span>
          </h2>
          {g.items.map(({ task, date }) => (
            <div key={task.blockId} className={`task${task.checked ? " done" : ""}`}>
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
