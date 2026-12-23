import { useEffect, useRef, useState } from "react";
import { ArrowDownToLine, Copy, Globe, Search, Sparkles, X } from "lucide-react";
import { call, type SearchHit } from "./bridge";
import { MiniMarkdown } from "./AIJobs";
import { currentEngine, ENGINE_LABEL, cancelJob, removeJob, startJob } from "./ai";
import { FileGlyph } from "./icons";
import { composing } from "./keys";

const SYSTEM =
  "Tu aides un étudiant en master de management pendant un cours : le professeur vient de citer une notion, un auteur, " +
  "une entreprise ou un chiffre. Réponds en français, de façon fiable et courte (3 à 8 lignes) : une définition ou une explication claire, " +
  "un exemple si utile, puis « Sources : » avec 1 à 3 liens. Cherche sur le web si nécessaire. Pas d'introduction.";

/**
 * Recherche rapide (⇧⌘Espace, ou ⌃⌥Espace depuis n'importe quelle app) : tes notes et documents tout de suite,
 * et une réponse de l'IA avec recherche web, à insérer dans la page.
 */
export function QuickSearch({
  initial,
  onClose,
  onOpenPage,
  onOpenFile,
  onInsert,
}: {
  initial?: string;
  onClose(): void;
  onOpenPage(id: string): void;
  onOpenFile(id: string): void;
  onInsert?(markdown: string): void;
}) {
  const [query, setQuery] = useState(initial ?? "");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [answer, setAnswer] = useState<{ text?: string; error?: string; running: boolean; question: string } | null>(null);
  const [now, setNow] = useState(Date.now());
  const started = useRef(0);
  const jobId = useRef<string | null>(null);

  useEffect(() => {
    if (query.trim().length < 2) return setHits([]);
    // Seule la réponse à la dernière frappe compte, même si une ancienne arrive après.
    let alive = true;
    const t = window.setTimeout(
      () =>
        call<SearchHit[]>("search", { query })
          .catch((): SearchHit[] => [])
          .then((h) => alive && setHits((h ?? []).slice(0, 5))),
      120,
    );
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [query]);

  useEffect(() => {
    if (!answer?.running) return;
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, [answer?.running]);

  // Fermée pendant la recherche : l'agent s'arrête aussi.
  const stop = () => {
    const id = jobId.current;
    jobId.current = null;
    if (id) cancelJob(id);
  };
  useEffect(() => stop, []);

  const ask = async (question = query.trim()) => {
    // Un double ↵ ne relance pas la recherche déjà en cours.
    if (!question || (jobId.current && answer?.question === question)) return;
    // Nouvelle question : elle remplace celle en cours, dont la réponse ne doit plus s'afficher.
    stop();
    started.current = Date.now();
    setAnswer({ running: true, question });
    const { id, done } = startJob({
      pageId: null,
      kind: "search",
      blockIds: [],
      mode: "insert",
      action: { id: "custom", label: "Recherche", icon: "", instruction: "" },
      custom: question,
      label: question,
      engine: currentEngine(),
      request: { system: SYSTEM, prompt: `Question : ${question}`, images: [], attachImages: false, web: true } as any,
    });
    jobId.current = id;
    try {
      const text = await done;
      if (jobId.current === id) setAnswer({ running: false, text, question });
    } catch (e) {
      if (jobId.current === id) setAnswer({ running: false, error: e instanceof Error ? e.message : String(e), question });
    } finally {
      removeJob(id);
      if (jobId.current === id) jobId.current = null;
    }
  };

  useEffect(() => {
    if (initial?.trim()) void ask(initial.trim());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="palette-backdrop" onMouseDown={onClose}>
      <div className="quick-search" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label="Recherche rapide">
        <div className="palette-input">
          <Globe size={18} />
          <input
            autoFocus
            value={query}
            placeholder="Une notion, un auteur, une entreprise… ↵ pour demander à l'IA (avec le web)"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (composing(e)) return;
              if (e.key === "Enter") {
                e.preventDefault();
                void ask();
              } else if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              }
            }}
          />
          <kbd>{ENGINE_LABEL[currentEngine()]}</kbd>
        </div>
        {hits.length > 0 && (
          <div className="qs-section">
            <div className="palette-group">Dans tes notes</div>
            {hits.map((hit) => (
              <button
                key={hit.id}
                className="qs-hit"
                onClick={() => {
                  onClose();
                  if (hit.kind === "file") onOpenFile(hit.id);
                  else onOpenPage(hit.id);
                }}
              >
                {hit.kind === "file" ? <FileGlyph ext={hit.ext ?? ""} size={15} /> : <Search size={15} />}
                <span className="ellipsis">{hit.title || "Sans titre"}</span>
                <span className="qs-snippet ellipsis">{hit.snippet.replace(/[\u0001\u0002]/g, "")}</span>
              </button>
            ))}
          </div>
        )}
        {answer && (
          <div className="qs-answer">
            <div className="palette-group">
              <Sparkles size={12} /> {answer.question}
            </div>
            {answer.running && (
              <div className="qs-running">
                <span className="mini-ring" /> {ENGINE_LABEL[currentEngine()]} cherche… {Math.round((now - started.current) / 1000)} s
                <button
                  onClick={() => {
                    stop();
                    setAnswer(null);
                  }}
                >
                  <X size={13} />
                </button>
              </div>
            )}
            {answer.text && (
              <>
                <div className="qs-text">
                  <MiniMarkdown text={answer.text} />
                </div>
                <div className="qs-actions">
                  {onInsert && (
                    <button
                      className="primary"
                      onClick={() => {
                        onInsert(`> [!idee] **${answer.question}** — ${answer.text!.replace(/\n+/g, " ")}`);
                        onClose();
                      }}
                    >
                      <ArrowDownToLine size={14} /> Insérer dans la page
                    </button>
                  )}
                  <button onClick={() => navigator.clipboard?.writeText(answer.text!)}>
                    <Copy size={14} /> Copier
                  </button>
                </div>
              </>
            )}
            {answer.error && <div className="block-error">{answer.error}</div>}
          </div>
        )}
        {!answer && !hits.length && (
          <div className="qs-empty">Tape ce que le prof vient de dire, puis ↵. Tes notes s'affichent au fil de la frappe.</div>
        )}
      </div>
    </div>
  );
}
