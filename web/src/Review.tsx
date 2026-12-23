import "./screens-base.css";
import "./screens-study.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { Check, FileText, Layers, Trash2 } from "lucide-react";
import { call } from "./bridge";
import { markActive } from "./streak";
import { MiniMarkdown } from "./AIJobs";
import { typingElsewhere } from "./keys";

type Card = {
  id: string;
  pageId: string | null;
  front: string;
  back: string;
  due: number;
  interval: number;
  ease: number;
  reps: number;
  lapses: number;
  pageTitle: string | null;
  pageIcon: string | null;
};

type Grade = "again" | "hard" | "good" | "easy";

const DAY = 86400;

/** Répétition espacée façon Anki (SM-2 simplifié). `interval` en jours. */
function schedule(card: Card, grade: Grade) {
  let { interval, ease, reps, lapses } = card;
  if (grade === "again") {
    return { interval: 0, ease: Math.max(1.3, ease - 0.2), reps: 0, lapses: lapses + 1, delay: 60 };
  }
  reps += 1;
  if (grade === "hard") {
    interval = interval < 1 ? 1 : interval * 1.2;
    ease = Math.max(1.3, ease - 0.15);
  } else if (grade === "good") {
    interval = interval < 1 ? 1 : reps === 2 ? 3 : interval * ease;
  } else {
    interval = interval < 1 ? 4 : interval * ease * 1.3;
    ease += 0.15;
  }
  interval = Math.round(interval * 10) / 10;
  return { interval, ease, reps, lapses, delay: interval * DAY };
}

const formatDelay = (seconds: number) =>
  seconds < 3600 ? "1 min" : seconds < DAY * 1.5 ? "1 j" : seconds < DAY * 45 ? `${Math.round(seconds / DAY)} j` : `${Math.round(seconds / DAY / 30)} mois`;

const GRADES: { grade: Grade; label: string; key: string }[] = [
  { grade: "again", label: "À revoir", key: "1" },
  { grade: "hard", label: "Difficile", key: "2" },
  { grade: "good", label: "Bien", key: "3" },
  { grade: "easy", label: "Facile", key: "4" },
];

export function Review({ onDone, onOpenPage }: { onDone(): void; onOpenPage(id: string): void }) {
  const [queue, setQueue] = useState<Card[] | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [done, setDone] = useState(0);

  useEffect(() => {
    call<Card[]>("dueCards", { limit: 200 }).then(setQueue);
  }, []);

  const card = queue?.[0];

  // Carte en cours d'enregistrement : une seconde touche ne doit ni la noter deux fois, ni sauter la suivante.
  const busy = useRef(false);

  const grade = useCallback(
    async (g: Grade) => {
      if (!card || !revealed || busy.current) return;
      busy.current = true;
      const next = schedule(card, g);
      const due = Date.now() / 1000 + next.delay;
      try {
        await call("updateCard", { id: card.id, due, interval: next.interval, ease: next.ease, reps: next.reps, lapses: next.lapses });
      } finally {
        busy.current = false;
      }
      setRevealed(false);
      setDone((n) => n + 1);
      void markActive();
      // Une carte ratée revient en fin de séance.
      setQueue((q) => (q ? [...q.slice(1), ...(g === "again" ? [{ ...card, ...next, due }] : [])] : q));
    },
    [card, revealed],
  );

  const remove = async () => {
    if (!card || busy.current) return;
    busy.current = true;
    try {
      await call("deleteCard", { id: card.id });
    } finally {
      busy.current = false;
    }
    setRevealed(false);
    setQueue((q) => (q ? q.slice(1) : q));
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || !card || typingElsewhere(e)) return;
      if ((e.key === "Enter" || e.key === " ") && (e.target as Element)?.tagName === "BUTTON") return;
      if (!revealed && (e.key === " " || e.key === "Enter")) {
        e.preventDefault();
        setRevealed(true);
      } else if (revealed) {
        const g = GRADES.find((x) => x.key === e.key);
        if (g) grade(g.grade);
        else if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          grade("good");
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [card, revealed, grade]);

  if (!queue)
    return (
      <div className="sx-screen sx rv">
        <div className="rv-page">
          <p className="rv-loading">Chargement…</p>
        </div>
      </div>
    );

  if (!card)
    return (
      <div className="sx-screen sx rv">
        <div className="rv-page">
          <header className="rv-top">
            <h1 className="sx-title">Révision</h1>
          </header>
          <div className="sx-empty rv-empty">
            <span className={`sx-empty-icon${done ? " rv-done-icon" : ""}`}>{done ? <Check size={20} strokeWidth={2} /> : <Layers size={20} strokeWidth={1.6} />}</span>
            <p className="sx-empty-title">
              {done ? `${done} carte${done > 1 ? "s" : ""} revue${done > 1 ? "s" : ""}. C'est tout pour aujourd'hui.` : "Rien à réviser pour l'instant."}
            </p>
            <p>Crée des flashcards depuis une page : menu IA › Flashcards de la page.</p>
            <button className="sx-btn primary" onClick={onDone}>
              Retour aux notes
            </button>
          </div>
        </div>
      </div>
    );

  const total = done + queue.length;

  return (
    <div className="sx-screen sx rv">
      <div className="rv-page">
        <header className="rv-top">
          <h1 className="sx-title">Révision</h1>
          <span className="sx-gap" />
          <span className="rv-count" aria-label={`${queue.length} restante${queue.length > 1 ? "s" : ""}, ${done} faite${done > 1 ? "s" : ""}`}>
            <b>{done}</b> / {total}
          </span>
        </header>
        <div className="rv-progress" aria-hidden>
          <div style={{ transform: `scaleX(${total ? done / total : 0})` }} />
        </div>

        <div className={`rv-stage${queue.length > 1 ? " stacked" : ""}`}>
          <article key={`${card.id}:${done}`} className={`rv-card${revealed ? " revealed" : ""}`}>
            {card.pageTitle && (
              <button className="rv-source" onClick={() => card.pageId && onOpenPage(card.pageId)}>
                {card.pageIcon ? <span>{card.pageIcon}</span> : <FileText size={12} />}
                <span className="ellipsis">{card.pageTitle}</span>
              </button>
            )}
            <div className="rv-front">
              <MiniMarkdown text={card.front} />
            </div>
            {revealed ? (
              <div className="rv-back">
                <MiniMarkdown text={card.back} />
              </div>
            ) : (
              <button className="rv-reveal" onClick={() => setRevealed(true)}>
                Voir la réponse <kbd>espace</kbd>
              </button>
            )}
          </article>
        </div>

        {revealed ? (
          <div className="rv-grades" role="group" aria-label="Comment ça s'est passé ?">
            {GRADES.map((g, i) => (
              <button key={g.grade} className={`rv-grade rv-${g.grade}`} style={{ animationDelay: `${i * 35}ms` }} onClick={() => grade(g.grade)}>
                <span className="rv-grade-label">
                  <i />
                  {g.label}
                </span>
                <small>
                  {formatDelay(schedule(card, g.grade).delay)} <kbd>{g.key}</kbd>
                </small>
              </button>
            ))}
          </div>
        ) : (
          <p className="rv-hint">Essaie de répondre de tête, puis retourne la carte.</p>
        )}
        <button className="rv-delete" onClick={remove}>
          <Trash2 size={12} /> Supprimer cette carte
        </button>
      </div>
    </div>
  );
}
