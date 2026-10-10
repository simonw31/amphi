import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { useRelayout } from "./relayout";
import { Sparkles, X } from "lucide-react";
import { cancelJob, ENGINE_LABEL, parseJsonReply, removeJob, retryJob, useJobs, type Engine, type Job } from "./ai";
import { ChartView, parseChartData, type ChartKind } from "./Chart";
import { MermaidView } from "./extraBlocks";

export function ResultPreview({ job }: { job: Job }) {
  if (job.action.id === "structured" && job.target === "diagram") {
    return <MermaidView code={(job.result ?? "").replace(/^```\w*\n?|```\s*$/g, "").trim()} />;
  }
  if (job.action.id === "structured" && job.target === "math") {
    return <code className="math-preview">{job.result}</code>;
  }
  if (job.action.id === "chart" || (job.action.id === "structured" && job.target === "chart")) {
    try {
      const spec = parseJsonReply<{ kind: ChartKind; title: string; unit: string; data: string }>(job.result ?? "");
      return <ChartView kind={spec.kind || "bar"} title={spec.title} unit={spec.unit ?? ""} data={parseChartData(spec.data ?? "")} />;
    } catch {
      return <div className="ai-card-body error">Réponse illisible pour un graphique.</div>;
    }
  }
  return <MiniMarkdown text={job.result ?? ""} />;
}

type Box = { top: number; left: number; width: number; height: number };

/** Petit rendu Markdown pour l'aperçu du résultat (titres, listes, gras, italique, code). */
export function MiniMarkdown({ text }: { text: string }) {
  const inline = (line: string): ReactNode[] =>
    line.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/).map((part, i) => {
      if (part.startsWith("**") && part.endsWith("**")) return <strong key={i}>{part.slice(2, -2)}</strong>;
      if (part.startsWith("`") && part.endsWith("`")) return <code key={i}>{part.slice(1, -1)}</code>;
      if (part.startsWith("*") && part.endsWith("*") && part.length > 2) return <em key={i}>{part.slice(1, -1)}</em>;
      return <Fragment key={i}>{part}</Fragment>;
    });
  return (
    <div className="mini-md">
      {text.split("\n").map((raw, i) => {
        const line = raw.trimEnd();
        if (!line.trim()) return <div key={i} className="md-gap" />;
        const heading = line.match(/^(#{1,4})\s+(.*)/);
        if (heading) return <div key={i} className={`md-h${heading[1].length}`}>{inline(heading[2])}</div>;
        const bullet = line.match(/^(\s*)([-*•]|\d+[.)])\s+(.*)/);
        if (bullet)
          return (
            <div key={i} className="md-li" style={{ paddingLeft: 14 + bullet[1].length * 6 }}>
              <span className="md-bullet">{/\d/.test(bullet[2]) ? bullet[2] : "•"}</span>
              {inline(bullet[3])}
            </div>
          );
        if (line.startsWith("|")) return <div key={i} className="md-table">{line}</div>;
        if (line.startsWith(">")) return <div key={i} className="md-quote">{inline(line.replace(/^>\s?/, ""))}</div>;
        return <div key={i}>{inline(line)}</div>;
      })}
    </div>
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

/**
 * Calque posé sur la page : un halo et un cercle qui tourne autour des blocs confiés à un agent,
 * puis une carte avec le résultat à accepter ou non.
 */
export function AIJobsLayer({
  pageId,
  container,
  onApply,
  onApplyAll,
  cards = true,
}: {
  pageId: string;
  container: HTMLElement | null;
  onApply(job: Job, how: "replace" | "insert" | "answer"): void;
  onApplyAll?(): void;
  /** Cartes de résultat posées sur la page. Sans elles (panneau Assistant ouvert), il ne reste que le halo. */
  cards?: boolean;
}) {
  const jobs = useJobs().filter((j) => j.kind === "block" && j.pageId === pageId);
  const [boxes, setBoxes] = useState<Record<string, Box | null>>({});
  const now = useNow(jobs.some((j) => j.status === "running"));

  // Les blocs bougent quand on écrit : on recalcule leur position quand la mise en page change.
  const lastBoxes = useRef("");
  useRelayout(container, jobs.length > 0, () => {
    if (!container) return;
    const origin = container.getBoundingClientRect();
    // Vue « Mise en page » : la feuille peut être réduite (zoom) ; les positions se posent en pixels de la feuille.
    const ratio = container.offsetWidth ? origin.width / container.offsetWidth : 1;
    const next: Record<string, Box | null> = {};
    for (const job of jobs) {
      const rects = job.blockIds
        .map((id) => container.querySelector(`.bn-block-outer[data-id="${CSS.escape(id)}"]`)?.getBoundingClientRect())
        .filter((r): r is DOMRect => Boolean(r));
      if (!rects.length) {
        next[job.id] = null;
        continue;
      }
      const top = Math.min(...rects.map((r) => r.top));
      const bottom = Math.max(...rects.map((r) => r.bottom));
      const left = Math.min(...rects.map((r) => r.left));
      const right = Math.max(...rects.map((r) => r.right));
      next[job.id] = { top: (top - origin.top) / ratio, left: (left - origin.left) / ratio, width: (right - left) / ratio, height: (bottom - top) / ratio };
    }
    const key = JSON.stringify(next);
    if (key !== lastBoxes.current) {
      lastBoxes.current = key;
      setBoxes(next);
    }
  }, { key: jobs.map((j) => j.id).join() });

  const ready = jobs.filter((j) => j.status === "done" && j.mode !== "answer").length;
  return (
    <div className="ai-layer" aria-live="polite">
      {cards && ready >= 2 && onApplyAll && (
        <div className="ai-accept-all">
          <Sparkles size={14} /> {ready} résultats prêts
          <button className="primary" onClick={onApplyAll}>
            Tout accepter <kbd>⇧⌘↵</kbd>
          </button>
        </div>
      )}
      {jobs.map((job) => {
        const box = boxes[job.id];
        const other: Engine = job.engine === "claude" ? "codex" : "claude";
        const seconds = Math.max(0, Math.round((now - job.startedAt) / 1000));
        const halo = box && (
          <div
            className={`ai-halo ${job.status} engine-${job.engine}`}
            style={{ top: box.top - 4, left: box.left - 10, width: box.width + 20, height: box.height + 8 }}
          >
            {(job.status === "running" || job.status === "queued") && <div className={`ai-ring${job.status === "queued" ? " queued" : ""}`} aria-hidden />}
          </div>
        );
        const cardTop = box ? box.top + box.height + 10 : 0;
        // Le texte s'écrit sous le bloc pendant que l'agent travaille (sauf réponses JSON : graphiques, schémas…).
        const writing = job.status === "running" && Boolean(job.partial) && job.action.id !== "structured" && !job.partial!.trimStart().startsWith("{");
        return (
          <Fragment key={job.id}>
            {halo}
            {cards && (job.status === "running" || job.status === "queued") && box && (
              <div className={`ai-chip engine-${job.engine}`} style={{ top: box.top - 15, left: box.left + box.width + 6 }}>
                <span className="ai-chip-dot" />
                {ENGINE_LABEL[job.engine]} · {job.label.length > 28 ? `${job.label.slice(0, 28)}…` : job.label} · {job.status === "queued" ? "en attente" : `${seconds} s`}
                <button onClick={() => cancelJob(job.id)} aria-label="Annuler" title="Annuler">
                  <X size={11} />
                </button>
              </div>
            )}
            {cards && (job.status === "done" || job.status === "error" || writing) && (
              <div
                className={`ai-card ${job.status} engine-${job.engine}${box ? "" : " floating"}`}
                style={box ? { top: cardTop, left: box.left - 10, width: Math.max(340, box.width + 20) } : undefined}
                onKeyDown={(e) => {
                  if (e.key === "Escape") removeJob(job.id);
                }}
              >
                <div className="ai-card-head">
                  <Sparkles size={13} className="ai-spark" />
                  {ENGINE_LABEL[job.engine]} — {job.label}
                </div>
                {writing ? (
                  <div className="ai-card-body live">
                    <MiniMarkdown text={job.partial!} />
                  </div>
                ) : job.status === "done" ? (
                  <>
                    <div className="ai-card-body">
                      <ResultPreview job={job} />
                    </div>
                    <div className="ai-card-actions">
                      {job.mode !== "answer" && (
                      <button className="primary" onClick={() => onApply(job, job.mode)}>
                        {job.action.id === "structured" ? "Appliquer" : job.mode === "insert" ? "Insérer sous le bloc" : job.action.id === "transcribe" ? "Remplacer l'image" : "Remplacer"} <kbd>⌘↵</kbd>
                      </button>
                      )}
                      {job.mode === "replace" && job.action.id !== "structured" && <button onClick={() => onApply(job, "insert")}>Insérer dessous</button>}
                      <button onClick={() => retryJob(job)}>Réessayer</button>
                      <button onClick={() => removeJob(job.id)}>Ignorer</button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="ai-card-body error">{job.error}</div>
                    <div className="ai-card-actions">
                      <button className="primary" onClick={() => retryJob(job, other)}>
                        Essayer avec {ENGINE_LABEL[other]}
                      </button>
                      <button onClick={() => retryJob(job)}>Réessayer</button>
                      <button onClick={() => removeJob(job.id)}>Fermer</button>
                    </div>
                  </>
                )}
              </div>
            )}
          </Fragment>
        );
      })}
    </div>
  );
}
