import "./agents.css";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX, type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import {
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FilePen,
  FilePlus2,
  Undo2,
  Globe,
  ListChecks,
  PanelLeft,
  Plus,
  RotateCcw,
  Search,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { ENGINE_LABEL, setEngine, useAgentStatus, useEngine, useJobs, type Engine, type Job } from "./ai";
import { call, composing, type FileMeta, type PageMeta, type SearchHit } from "./bridge";
import { FileGlyph, hasText, PageGlyph } from "./icons";
import { fileToBase64 } from "./PageEditor";
import { undoEdits } from "./agentEdits";
import { useFollow } from "./useFollow";
import {
  active,
  cancelRun,
  citedSources,
  copyText,
  createPageFrom,
  createRun,
  deleteThread,
  displayMarkdown,
  duration,
  EXAMPLES,
  isBusy,
  isLoaded,
  liveStatus,
  loadRuns,
  MISSION,
  MISSIONS,
  normalize,
  pageFallbackTitle,
  parseScope,
  patchRun,
  persist,
  quizMarkdown,
  relaunch,
  relaunchedAt,
  setHooks,
  since,
  useNow,
  useRuns,
  type MissionId,
  type Run,
  type Scope,
  type ScopeFile,
  type ScopePage,
} from "./agentsCore";

type Props = { pages: PageMeta[]; currentPageId: string | null; onOpenPage(id: string): void; onPagesChanged(): void };
type Launch = (kind: MissionId, text: string, scope: Scope) => void;

/**
 * Écran Agents : une conversation au centre, l'historique sur le côté (ou en tiroir quand la place manque).
 * Le moteur (sources, prompts, exécution) vit dans agentsCore.
 */
export function AgentsView({ pages, currentPageId, onOpenPage, onPagesChanged }: Props): JSX.Element {
  const runs = useRuns();
  const jobs = useJobs();
  const [selected, setSelected] = useState<string | null>(null);
  const [drawer, setDrawer] = useState(false);

  useEffect(() => setHooks(pages, onPagesChanged), [pages, onPagesChanged]);
  useEffect(() => {
    if (!isLoaded()) void loadRuns();
  }, []);

  const threads = useMemo(() => {
    const groups = new Map<string, Run[]>();
    for (const run of runs) groups.set(run.thread, [...(groups.get(run.thread) ?? []), run]);
    return [...groups.values()]
      .map((list) => list.sort((a, b) => a.createdAt - b.createdAt))
      .sort((a, b) => b[b.length - 1].createdAt - a[a.length - 1].createdAt);
  }, [runs]);

  const elsewhere = jobs.filter((j) => (j.kind === "block" || j.kind === "page") && (j.status === "running" || j.status === "queued"));
  const anyBusy = runs.some((r) => r.status === "queued" || r.status === "running") || elsewhere.length > 0;
  const now = useNow(anyBusy);
  const open = selected ? (threads.find((t) => t[0].thread === selected) ?? null) : null;

  const pick = (thread: string | null) => {
    setSelected(thread);
    setDrawer(false);
  };

  return (
    <div className="ax-wrap">
      <div
        className={`ax${drawer ? " drawer-open" : ""}${threads.length || elsewhere.length ? "" : " no-history"}`}
        onKeyDown={(e) => {
          if (e.key !== "Escape" || e.defaultPrevented) return;
          const typing = e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement;
          if (drawer) setDrawer(false);
          else if (!typing && selected) pick(null);
          else return;
          e.preventDefault();
        }}
      >
        <aside className="ax-rail" aria-label="Historique des missions">
          <HistoryList
            threads={threads}
            jobs={jobs}
            elsewhere={elsewhere}
            pages={pages}
            now={now}
            selected={selected}
            onPick={pick}
            onOpenPage={onOpenPage}
            onClose={() => setDrawer(false)}
          />
        </aside>
        <div className="ax-scrim" onMouseDown={() => setDrawer(false)} aria-hidden />

        <main className="ax-main">
          <header className="ax-top">
            <button className="ax-icon ax-rail-toggle" onClick={() => setDrawer(true)} title="Historique" aria-label="Afficher l'historique">
              <PanelLeft size={16} />
            </button>
            <div className="ax-top-title ellipsis" key={open?.[0].thread ?? "new"}>
              {open ? open[0].title || MISSION[open[0].kind].label : ""}
            </div>
            {open && (
              <>
                <button
                  className="ax-icon"
                  title="Supprimer la conversation"
                  aria-label="Supprimer la conversation"
                  onClick={async () => {
                    if (await deleteThread(open[0].thread)) pick(null);
                  }}
                >
                  <Trash2 size={15} />
                </button>
                <button className="ax-ghost" onClick={() => pick(null)}>
                  <Plus size={14} /> Nouveau
                </button>
              </>
            )}
          </header>

          {open ? (
            <Thread key={open[0].thread} runs={open} jobs={jobs} pages={pages} now={now} onOpenPage={onOpenPage} />
          ) : (
            <Start
              pages={pages}
              currentPageId={currentPageId}
              threads={threads}
              jobs={jobs}
              now={now}
              onLaunch={(kind, text, scope) => pick(createRun(kind, text, scope).thread)}
              onPick={pick}
            />
          )}
        </main>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Accueil : une question, un compositeur, trois idées.

function Start(props: {
  pages: PageMeta[];
  currentPageId: string | null;
  threads: Run[][];
  jobs: Job[];
  now: number;
  onLaunch: Launch;
  onPick(thread: string): void;
}) {
  const [preset, setPreset] = useState<Preset | null>(null);
  const recents = props.threads.slice(0, 4);
  return (
    <div className="ax-scroll">
      <div className="ax-start">
        <h1 className="ax-hello">Que veux-tu faire avec tes cours&nbsp;?</h1>
        <Composer pages={props.pages} currentPageId={props.currentPageId} placement="below" autoFocus preset={preset} onLaunch={props.onLaunch} />
        <div className="ax-ideas">
          {EXAMPLES.map((ex, i) => {
            const Icon = MISSION[ex.mission].Icon;
            return (
              <button
                key={ex.text}
                className="ax-idea"
                style={{ animationDelay: `${120 + i * 50}ms` }}
                onClick={() => setPreset({ mission: ex.mission, text: ex.consigne, n: Date.now() })}
              >
                <Icon size={14} aria-hidden />
                <span className="ellipsis">{ex.text}</span>
                <ArrowUpRight size={14} className="ax-idea-go" aria-hidden />
              </button>
            );
          })}
        </div>
        {recents.length > 0 && (
          <div className="ax-recents">
            <div className="ax-label">Récents</div>
            {recents.map((t) => (
              <div
                key={t[0].thread}
                className="ax-hitem"
                onContextMenu={(e) => {
                  e.preventDefault();
                  void deleteThread(t[0].thread);
                }}
              >
                <button className="ax-hrow" onClick={() => props.onPick(t[0].thread)}>
                  <StatusDot run={t[t.length - 1]} jobs={props.jobs} />
                  <span className="ellipsis">{t[0].title || MISSION[t[0].kind].label}</span>
                  <span className="ax-time">{since(t[t.length - 1].createdAt, props.now)}</span>
                </button>
                <button className="ax-hdel" title="Supprimer la conversation" aria-label="Supprimer la conversation" onClick={() => void deleteThread(t[0].thread)}>
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Conversation

function Thread({ runs, jobs, pages, now, onOpenPage }: { runs: Run[]; jobs: Job[]; pages: PageMeta[]; now: number; onOpenPage(id: string): void }) {
  const root = runs[0];
  const last = runs[runs.length - 1];
  const scroller = useRef<HTMLDivElement>(null);
  useFollow(scroller, runs.length, `${last.status}${jobs.find((j) => j.id === active.get(last.id))?.partial?.length ?? 0}`);

  const scopeKey = (run: Run) => {
    const s = parseScope(run.scope);
    return [...s.pages.map((p) => p.id + (p.children ? "+" : "")), ...s.files.map((f) => f.id), s.web ? "web" : ""].sort().join(",");
  };

  return (
    <>
      <div className="ax-scroll" ref={scroller}>
        <div className="ax-thread">
          {runs.map((run, i) => (
            <Turn
              key={run.id}
              run={run}
              showSources={i === 0 || scopeKey(run) !== scopeKey(runs[i - 1])}
              last={i === runs.length - 1}
              jobs={jobs}
              pages={pages}
              now={now}
              onOpenPage={onOpenPage}
            />
          ))}
        </div>
      </div>
      <div className="ax-dock">
        <Composer
          pages={pages}
          currentPageId={null}
          placement="above"
          followUp
          initial={parseScope(last.scope)}
          draftKey={root.thread}
          onLaunch={(kind, text, scope) => createRun(kind, text, scope, root.thread)}
        />
      </div>
    </>
  );
}

function Turn(props: { run: Run; showSources: boolean; last: boolean; jobs: Job[]; pages: PageMeta[]; now: number; onOpenPage(id: string): void }) {
  const { run, jobs, pages, now, onOpenPage } = props;
  const scope = parseScope(run.scope);
  const M = MISSION[run.kind] ?? MISSION.free;
  const live = liveStatus(run, jobs);
  const other: Engine = run.engine === "claude" ? "codex" : "claude";

  return (
    <section className={`ax-turn${props.last ? " last" : ""}`}>
      <div className="ax-q">
        {props.showSources && <SourcePills scope={scope} pages={pages} onOpenPage={onOpenPage} />}
        {(run.prompt || run.kind !== "ask") && (
          <div className="ax-bubble">
            {run.kind !== "ask" && (
              <span className="ax-kind">
                <M.Icon size={12} aria-hidden /> {M.label}
              </span>
            )}
            {run.prompt && <p>{run.prompt}</p>}
          </div>
        )}
      </div>

      <div className="ax-a">
        {isBusy(live.status) && <Live run={run} job={jobs.find((j) => j.id === active.get(run.id))} status={live.status} startedAt={live.startedAt} now={now} scope={scope} />}

        {run.status === "error" && (
          <div className="ax-error appear" role="alert">
            <p>{run.error}</p>
            <div className="ax-row">
              <button className="ax-pill strong" onClick={() => relaunch(run.id, other)}>
                Essayer avec {ENGINE_LABEL[other]}
              </button>
              <button className="ax-pill" onClick={() => relaunch(run.id, run.engine)}>
                <RotateCcw size={13} aria-hidden /> Relancer
              </button>
            </div>
          </div>
        )}

        {run.status === "cancelled" && (
          <div className="ax-row appear">
            <span className="ax-muted">Arrêtée.</span>
            <button className="ax-pill" onClick={() => relaunch(run.id)}>
              <RotateCcw size={13} aria-hidden /> Relancer
            </button>
          </div>
        )}

        {run.status === "done" && <Answer run={run} scope={scope} pages={pages} onOpenPage={onOpenPage} cascade={!streamed.has(run.id)} />}
      </div>
    </section>
  );
}

/** Réponses déjà vues s'écrire en direct : pas de seconde animation d'arrivée. */
const streamed = new Set<string>();

/** Pendant le travail : le texte qui s'écrit (Claude l'envoie mot à mot), puis l'étape en cours. */
function Live(props: { run: Run; job?: Job; status: string; startedAt: number; now: number; scope: Scope }) {
  const partial = MISSION[props.run.kind]?.output !== "quiz" ? (props.job?.partial ?? "") : "";
  if (partial) streamed.add(props.run.id);
  return (
    <>
      {partial && (
        <div className="ax-live">
          <Prose text={displayMarkdown(partial)} live />
        </div>
      )}
      {!partial && (props.status === "preparing" || props.status === "running") && <Reading scope={props.scope} edit={props.run.kind === "edit"} />}
      <Thinking {...props} writing={Boolean(partial)} />
    </>
  );
}

/** Les fichiers que l'agent est en train de lire (ou de modifier) : un reflet passe sur chacun, tour à tour. */
function Reading({ scope, edit }: { scope: Scope; edit: boolean }) {
  const items = [
    ...scope.pages.map((p) => ({ key: p.id, label: p.title || "Sans titre", icon: <PageGlyph page={p} folder={p.children} size={13} />, more: p.children })),
    ...scope.files.map((f) => ({ key: f.id, label: f.name, icon: <FileGlyph ext={f.ext} size={13} />, more: false })),
  ];
  if (!items.length) return null;
  const shown = items.slice(0, 6);
  return (
    <div className={`ax-reading${edit ? " edit" : ""}`} aria-hidden>
      {shown.map((item, i) => (
        <span key={item.key} className="ax-file" style={{ "--i": i, "--n": shown.length } as React.CSSProperties}>
          {item.icon}
          <span className="ellipsis">{item.label}</span>
          {item.more && <span className="ax-file-more">+ sous-pages</span>}
        </span>
      ))}
      {items.length > shown.length && <span className="ax-file rest">+{items.length - shown.length}</span>}
    </div>
  );
}

const STEP_LABEL: Record<string, string> = { think: "réfléchit", search: "cherche sur le web", read: "lit une page web", tool: "consulte un outil" };

function Thinking({ run, job, status, startedAt, now, scope, writing }: { run: Run; job?: Job; status: string; startedAt: number; now: number; scope: Scope; writing?: boolean }) {
  const n = scope.pages.length + scope.files.length;
  const elapsed = Math.max(0, (now - startedAt) / 1000);
  let label: string;
  if (status === "preparing") label = n ? `Lecture de ${n} source${n > 1 ? "s" : ""}` : "Préparation";
  else if (status === "queued") label = "En attente d'un agent libre";
  else if (writing) label = `${ENGINE_LABEL[run.engine]} écrit`;
  else if (job?.step && STEP_LABEL[job.step]) label = `${ENGINE_LABEL[run.engine]} ${STEP_LABEL[job.step]}`;
  else label = `${ENGINE_LABEL[run.engine]} ${elapsed < 4 && n ? "lit tes notes" : "réfléchit"}`;
  return (
    <div className={`ax-thinking${writing ? " small" : ""}`} aria-live="polite">
      <span className={`ax-orb engine-${run.engine}`} aria-hidden />
      <span className="ax-shimmer" key={label}>
        {label}…
      </span>
      {status === "running" && <span className="ax-time">{duration(elapsed)}</span>}
      <button className="ax-stop" onClick={() => cancelRun(run.id)} title="Arrêter" aria-label="Arrêter">
        <Square size={8} fill="currentColor" aria-hidden />
      </button>
    </div>
  );
}

function Answer({ run, scope, pages, onOpenPage, cascade }: { run: Run; scope: Scope; pages: PageMeta[]; onOpenPage(id: string): void; cascade: boolean }) {
  const M = MISSION[run.kind] ?? MISSION.free;
  const [copied, setCopied] = useState(false);
  const [creating, setCreating] = useState(false);
  const [note, setNote] = useState("");
  const [undoing, setUndoing] = useState(false);
  const edited = scope.edited ?? [];
  const changes = edited.reduce((n, p) => n + p.applied, 0);
  const undone = edited.length > 0 && edited.every((p) => !p.applied || p.undone);
  const undo = async () => {
    setUndoing(true);
    try {
      const next = await undoEdits(edited);
      patchRun(run.id, { scope: JSON.stringify({ ...scope, edited: next }) });
      persist(run.id);
    } finally {
      setUndoing(false);
    }
  };
  const other: Engine = run.engine === "claude" ? "codex" : "claude";
  const shown = M.output === "quiz" ? quizMarkdown(run.result) : run.result;
  const cited = useMemo(() => citedSources(run.result, scope, pages), [run.result, run.scope, pages]);
  const created = scope.createdPageId && pages.some((p) => p.id === scope.createdPageId) ? scope.createdPageId : null;
  const took = run.finishedAt ? duration(run.finishedAt - (relaunchedAt.get(run.id) ?? run.createdAt)) : "";

  const makePage = async () => {
    setCreating(true);
    try {
      const page = await createPageFrom(run.result, pageFallbackTitle(run, scope), M.emoji, scope);
      patchRun(run.id, { scope: JSON.stringify({ ...scope, createdPageId: page.id, createdTitle: page.title }) });
      persist(run.id);
    } catch (error) {
      setNote(`La page n'a pas pu être créée : ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className={`ax-answer${cascade ? " appear" : ""}`}>
      {created && (
        <button className="ax-card" onClick={() => onOpenPage(created)}>
          <FilePlus2 size={15} aria-hidden />
          <span className="ax-card-text">
            <small>Page créée</small>
            <span className="ellipsis">{pages.find((p) => p.id === created)?.title || scope.createdTitle}</span>
          </span>
          <ArrowUpRight size={15} className="ax-card-go" aria-hidden />
        </button>
      )}
      {changes > 0 && (
        <div className={`ax-edits${undone ? " undone" : ""}`}>
          <div className="ax-edits-head">
            <FilePen size={15} aria-hidden />
            <span>
              {undone
                ? "Modifications annulées"
                : `${changes} modification${changes > 1 ? "s" : ""} dans ${edited.filter((p) => p.applied).length} page${edited.filter((p) => p.applied).length > 1 ? "s" : ""}`}
            </span>
            {!undone && (
              <button className="ax-tool-text" disabled={undoing} onClick={() => void undo()} title="Remettre les pages comme avant (la version modifiée reste dans l'historique)">
                <Undo2 size={13} aria-hidden /> Annuler
              </button>
            )}
          </div>
          {edited
            .filter((p) => p.applied)
            .map((p) => (
              <button key={p.pageId} className="ax-edits-row" onClick={() => onOpenPage(p.pageId)}>
                <span className="ellipsis">{pages.find((x) => x.id === p.pageId)?.title || p.title}</span>
                <span className="ax-time">{p.undone ? "annulé" : `${p.applied} changement${p.applied > 1 ? "s" : ""}`}</span>
                <ArrowUpRight size={14} className="ax-card-go" aria-hidden />
              </button>
            ))}
        </div>
      )}
      {M.output === "quiz" && scope.quiz && (
        <button className="ax-card" onClick={() => onOpenPage(scope.quiz!.pageId)}>
          <ListChecks size={15} aria-hidden />
          <span className="ax-card-text">
            <small>Quiz de {scope.quiz.count} questions rangé sur</small>
            <span className="ellipsis">{pages.find((p) => p.id === scope.quiz!.pageId)?.title || "la page"}</span>
          </span>
          <ArrowUpRight size={15} className="ax-card-go" aria-hidden />
        </button>
      )}
      {run.error && <p className="ax-warn">{run.error}</p>}

      <Prose text={displayMarkdown(shown)} cascade={cascade} />

      {cited.length > 0 && (
        <div className="ax-cited">
          {cited.map((c) => (
            <button key={c.key} className="ax-source" disabled={!c.pageId} onClick={() => c.pageId && onOpenPage(c.pageId)}>
              {c.icon}
              <span className="ellipsis">{c.label}</span>
            </button>
          ))}
        </div>
      )}

      <div className="ax-tools">
        <button
          className="ax-tool-btn"
          title="Copier"
          aria-label="Copier"
          onClick={async () => {
            await copyText(shown);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1400);
          }}
        >
          <span className={`ax-swap${copied ? " done" : ""}`}>
            <Copy size={14} />
            <Check size={14} />
          </span>
        </button>
        {!created && M.output !== "quiz" && M.output !== "edits" && (
          <button className="ax-tool-btn" title="Créer une page" aria-label="Créer une page" disabled={creating} onClick={() => void makePage()}>
            <FilePlus2 size={14} />
          </button>
        )}
        <button className="ax-tool-btn" title="Relancer" aria-label="Relancer" onClick={() => relaunch(run.id, run.engine)}>
          <RotateCcw size={14} />
        </button>
        <button className="ax-tool-text" onClick={() => relaunch(run.id, other)}>
          Essayer avec {ENGINE_LABEL[other]}
        </button>
        <span className="ax-meta">
          {ENGINE_LABEL[run.engine]}
          {took && ` · ${took}`}
          {scope.truncated && " · sources raccourcies"}
        </span>
      </div>
      {note && <p className="ax-warn">{note}</p>}
    </div>
  );
}

function SourcePills({ scope, pages, onOpenPage }: { scope: Scope; pages: PageMeta[]; onOpenPage(id: string): void }) {
  if (!scope.pages.length && !scope.files.length && !scope.web) return null;
  return (
    <div className="ax-pills">
      {scope.pages.map((p) => (
        <button key={p.id} className="ax-source" disabled={!pages.some((x) => x.id === p.id)} onClick={() => onOpenPage(p.id)}>
          <PageGlyph page={p} folder={false} size={13} />
          <span className="ellipsis">{pages.find((x) => x.id === p.id)?.title || p.title}</span>
          {p.children && <span className="ax-plus">+ sous-pages</span>}
        </button>
      ))}
      {scope.files.map((f) => (
        <span key={f.id} className="ax-source">
          <FileGlyph ext={f.ext} size={13} />
          <span className="ellipsis">{f.name}</span>
        </span>
      ))}
      {scope.web && (
        <span className="ax-source">
          <Globe size={13} aria-hidden /> Web
        </span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Compositeur

type Preset = { mission: MissionId; text: string; n: number };

/** Messages commencés et pas envoyés, par conversation (« » : nouvelle conversation). */
const drafts = new Map<string, string>();

function Composer(props: {
  pages: PageMeta[];
  currentPageId: string | null;
  placement: "above" | "below";
  autoFocus?: boolean;
  followUp?: boolean;
  initial?: Scope;
  preset?: Preset | null;
  /** Conversation concernée : le brouillon y est gardé si on change d'écran. */
  draftKey?: string;
  onLaunch: Launch;
}) {
  const { pages, currentPageId, initial } = props;
  // Une page qui a des sous-pages (un dossier de cours, par exemple) les emmène avec elle par défaut.
  const hasKids = (id: string) => pages.some((p) => p.parentId === id);
  const [chosen, setChosen] = useState<Map<string, boolean>>(() =>
    initial ? new Map(initial.pages.map((p) => [p.id, p.children])) : new Map(currentPageId ? [[currentPageId, hasKids(currentPageId)]] : []),
  );
  const [files, setFiles] = useState<Map<string, ScopeFile>>(() => new Map((initial?.files ?? []).map((f) => [f.id, f])));
  const [mission, setMission] = useState<MissionId>("ask");
  const draftKey = props.draftKey ?? "";
  const [text, setDraft] = useState(drafts.get(draftKey) ?? "");
  const setText = (value: string) => {
    drafts.set(draftKey, value);
    setDraft(value);
  };
  const [web, setWeb] = useState(Boolean(initial?.web));
  const [menu, setMenu] = useState<null | "sources" | "mission">(null);
  const [dropping, setDropping] = useState(false);
  const [sent, setSent] = useState(0);
  const area = useRef<HTMLTextAreaElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const touched = useRef(Boolean(initial));
  const M = MISSION[mission];

  // La page ouverte arrive parfois après le premier rendu.
  useEffect(() => {
    if (touched.current || !currentPageId) return;
    if (!chosen.has(currentPageId) && pages.some((p) => p.id === currentPageId)) setChosen(new Map([[currentPageId, hasKids(currentPageId)]]));
  }, [pages, currentPageId]);

  useEffect(() => {
    if (props.autoFocus) area.current?.focus();
  }, []);

  useEffect(() => {
    if (!props.preset) return;
    setMission(props.preset.mission);
    setText(props.preset.text);
    area.current?.focus();
  }, [props.preset?.n]);

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);

  useEffect(() => {
    if (!menu) return;
    const outside = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setMenu(null);
    };
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [menu]);

  const scopePages: ScopePage[] = useMemo(
    () =>
      [...chosen]
        .map(([id, children]) => {
          const p = pages.find((x) => x.id === id);
          return p ? { id, title: p.title || "Sans titre", icon: p.icon, children } : null;
        })
        .filter((p): p is ScopePage => Boolean(p)),
    [chosen, pages],
  );
  const count = scopePages.length + files.size;
  const canWeb = mission === "ask" || mission === "free";
  const ready = count >= M.min && (!M.needsText || text.trim().length > 0);

  const editChosen = (fn: (next: Map<string, boolean>) => void) => {
    touched.current = true;
    setChosen((prev) => {
      const next = new Map(prev);
      fn(next);
      return next;
    });
  };
  const togglePage = (id: string) =>
    editChosen((next) => {
      if (next.has(id)) next.delete(id);
      else next.set(id, hasKids(id));
    });
  const toggleFile = (f: ScopeFile) =>
    setFiles((prev) => {
      const next = new Map(prev);
      if (next.has(f.id)) next.delete(f.id);
      else next.set(f.id, f);
      return next;
    });

  const closeMenu = () => {
    setMenu(null);
    area.current?.focus();
  };

  // Glisser-déposer : une page de la barre latérale, un fichier de l'explorateur ou un fichier du Finder devient une source.
  const DRAG_TYPES = ["text/amphi-items", "text/amphi-page", "Files"];
  const accepts = (e: ReactDragEvent) => DRAG_TYPES.some((t) => e.dataTransfer.types.includes(t));
  const onDragOver = (e: ReactDragEvent) => {
    if (!accepts(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = e.dataTransfer.types.includes("Files") ? "copy" : "move";
    if (!dropping) setDropping(true);
  };
  const onDragLeave = (e: ReactDragEvent) => {
    if (!box.current?.contains(e.relatedTarget as Node | null)) setDropping(false);
  };
  const addFile = (f: { id: string; name: string; ext: string; pageId: string | null }) =>
    setFiles((prev) => new Map(prev).set(f.id, { id: f.id, name: f.name, ext: f.ext, pageId: f.pageId }));
  const onDrop = async (e: ReactDragEvent) => {
    if (!accepts(e)) return;
    e.preventDefault();
    setDropping(false);
    touched.current = true;
    const dropped = [...e.dataTransfer.files];
    const raw = e.dataTransfer.getData("text/amphi-items");
    let ids: string[] = [];
    try {
      ids = raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      ids = [];
    }
    const single = e.dataTransfer.getData("text/amphi-page");
    if (!ids.length && single) ids = [single];
    for (const id of ids) {
      if (pages.some((p) => p.id === id)) editChosen((next) => void (next.has(id) || next.set(id, hasKids(id))));
      else {
        const file = await call<FileMeta | null>("getFile", { id }).catch(() => null);
        if (file) addFile({ id: file.id, name: file.name, ext: file.ext, pageId: file.pageId ?? null });
      }
    }
    // Fichiers du Finder : rangés avec la première page choisie (ou la page ouverte), puis ajoutés en source.
    const home = [...chosen.keys()][0] ?? currentPageId ?? null;
    for (const file of dropped) {
      const row = await call<FileMeta | null>("importFileData", { pageId: home, name: file.name, data: await fileToBase64(file) }).catch(() => null);
      if (row) addFile({ id: row.id, name: row.name, ext: row.ext, pageId: row.pageId ?? home });
    }
    area.current?.focus();
  };

  const submit = () => {
    if (!ready) {
      if (count < M.min) setMenu("sources");
      else area.current?.focus();
      return;
    }
    props.onLaunch(M.id, text.trim(), { pages: scopePages, files: [...files.values()], web: canWeb && web });
    setText("");
    setSent((n) => n + 1);
    if (props.followUp) setMission("ask");
  };

  return (
    <div
      className={`ax-composer ${props.placement}${menu ? " menu-open" : ""}${dropping ? " dropping" : ""}`}
      ref={box}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={(e) => void onDrop(e)}
    >
      {count > 0 && (
        <div className="ax-chips">
          {scopePages.map((p) => (
            <span key={p.id} className="ax-chip">
              <PageGlyph page={p} folder={false} size={13} />
              <span className="ellipsis">{p.title}</span>
              {hasKids(p.id) && (
                <button
                  className={`ax-chip-sub${p.children ? " on" : ""}`}
                  title={p.children ? "Sous-pages incluses" : "Inclure les sous-pages"}
                  aria-pressed={p.children}
                  onClick={() => editChosen((next) => void next.set(p.id, !p.children))}
                >
                  + sous-pages
                </button>
              )}
              <button className="ax-chip-x" aria-label={`Retirer ${p.title}`} onClick={() => togglePage(p.id)}>
                <X size={11} strokeWidth={2.5} />
              </button>
            </span>
          ))}
          {[...files.values()].map((f) => (
            <span key={f.id} className="ax-chip">
              <FileGlyph ext={f.ext} size={13} />
              <span className="ellipsis">{f.name}</span>
              <button className="ax-chip-x" aria-label={`Retirer ${f.name}`} onClick={() => toggleFile(f)}>
                <X size={11} strokeWidth={2.5} />
              </button>
            </span>
          ))}
        </div>
      )}

      <textarea
        ref={area}
        className="ax-input"
        rows={1}
        value={text}
        placeholder={props.followUp ? "Continuer…" : M.placeholder}
        aria-label="Consigne"
        onChange={(e) => {
          const v = e.target.value;
          // « @ » ou « / » en début de saisie ouvrent les sources ou les missions.
          if (!text && (v === "@" || v === "/")) {
            setMenu(v === "@" ? "sources" : "mission");
            return;
          }
          setText(v);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !composing(e)) {
            e.preventDefault();
            submit();
          } else if (e.key === "Escape" && text && !composing(e)) {
            e.preventDefault();
            setText("");
          }
        }}
      />

      <div className="ax-bar">
        <button
          className={`ax-tool${menu === "sources" ? " on" : ""}`}
          onClick={() => setMenu(menu === "sources" ? null : "sources")}
          title="Ajouter des pages ou des documents (@)"
          aria-expanded={menu === "sources"}
        >
          <Plus size={15} aria-hidden />
          {count === 0 && <span>Sources</span>}
        </button>
        <button
          className={`ax-tool${menu === "mission" ? " on" : ""}`}
          onClick={() => setMenu(menu === "mission" ? null : "mission")}
          title="Type de mission (/)"
          aria-expanded={menu === "mission"}
        >
          <M.Icon size={14} aria-hidden />
          <span className="ax-tool-label">{M.label}</span>
          <ChevronDown size={12} className="ax-caret" aria-hidden />
        </button>
        {canWeb && (
          <button
            className={`ax-tool${web ? " on" : ""}`}
            aria-pressed={web}
            onClick={() => setWeb(!web)}
            title={web ? "Recherche web activée" : "Autoriser la recherche web"}
          >
            <Globe size={14} aria-hidden />
            {web && <span>Web</span>}
          </button>
        )}
        <span className="ax-gap" />
        {count < M.min && <span className="ax-hint">{M.min} sources min.</span>}
        <EngineToggle />
        <button className="ax-send" disabled={!ready} onClick={submit} aria-label="Lancer" title="Lancer (↵)" data-sent={sent}>
          <ArrowUp size={16} strokeWidth={2.25} />
        </button>
      </div>

      {menu === "sources" && (
        <SourcesMenu
          pages={pages}
          currentPageId={currentPageId}
          chosen={chosen}
          files={files}
          onTogglePage={togglePage}
          onToggleFile={toggleFile}
          onClose={closeMenu}
        />
      )}
      {menu === "mission" && (
        <MissionMenu
          value={mission}
          onPick={(m) => {
            setMission(m);
            closeMenu();
          }}
          onClose={closeMenu}
        />
      )}
    </div>
  );
}

function EngineToggle() {
  const engine = useEngine();
  const status = useAgentStatus();
  const other: Engine = engine === "claude" ? "codex" : "claude";
  const state = status?.[engine];
  const ok = !status || Boolean(state?.installed && state.loggedIn);
  return (
    <button
      className={`ax-engine${ok ? "" : " off"}`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => setEngine(other)}
      title={ok ? `Passer à ${ENGINE_LABEL[other]}` : `${ENGINE_LABEL[engine]} n'est pas connecté. Cliquer pour passer à ${ENGINE_LABEL[other]}.`}
    >
      <span className={`ax-engine-dot engine-${engine}`} aria-hidden />
      <span className="ax-engine-name" key={engine}>
        {ENGINE_LABEL[engine]}
      </span>
    </button>
  );
}

// ---------------------------------------------------------------------------
// Menus du compositeur

type Item = { key: string; depth: number; context?: string } & ({ kind: "page"; page: PageMeta; kids: boolean } | { kind: "file"; file: ScopeFile });

function SourcesMenu(props: {
  pages: PageMeta[];
  currentPageId: string | null;
  chosen: Map<string, boolean>;
  files: Map<string, ScopeFile>;
  onTogglePage(id: string): void;
  onToggleFile(f: ScopeFile): void;
  onClose(): void;
}) {
  const { pages, chosen } = props;
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [index, setIndex] = useState(0);
  const [filesByPage, setFilesByPage] = useState<Record<string, FileMeta[]>>({});
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    const open = new Set<string>();
    let p = pages.find((x) => x.id === props.currentPageId);
    while (p?.parentId) {
      open.add(p.parentId);
      p = pages.find((x) => x.id === p!.parentId);
    }
    return open;
  });
  const list = useRef<HTMLDivElement>(null);

  const childrenOf = useMemo(() => {
    const map = new Map<string | null, PageMeta[]>();
    for (const p of pages) map.set(p.parentId, [...(map.get(p.parentId) ?? []), p]);
    map.forEach((l) => l.sort((a, b) => a.sort - b.sort));
    return map;
  }, [pages]);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return setHits([]);
    const t = window.setTimeout(
      () =>
        void call<SearchHit[]>("search", { query: q })
          .then((r) => setHits((r ?? []).filter((h) => h.kind === "file" && hasText(h.ext ?? "")).slice(0, 8)))
          .catch(() => setHits([])),
      140,
    );
    return () => window.clearTimeout(t);
  }, [query]);

  // Les documents d'une page cochée apparaissent sous elle.
  useEffect(() => {
    const missing = [...chosen.keys()].filter((id) => !(id in filesByPage));
    if (!missing.length) return;
    void Promise.all(missing.map(async (id) => [id, (await call<FileMeta[] | null>("listFiles", { pageId: id }).catch(() => null)) ?? []] as const)).then(
      (entries) => setFilesByPage((prev) => ({ ...prev, ...Object.fromEntries(entries) })),
    );
  }, [chosen]);

  const items = useMemo(() => {
    const out: Item[] = [];
    const q = normalize(query.trim());
    if (q) {
      for (const p of pages.filter((x) => normalize(x.title || "Sans titre").includes(q)).slice(0, 40))
        out.push({ key: p.id, kind: "page", page: p, kids: false, depth: 0, context: pages.find((x) => x.id === p.parentId)?.title });
      for (const h of hits)
        out.push({
          key: `f${h.id}`,
          kind: "file",
          depth: 0,
          file: { id: h.id, name: h.title, ext: h.ext ?? "", pageId: h.pageId ?? null },
          context: pages.find((x) => x.id === h.pageId)?.title,
        });
      return out;
    }
    const walk = (parentId: string | null, depth: number) =>
      (childrenOf.get(parentId) ?? []).forEach((p) => {
        const kids = (childrenOf.get(p.id) ?? []).length > 0;
        out.push({ key: p.id, kind: "page", page: p, kids, depth });
        if (chosen.has(p.id))
          for (const f of (filesByPage[p.id] ?? []).filter((x) => hasText(x.ext)))
            out.push({ key: `f${f.id}`, kind: "file", depth: depth + 1, file: { id: f.id, name: f.name, ext: f.ext, pageId: f.pageId } });
        if (kids && expanded.has(p.id)) walk(p.id, depth + 1);
      });
    walk(null, 0);
    return out;
  }, [pages, query, hits, expanded, childrenOf, chosen, filesByPage]);

  useEffect(() => setIndex(0), [query]);
  useEffect(() => {
    list.current?.querySelector(".ax-opt.active")?.scrollIntoView({ block: "nearest" });
  }, [index]);

  const isChecked = (it: Item) => (it.kind === "page" ? chosen.has(it.page.id) : props.files.has(it.file.id));
  const toggle = (it: Item) => (it.kind === "page" ? props.onTogglePage(it.page.id) : props.onToggleFile(it.file));
  const setOpen = (id: string, open: boolean) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });

  const onKey = (e: ReactKeyboardEvent) => {
    if (composing(e)) return;
    const it = items[index];
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setIndex((i) => Math.max(0, Math.min(items.length - 1, i + (e.key === "ArrowDown" ? 1 : -1))));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (it) toggle(it);
    } else if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && it?.kind === "page" && it.kids && !query) {
      e.preventDefault();
      setOpen(it.page.id, e.key === "ArrowRight");
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (query) setQuery("");
      else props.onClose();
    }
  };

  const total = props.chosen.size + props.files.size;
  return (
    <div className="ax-pop ax-sources" role="dialog" aria-label="Sources">
      <label className="ax-pop-search">
        <Search size={14} aria-hidden />
        <input autoFocus value={query} placeholder="Chercher une page ou un document…" onChange={(e) => setQuery(e.target.value)} onKeyDown={onKey} />
      </label>
      <div className="ax-pop-list" ref={list} role="listbox" aria-multiselectable>
        {items.length === 0 && <div className="ax-pop-empty">{query ? "Rien ne correspond." : "Aucune page pour l'instant."}</div>}
        {items.map((it, i) => (
          <div
            key={it.key}
            role="option"
            aria-selected={isChecked(it)}
            className={`ax-opt${i === index ? " active" : ""}${isChecked(it) ? " checked" : ""}`}
            style={{ paddingLeft: 6 + it.depth * 16 }}
            onMouseMove={() => i !== index && setIndex(i)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => toggle(it)}
          >
            {it.kind === "page" && it.kids && !query ? (
              <button
                className={`ax-twisty${expanded.has(it.page.id) ? " open" : ""}`}
                tabIndex={-1}
                aria-label={expanded.has(it.page.id) ? "Replier" : "Déplier"}
                onClick={(e) => {
                  e.stopPropagation();
                  setOpen(it.page.id, !expanded.has(it.page.id));
                }}
              >
                <ChevronRight size={12} />
              </button>
            ) : (
              <span className="ax-twisty" />
            )}
            <span className="ax-opt-icon">
              {it.kind === "page" ? <PageGlyph page={it.page} folder={it.kids} size={15} /> : <FileGlyph ext={it.file.ext} size={15} />}
            </span>
            <span className="ax-opt-label ellipsis">{it.kind === "page" ? it.page.title || "Sans titre" : it.file.name}</span>
            {it.context && <span className="ax-opt-context ellipsis">{it.context}</span>}
            <span className="ax-check" aria-hidden>
              <Check size={11} strokeWidth={3} />
            </span>
          </div>
        ))}
      </div>
      <div className="ax-pop-foot">
        <span>
          <kbd>↑↓</kbd> naviguer
        </span>
        <span>
          <kbd>↵</kbd> cocher
        </span>
        <span>
          <kbd>→</kbd> déplier
        </span>
        <span className="ax-gap" />
        {total > 0 && (
          <span>
            {total} source{total > 1 ? "s" : ""}
          </span>
        )}
      </div>
    </div>
  );
}

function MissionMenu({ value, onPick, onClose }: { value: MissionId; onPick(m: MissionId): void; onClose(): void }) {
  const [index, setIndex] = useState(() => Math.max(0, MISSIONS.findIndex((m) => m.id === value)));
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div
      className="ax-pop ax-missions"
      role="listbox"
      aria-label="Missions"
      tabIndex={-1}
      ref={ref}
      onKeyDown={(e) => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          setIndex((i) => (i + (e.key === "ArrowDown" ? 1 : MISSIONS.length - 1)) % MISSIONS.length);
        } else if (e.key === "Enter") {
          e.preventDefault();
          onPick(MISSIONS[index].id);
        } else if (e.key === "Escape") {
          e.preventDefault();
          onClose();
        }
      }}
    >
      {MISSIONS.map((m, i) => (
        <div
          key={m.id}
          role="option"
          aria-selected={m.id === value}
          className={`ax-opt tall${i === index ? " active" : ""}${m.id === value ? " checked" : ""}`}
          onMouseMove={() => i !== index && setIndex(i)}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(m.id)}
        >
          <span className="ax-opt-icon">
            <m.Icon size={15} />
          </span>
          <span className="ax-opt-text">
            <span className="ax-opt-label">{m.label}</span>
            <span className="ax-opt-hint">{m.hint}</span>
          </span>
          <span className="ax-check" aria-hidden>
            <Check size={11} strokeWidth={3} />
          </span>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Historique

function StatusDot({ run, jobs }: { run: Run; jobs: Job[] }) {
  const s = liveStatus(run, jobs).status;
  if (isBusy(s)) return <span className="ax-spin" aria-label="En cours" />;
  return <span className={`ax-dot ${s}`} aria-hidden />;
}

function HistoryList(props: {
  threads: Run[][];
  jobs: Job[];
  elsewhere: Job[];
  pages: PageMeta[];
  now: number;
  selected: string | null;
  onPick(thread: string | null): void;
  onOpenPage(id: string): void;
  onClose(): void;
}) {
  const [query, setQuery] = useState("");
  const remove = async (thread: string) => {
    if ((await deleteThread(thread)) && thread === props.selected) props.onPick(null);
  };
  const groups = useMemo(() => {
    const q = normalize(query.trim());
    const list = q ? props.threads.filter((t) => t.some((r) => normalize(`${r.title} ${r.prompt}`).includes(q))) : props.threads;
    const day = new Date();
    day.setHours(0, 0, 0, 0);
    const today = day.getTime() / 1000;
    const buckets: { label: string; from: number; items: Run[][] }[] = [
      { label: "Aujourd'hui", from: today, items: [] },
      { label: "Hier", from: today - 86400, items: [] },
      { label: "7 derniers jours", from: today - 7 * 86400, items: [] },
      { label: "Plus ancien", from: -Infinity, items: [] },
    ];
    for (const t of list) buckets.find((b) => t[t.length - 1].createdAt >= b.from)!.items.push(t);
    return buckets.filter((b) => b.items.length);
  }, [props.threads, query]);

  return (
    <div className="ax-history">
      <div className="ax-history-head">
        <label className="ax-history-search">
          <Search size={13} aria-hidden />
          <input value={query} placeholder="Rechercher" onChange={(e) => setQuery(e.target.value)} aria-label="Rechercher dans l'historique" />
        </label>
        <button className="ax-icon ax-rail-close" onClick={props.onClose} aria-label="Fermer l'historique">
          <X size={15} />
        </button>
      </div>
      <button className={`ax-hrow new${props.selected === null ? " on" : ""}`} onClick={() => props.onPick(null)}>
        <Plus size={14} aria-hidden /> Nouvelle mission
      </button>

      <div className="ax-history-scroll">
        {props.elsewhere.length > 0 && (
          <div className="ax-hgroup">
            <div className="ax-label">Dans tes pages</div>
            {props.elsewhere.map((j) => (
              <button key={j.id} className="ax-hrow" onClick={() => j.pageId && props.onOpenPage(j.pageId)}>
                <span className="ax-spin" aria-hidden />
                <span className="ellipsis">{j.label}</span>
                <span className="ax-time ellipsis">{props.pages.find((p) => p.id === j.pageId)?.title}</span>
              </button>
            ))}
          </div>
        )}
        {groups.map((g) => (
          <div key={g.label} className="ax-hgroup">
            <div className="ax-label">{g.label}</div>
            {g.items.map((t) => {
              const last = t[t.length - 1];
              return (
                <div
                  key={t[0].thread}
                  className="ax-hitem"
                  onContextMenu={(e) => {
                    e.preventDefault();
                    void remove(t[0].thread);
                  }}
                >
                  <button className={`ax-hrow${t[0].thread === props.selected ? " on" : ""}`} onClick={() => props.onPick(t[0].thread)}>
                    <StatusDot run={last} jobs={props.jobs} />
                    <span className="ellipsis">{t[0].title || MISSION[t[0].kind].label}</span>
                    <span className="ax-time">{since(last.createdAt, props.now)}</span>
                  </button>
                  <button className="ax-hdel" title="Supprimer la conversation" aria-label="Supprimer la conversation" onClick={() => void remove(t[0].thread)}>
                    <Trash2 size={13} />
                  </button>
                </div>
              );
            })}
          </div>
        ))}
        {props.threads.length === 0 && <p className="ax-history-empty">Tes missions apparaîtront ici.</p>}
        {props.threads.length > 0 && groups.length === 0 && <p className="ax-history-empty">Aucun résultat.</p>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Rendu Markdown des réponses : paragraphes, listes, vrais tableaux, encadrés, code.

function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/).map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**")) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("`") && part.endsWith("`")) return <code key={i}>{part.slice(1, -1)}</code>;
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) return <em key={i}>{part.slice(1, -1)}</em>;
    const link = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (link)
      return (
        <a key={i} href={link[2]} target="_blank" rel="noreferrer">
          {link[1]}
        </a>
      );
    return <Fragment key={i}>{part}</Fragment>;
  });
}

const LIST_ITEM = /^(\s*)([-*•]|\d+[.)])\s+/;
const BLOCK_START = /^(#{1,4}\s|```|>|\s*\||\s*([-*•]|\d+[.)])\s)/;

function Prose({ text, live, cascade }: { text: string; live?: boolean; cascade?: boolean }) {
  const nodes: ReactNode[] = [];
  const lines = text.replace(/\r/g, "").split("\n");
  const cells = (row: string) =>
    row
      .trim()
      .replace(/^\||\|$/g, "")
      .split("|")
      .map((c) => c.trim());
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const key = nodes.length;
    if (!line.trim()) {
      i++;
    } else if (line.startsWith("```")) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) code.push(lines[i++]);
      i++;
      nodes.push(<pre key={key}>{code.join("\n")}</pre>);
    } else if (/^#{1,4}\s/.test(line)) {
      const [, hashes, title] = line.match(/^(#{1,4})\s+(.*)/)!;
      const Tag = `h${Math.min(4, hashes.length + 1)}` as "h2" | "h3" | "h4";
      nodes.push(<Tag key={key}>{inline(title)}</Tag>);
      i++;
    } else if (/^(-{3,}|\*{3,})$/.test(line.trim())) {
      nodes.push(<hr key={key} />);
      i++;
    } else if (line.trim().startsWith("|")) {
      const rows: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) rows.push(lines[i++]);
      const [head, ...rest] = rows.filter((r) => !/^\s*\|?\s*:?-{2,}/.test(r));
      nodes.push(
        <div key={key} className="ax-table">
          <table>
            <thead>
              <tr>
                {cells(head ?? "").map((c, j) => (
                  <th key={j}>{inline(c)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rest.map((r, k) => (
                <tr key={k}>
                  {cells(r).map((c, j) => (
                    <td key={j}>{inline(c)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
    } else if (line.startsWith(">")) {
      const quote: string[] = [];
      while (i < lines.length && lines[i].startsWith(">")) quote.push(lines[i++].replace(/^>\s?/, ""));
      nodes.push(
        <blockquote key={key}>
          {quote.map((q, j) => (
            <p key={j}>{inline(q)}</p>
          ))}
        </blockquote>,
      );
    } else if (LIST_ITEM.test(line)) {
      const ordered = /^\s*\d/.test(line);
      const entries: { depth: number; text: string }[] = [];
      while (i < lines.length && LIST_ITEM.test(lines[i])) {
        const m = lines[i].match(LIST_ITEM)!;
        entries.push({ depth: Math.min(3, Math.floor(m[1].length / 2)), text: lines[i].slice(m[0].length) });
        i++;
      }
      const List = ordered ? "ol" : "ul";
      nodes.push(
        <List key={key}>
          {entries.map((e, j) => (
            <li key={j} style={e.depth ? { marginLeft: e.depth * 18 } : undefined}>
              {inline(e.text)}
            </li>
          ))}
        </List>,
      );
    } else {
      const para = [lines[i++]];
      while (i < lines.length && lines[i].trim() && !BLOCK_START.test(lines[i])) para.push(lines[i++]);
      nodes.push(
        <p key={key}>
          {para.map((p, j) => (
            <Fragment key={j}>
              {j > 0 && <br />}
              {inline(p)}
            </Fragment>
          ))}
        </p>,
      );
    }
  }
  return <div className={`ax-prose${live ? " live" : ""}${cascade ? " cascade" : ""}`}>{nodes}</div>;
}
