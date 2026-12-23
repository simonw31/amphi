import "./aipanel.css";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowUp, Check, Copy, CornerDownLeft, Quote, RotateCcw, Sparkles, X } from "lucide-react";
import { assistant, cancelJob, ENGINE_LABEL, removeJob, retryJob, useJobs, type Engine, type Job } from "./ai";
import { MiniMarkdown, ResultPreview } from "./AIJobs";
import { EngineSwitch } from "./AIMenu";
import { copyText } from "./agentsCore";
import { composing } from "./bridge";
import { useFollow } from "./useFollow";

/** Question commencée : gardée si le panneau se ferme ou si on change d'écran. */
let draft = "";

/**
 * Panneau « Assistant », à droite de la page : chaque demande faite à l'IA sur une sélection (⌘J) y arrive,
 * avec le passage concerné, la réponse qui s'écrit, puis les boutons pour l'appliquer. Sur la page, seul
 * le halo autour des blocs reste visible.
 */
export function AIPanel(props: {
  pageId: string;
  onApply(job: Job, how: "replace" | "insert" | "answer"): void;
  onApplyAll(): void;
  onAsk(text: string, blockIds?: string[]): boolean;
  onReveal(blockIds: string[]): void;
  onClose(): void;
}) {
  const jobs = useJobs().filter((j) => j.kind === "block" && j.pageId === props.pageId);
  // Passages qui ont une réponse prête (plusieurs réponses sur un même passage comptent pour un).
  const ready = new Set(jobs.filter((j) => j.status === "done" && j.mode !== "answer").map((j) => j.blockIds[0])).size;
  const scroll = useRef<HTMLDivElement>(null);
  const [text, setText] = useState(draft);
  draft = text;
  const area = useRef<HTMLTextAreaElement>(null);
  const now = useNow(jobs.some((j) => j.status === "running"));

  useEffect(() => {
    assistant.open = true;
    return () => {
      assistant.open = false;
    };
  }, []);

  // Une nouvelle demande arrive en bas : on la montre, puis on suit la réponse qui s'écrit.
  useFollow(scroll, jobs.length, jobs.map((j) => `${j.status}${j.partial?.length ?? 0}`).join());

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);

  const ask = () => {
    const value = text.trim();
    if (!value) return;
    if (props.onAsk(value, jobs[jobs.length - 1]?.blockIds)) setText("");
  };

  return (
    <aside className="aip" aria-label="Assistant">
      <header className="aip-head">
        <Sparkles size={14} className="aip-spark" aria-hidden />
        <span className="aip-title">Assistant</span>
        <EngineSwitch compact />
        <button className="aip-icon" onClick={props.onClose} title="Fermer le panneau" aria-label="Fermer le panneau">
          <X size={15} />
        </button>
      </header>

      <div className="aip-scroll" ref={scroll}>
        {jobs.length === 0 && (
          <div className="aip-empty">
            <Sparkles size={18} aria-hidden />
            <p>Sélectionne un passage et appuie sur ⌘J : la réponse de l'agent arrive ici.</p>
          </div>
        )}
        {jobs.map((job) => (
          <Item key={job.id} job={job} now={now} onApply={props.onApply} onReveal={props.onReveal} />
        ))}
      </div>

      {ready >= 2 && (
        <button className="aip-all" onClick={props.onApplyAll}>
          <Check size={14} aria-hidden /> Tout appliquer ({ready}) <kbd>⇧⌘↵</kbd>
        </button>
      )}

      <div className="aip-ask">
        <textarea
          ref={area}
          rows={1}
          value={text}
          placeholder={jobs.length ? "Demander autre chose sur ce passage…" : "Demander à l'IA sur la sélection…"}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !composing(e)) {
              e.preventDefault();
              ask();
            }
          }}
        />
        <button className="aip-send" disabled={!text.trim()} onClick={ask} aria-label="Envoyer">
          <ArrowUp size={14} />
        </button>
      </div>
    </aside>
  );
}

function Item({ job, now, onApply, onReveal }: { job: Job; now: number; onApply(job: Job, how: "replace" | "insert" | "answer"): void; onReveal(ids: string[]): void }) {
  const [copied, setCopied] = useState(false);
  const other: Engine = job.engine === "claude" ? "codex" : "claude";
  const busy = job.status === "running" || job.status === "queued";
  const seconds = Math.max(0, Math.round((now - job.startedAt) / 1000));
  const json = job.action.id === "structured" || job.action.id === "chart" || (job.partial ?? "").trimStart().startsWith("{");
  const writing = job.status === "running" && Boolean(job.partial) && !json;
  const primary =
    job.action.id === "structured" ? "Appliquer" : job.mode === "insert" ? "Insérer sous le passage" : job.action.id === "transcribe" ? "Remplacer l'image" : "Remplacer";

  return (
    <article className={`aip-item ${job.status} engine-${job.engine}`}>
      <div className="aip-item-head">
        <span className={`aip-dot engine-${job.engine}`} aria-hidden />
        <span className="aip-label ellipsis">{job.label || job.action.label}</span>
        <span className="aip-time">{job.status === "queued" ? "en attente" : busy ? `${seconds} s` : ENGINE_LABEL[job.engine]}</span>
        <button
          className="aip-icon small"
          title={busy ? "Arrêter" : "Retirer"}
          aria-label={busy ? "Arrêter" : "Retirer"}
          onClick={() => (busy ? cancelJob(job.id) : removeJob(job.id))}
        >
          <X size={12} />
        </button>
      </div>

      {job.excerpt && (
        <button className="aip-quote" onClick={() => onReveal(job.blockIds)} title="Montrer ce passage dans la page">
          <Quote size={11} aria-hidden />
          <span>{job.excerpt}</span>
        </button>
      )}

      {busy && !writing && (
        <div className="aip-thinking">
          <span className={`aip-orb engine-${job.engine}`} aria-hidden />
          <span className="aip-shimmer">{job.status === "queued" ? "En attente d'un agent libre" : `${ENGINE_LABEL[job.engine]} réfléchit`}…</span>
        </div>
      )}
      {writing && (
        <div className="aip-body live">
          <MiniMarkdown text={job.partial!} />
        </div>
      )}
      {job.status === "done" && (
        <>
          <div className="aip-body">
            <ResultPreview job={job} />
          </div>
          <div className="aip-actions">
            {/* Une explication se lit : pas de bouton pour modifier la page. */}
            {job.mode !== "answer" && (
              <button className="primary" onClick={() => onApply(job, job.mode)}>
                <CornerDownLeft size={13} aria-hidden /> {primary}
              </button>
            )}
            {job.mode === "replace" && job.action.id !== "structured" && <button onClick={() => onApply(job, "insert")}>Insérer dessous</button>}
            <button
              className="aip-icon"
              title="Copier"
              aria-label="Copier"
              onClick={async () => {
                await copyText(job.result ?? "");
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1300);
              }}
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
            </button>
            <button className="aip-icon" title="Réessayer" aria-label="Réessayer" onClick={() => retryJob(job)}>
              <RotateCcw size={13} />
            </button>
          </div>
        </>
      )}
      {job.status === "error" && (
        <>
          <p className="aip-error">{job.error}</p>
          <div className="aip-actions">
            <button className="primary" onClick={() => retryJob(job, other)}>
              Essayer avec {ENGINE_LABEL[other]}
            </button>
            <button onClick={() => retryJob(job)}>Réessayer</button>
          </div>
        </>
      )}
    </article>
  );
}

function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [active]);
  return now;
}
