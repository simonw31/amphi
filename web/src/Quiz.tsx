import { useEffect, useState } from "react";
import { call } from "./bridge";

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
      if (e.metaKey) return;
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

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="quiz" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label={data.title}>
        <div className="quiz-head">
          <span className="quiz-title">{data.title || quiz.title}</span>
          <span className="quiz-progress">
            {finished ? "Terminé" : `${index + 1} / ${data.questions.length}`}
          </span>
          <button className="icon-button" onClick={onClose} aria-label="Fermer">
            ✕
          </button>
        </div>
        <div className="quiz-bar">
          <div style={{ width: `${(Math.min(index, data.questions.length) / data.questions.length) * 100}%` }} />
        </div>
        {!finished ? (
          <div className="quiz-body">
            <div className="quiz-question">{question.question}</div>
            <div className="quiz-choices">
              {question.choices.map((choice, i) => {
                const state =
                  picked === null ? "" : i === question.answer ? " right" : i === picked ? " wrong" : " dim";
                return (
                  <button key={i} className={`quiz-choice${state}`} onClick={() => pick(i)}>
                    <span className="quiz-letter">{LETTERS[i]}</span>
                    {choice}
                  </button>
                );
              })}
            </div>
            {picked !== null && (
              <div className={`quiz-feedback ${picked === question.answer ? "right" : "wrong"}`}>
                <strong>{picked === question.answer ? "Bonne réponse." : `Réponse : ${LETTERS[question.answer]}.`}</strong>{" "}
                {question.explanation}
                <button className="primary" onClick={next} autoFocus>
                  {index + 1 < data.questions.length ? "Question suivante" : "Voir le score"} <kbd>↵</kbd>
                </button>
              </div>
            )}
            <div className="quiz-hint">
              Réponds avec <kbd>A</kbd>–<kbd>D</kbd> ou <kbd>1</kbd>–<kbd>4</kbd>
            </div>
          </div>
        ) : (
          <div className="quiz-body quiz-end">
            <div className="quiz-score">
              {score} / {data.questions.length}
            </div>
            <p>{score === data.questions.length ? "Parfait." : score / data.questions.length >= 0.7 ? "Bien joué." : "À retravailler."}</p>
            {data.questions.some((q, i) => answers[i] !== q.answer) && (
              <div className="quiz-review">
                <div className="quiz-review-title">À revoir</div>
                {data.questions.map((q, i) =>
                  answers[i] === q.answer ? null : (
                    <div key={i} className="quiz-review-item">
                      <div className="quiz-review-q">{q.question}</div>
                      <div>
                        <strong>{q.choices[q.answer]}</strong>
                        {q.explanation ? ` — ${q.explanation}` : ""}
                      </div>
                    </div>
                  ),
                )}
              </div>
            )}
            <div className="quiz-end-actions">
              <button className="primary" onClick={restart}>
                Refaire <kbd>↵</kbd>
              </button>
              <button onClick={onClose}>Fermer</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
