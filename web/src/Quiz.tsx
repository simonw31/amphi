import "./screens-base.css";
import "./screens-study.css";
import { useEffect, useState, type CSSProperties } from "react";
import { Check, RotateCcw, X } from "lucide-react";
import { call } from "./bridge";
import { typingElsewhere } from "./keys";

export type QuizData = {
  title: string;
  questions: { question: string; choices: string[]; answer: number; explanation?: string }[];
};

export type StoredQuiz = { id: string; pageId: string; title: string; data: string; best: number | null; createdAt: number };

const LETTERS = ["A", "B", "C", "D", "E", "F"];

export function QuizPlayer({ quiz, onClose }: { quiz: StoredQuiz; onClose(): void }) {
  const data: QuizData = JSON.parse(quiz.data);
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [answers, setAnswers] = useState<number[]>([]);
  const finished = index >= data.questions.length;
  const score = answers.filter((a, i) => a === data.questions[i].answer).length;
  const question = data.questions[index];

  const pick = (choice: number) => {
    if (picked !== null || finished) return;
    setPicked(choice);
    setAnswers((list) => [...list, choice]);
  };

  const next = () => {
    if (picked === null) return;
    setPicked(null);
    setIndex((i) => i + 1);
  };

  const restart = () => {
    setIndex(0);
    setPicked(null);
    setAnswers([]);
  };

  useEffect(() => {
    if (finished) call("setQuizBest", { id: quiz.id, score: score / data.questions.length });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finished]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Palette ou menu ouvert par-dessus le quiz : les lettres tapées là ne répondent pas aux questions.
      if (e.metaKey || e.ctrlKey || e.altKey || typingElsewhere(e, ".palette-backdrop, .np-backdrop, .context-menu")) return;
      if (e.key === "Escape") return onClose();
      // ↵ sur un bouton : c'est le bouton qui agit, pas le raccourci.
      if ((e.key === "Enter" || e.key === " ") && (e.target as Element)?.tagName === "BUTTON") return;
      if (finished) {
        if (e.key === "Enter") restart();
        return;
      }
      const letter = LETTERS.indexOf(e.key.toUpperCase());
      const digit = Number(e.key) - 1;
      if (letter >= 0 && letter < question.choices.length) pick(letter);
      else if (digit >= 0 && digit < question.choices.length) pick(digit);
      else if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        next();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const total = data.questions.length;
  const ratio = total ? score / total : 0;
  const correct = picked !== null && !finished && picked === question.answer;

  return (
    <div className="overlay sx-overlay sx" onMouseDown={onClose}>
      <div className="sx-dialog qz" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label={data.title}>
        <div className="qz-head">
          <span className="qz-title ellipsis">{data.title || quiz.title}</span>
          <span className="qz-progress">{finished ? "Terminé" : `${index + 1} / ${total}`}</span>
          <button className="sx-icon" onClick={onClose} aria-label="Fermer">
            <X size={16} />
          </button>
        </div>
        <div className="qz-steps" aria-hidden>
          {data.questions.map((q, i) => {
            const state = i < answers.length ? (answers[i] === q.answer ? "right" : "wrong") : i === index && !finished ? "current" : "";
            return <span key={i} className={state} />;
          })}
        </div>
        {!finished ? (
          <div className="qz-body" key={index}>
            <div className="qz-question">{question.question}</div>
            <div className={`qz-choices${picked !== null ? " answered" : ""}`}>
              {question.choices.map((choice, i) => {
                const state = picked === null ? "" : i === question.answer ? " right" : i === picked ? " wrong" : " dim";
                return (
                  <button
                    key={i}
                    className={`qz-choice${state}`}
                    style={{ animationDelay: `${60 + i * 35}ms` }}
                    onClick={() => pick(i)}
                    aria-disabled={picked !== null}
                  >
                    <span className="qz-letter">{LETTERS[i]}</span>
                    <span className="qz-choice-text">{choice}</span>
                    {state === " right" && <Check size={16} strokeWidth={2.4} className="qz-mark" />}
                    {state === " wrong" && <X size={16} strokeWidth={2.4} className="qz-mark" />}
                  </button>
                );
              })}
            </div>
            {picked !== null ? (
              <div className={`qz-feedback ${correct ? "right" : "wrong"}`}>
                <div className="qz-feedback-text">
                  <strong>{correct ? "Bonne réponse." : `Réponse : ${LETTERS[question.answer]}.`}</strong> {question.explanation}
                </div>
                <button className="sx-btn primary" onClick={next} autoFocus>
                  {index + 1 < total ? "Question suivante" : "Voir le score"} <kbd>↵</kbd>
                </button>
              </div>
            ) : (
              <div className="qz-hint">
                Réponds avec <kbd>A</kbd>–<kbd>{LETTERS[Math.max(0, question.choices.length - 1)]}</kbd> ou <kbd>1</kbd>–<kbd>{question.choices.length}</kbd>
              </div>
            )}
          </div>
        ) : (
          <div className="qz-body qz-end">
            <div className={`qz-ring${score === total ? " perfect" : ""}`} style={{ "--p": ratio } as CSSProperties}>
              <svg viewBox="0 0 100 100" aria-hidden>
                <circle cx="50" cy="50" r="44" pathLength={100} className="qz-ring-track" />
                <circle cx="50" cy="50" r="44" pathLength={100} className="qz-ring-fill" />
              </svg>
              <span className="qz-score">
                {score}
                <small>/ {total}</small>
              </span>
            </div>
            <p className="qz-verdict">{score === total ? "Parfait." : ratio >= 0.7 ? "Bien joué." : "À retravailler."}</p>
            {data.questions.some((q, i) => answers[i] !== q.answer) && (
              <div className="qz-review">
                <div className="sx-label">À revoir</div>
                {data.questions.map((q, i) =>
                  answers[i] === q.answer ? null : (
                    <div key={i} className="qz-review-item" style={{ animationDelay: `${200 + i * 40}ms` }}>
                      <div className="qz-review-q">{q.question}</div>
                      <div className="qz-review-a">
                        <Check size={14} strokeWidth={2.4} />
                        <span>
                          <strong>{q.choices[q.answer]}</strong>
                          {q.explanation ? ` — ${q.explanation}` : ""}
                        </span>
                      </div>
                    </div>
                  ),
                )}
              </div>
            )}
            <div className="qz-end-actions">
              <button className="sx-btn" onClick={onClose}>
                Fermer
              </button>
              <button className="sx-btn primary" onClick={restart}>
                <RotateCcw size={14} /> Refaire <kbd>↵</kbd>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
