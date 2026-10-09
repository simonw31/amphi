import { useCallback, useEffect, useState } from "react";
import { call } from "./bridge";
import { MiniMarkdown } from "./AIJobs";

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

  const grade = useCallback(
    async (g: Grade) => {
      if (!card || !revealed) return;
      const next = schedule(card, g);
      const due = Date.now() / 1000 + next.delay;
      await call("updateCard", { id: card.id, due, interval: next.interval, ease: next.ease, reps: next.reps, lapses: next.lapses });
      setRevealed(false);
      setDone((n) => n + 1);
      // Une carte ratée revient en fin de séance.
      setQueue((q) => (q ? [...q.slice(1), ...(g === "again" ? [{ ...card, ...next, due }] : [])] : q));
    },
    [card, revealed],
  );

  const remove = async () => {
    if (!card) return;
    await call("deleteCard", { id: card.id });
    setRevealed(false);
    setQueue((q) => (q ? q.slice(1) : q));
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || !card) return;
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

  if (!queue) return <div className="view-empty">Chargement…</div>;

  if (!card)
    return (
      <div className="view">
        <h1 className="view-title">Révision</h1>
        <div className="view-empty">
          <div className="big-emoji">{done ? "🎉" : "🌿"}</div>
          {done ? `${done} carte${done > 1 ? "s" : ""} revue${done > 1 ? "s" : ""}. C'est tout pour aujourd'hui.` : "Rien à réviser pour l'instant."}
          <p className="view-sub">Crée des flashcards depuis une page : menu IA › Flashcards de la page.</p>
          <button className="primary" onClick={onDone}>
            Retour aux notes
          </button>
        </div>
      </div>
    );

  return (
    <div className="view review">
      <div className="review-top">
        <h1 className="view-title">Révision</h1>
        <span className="review-count">
          {queue.length} restante{queue.length > 1 ? "s" : ""} · {done} faite{done > 1 ? "s" : ""}
        </span>
      </div>
      <div className="flashcard">
        {card.pageTitle && (
          <button className="flashcard-source" onClick={() => card.pageId && onOpenPage(card.pageId)}>
            {card.pageIcon || "📄"} {card.pageTitle}
          </button>
        )}
        <div className="flashcard-front">
          <MiniMarkdown text={card.front} />
        </div>
        {revealed ? (
          <div className="flashcard-back">
            <MiniMarkdown text={card.back} />
          </div>
        ) : (
          <button className="flashcard-reveal" onClick={() => setRevealed(true)}>
            Voir la réponse <kbd>espace</kbd>
          </button>
        )}
      </div>
      {revealed && (
        <div className="grades">
          {GRADES.map((g) => (
            <button key={g.grade} className={`grade grade-${g.grade}`} onClick={() => grade(g.grade)}>
              <span>{g.label}</span>
              <small>
                {formatDelay(schedule(card, g.grade).delay)} · <kbd>{g.key}</kbd>
              </small>
            </button>
          ))}
        </div>
      )}
      <button className="review-delete" onClick={remove}>
        Supprimer cette carte
      </button>
    </div>
  );
}
