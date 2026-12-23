import "./screens-base.css";
import "./screens-tasks.css";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ArrowUp, CalendarDays, FileText, Inbox, ListChecks } from "lucide-react";
import { call, type PageMeta } from "./bridge";
import { DAY, datedTask, dueDate, startOfDay, useToday } from "./dates";
import { addTask, setTaskChecked } from "./notesSync";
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

function group(date: Date | null, today: Date) {
  if (!date) return "Sans date";
  const start = startOfDay(today).getTime();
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

export function Tasks({ onOpenPage, pages = [] }: { onOpenPage(id: string): void; pages?: PageMeta[] }) {
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [draft, setDraft] = useState("");
  const [date, setDate] = useState("");
  const [target, setTarget] = useState("");
  const [leaving, setLeaving] = useState<Set<string>>(() => new Set());
  const today = useToday();
  const input = useRef<HTMLInputElement>(null);
  const [failed, setFailed] = useState(false);
  const timers = useRef<number[]>([]);

  const reload = () => call<Task[]>("allTasks").then(setTasks);
  useEffect(() => {
    void reload();
    const focus = () => input.current?.focus();
    focus();
    // ⌥⌘T alors qu'on est déjà sur cet écran.
    window.addEventListener("amphi-new-task", focus);
    return () => {
      window.removeEventListener("amphi-new-task", focus);
      timers.current.forEach((t) => window.clearTimeout(t));
    };
  }, []);

  const add = async () => {
    const text = draft.trim();
    if (!text) return;
    // Le champ se vide tout de suite : on peut enchaîner, et un double ↵ n'ajoute pas deux fois la tâche.
    const chosen = date ? new Date(`${date}T12:00:00`) : null;
    setDraft("");
    setDate("");
    setFailed(false);
    try {
      await addTask(datedTask(text, chosen), target);
    } catch {
      setDraft((now) => now || text);
      setDate((now) => now || date);
      setFailed(true);
      return;
    }
    await reload();
  };

  const groups = useMemo(() => {
    const map = new Map<string, { task: Task; date: Date | null }[]>();
    for (const task of tasks ?? []) {
      if (task.checked && !showDone) continue;
      const date = dueDate(task.text, today);
      const name = task.checked ? "Faites" : group(date, today);
      map.set(name, [...(map.get(name) ?? []), { task, date }]);
    }
    for (const list of map.values()) list.sort((a, b) => (a.date?.getTime() ?? Infinity) - (b.date?.getTime() ?? Infinity));
    return [...ORDER, "Faites"].filter((g) => map.has(g)).map((g) => ({ name: g, items: map.get(g)! }));
  }, [tasks, showDone, today]);

  // L'état voulu, pas l'inverse de l'actuel : la liste a pu être relue entre-temps.
  const mark = (task: Task, checked: boolean) => setTasks((list) => list?.map((t) => (keyOf(t) === keyOf(task) ? { ...t, checked } : t)) ?? null);

  const toggle = async (task: Task) => {
    const key = keyOf(task);
    if (leaving.has(key)) return;
    // Cochée alors que les tâches faites sont masquées : on laisse la coche se dessiner, puis la ligne s'en va.
    if (!task.checked && !showDone) {
      setLeaving((s) => new Set(s).add(key));
      timers.current.push(
        window.setTimeout(() => {
          mark(task, true);
          setLeaving((s) => {
            const next = new Set(s);
            next.delete(key);
            return next;
          });
        }, LEAVE_MS),
      );
    } else mark(task, !task.checked);
    await setTaskChecked(task, !task.checked);
  };

  const open = (tasks ?? []).filter((t) => !t.checked && !leaving.has(keyOf(t))).length;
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
                  // Un tableau blanc n'a pas de cases à cocher : y ranger une tâche remplacerait le dessin.
                  .filter((p) => p.title && p.title !== "Tâches" && p.view !== "board")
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
        {failed && (
          <p className="sx-note error" role="alert">
            La tâche n'a pas pu être ajoutée{target ? " à cette page. Choisis-en une autre, puis réessaie." : ". Réessaie dans un instant."}
          </p>
        )}
        <p className="tk-hint">
          Une date dans le texte planifie la tâche : « 12/10 », « demain », « vendredi », « le 3 novembre ». Dans une page, tape « [] » pour créer une case.
        </p>

        <Detections onOpenPage={onOpenPage} onAdded={() => void reload()} />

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
