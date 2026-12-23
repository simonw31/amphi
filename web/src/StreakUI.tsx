import "./streak.css";
import { useEffect, useState } from "react";
import { Flame } from "lucide-react";
import { refreshStreak, useStreak } from "./streak";
import { useToday } from "./dates";
import { playSound } from "./sounds";

/** Pastille de série pour l'accueil : la flamme, le nombre de jours, et les 7 derniers jours en points. */
export function StreakChip() {
  const streak = useStreak();
  const day = useToday();
  useEffect(refreshStreak, [day]);
  const lit = streak.today;
  const title = streak.current
    ? `${streak.current} jour${streak.current > 1 ? "s" : ""} d'affilée${lit ? "" : " — écris ou révise aujourd'hui pour continuer"} · record ${streak.best}`
    : "Écris ou révise aujourd'hui pour lancer ta série";
  return (
    <div className={`streak-chip${lit ? " lit" : ""}${streak.current ? "" : " empty"}`} title={title}>
      <span className="streak-flame" key={streak.current}>
        <Flame size={16} strokeWidth={2.2} />
      </span>
      <span className="streak-count">
        <strong>{streak.current}</strong> {streak.current > 1 ? "jours" : "jour"}
      </span>
      <span className="streak-week" aria-hidden>
        {streak.week.map((d, i) => (
          <span key={d.key} className={`streak-dot${d.done ? " done" : ""}${i === 6 ? " today" : ""}`} style={{ animationDelay: `${i * 40}ms` }} />
        ))}
      </span>
    </div>
  );
}

/** Petite célébration quand la série grandit (premier geste du jour) : une flamme qui monte, le compte, une note. */
export function StreakBurst() {
  const [shown, setShown] = useState<{ n: number; id: number } | null>(null);
  useEffect(() => {
    const on = (event: Event) => {
      const n = (event as CustomEvent<number>).detail;
      if (!n) return;
      setShown({ n, id: Date.now() });
      playSound("done");
    };
    window.addEventListener("amphi:streak", on);
    return () => window.removeEventListener("amphi:streak", on);
  }, []);
  useEffect(() => {
    if (!shown) return;
    const t = window.setTimeout(() => setShown(null), 2600);
    return () => window.clearTimeout(t);
  }, [shown]);
  if (!shown) return null;
  return (
    <div className="streak-burst" key={shown.id} role="status">
      <span className="streak-burst-flame">
        <Flame size={22} strokeWidth={2.2} />
      </span>
      <span>
        {shown.n === 1 ? (
          <>Série lancée : <strong>1 jour</strong></>
        ) : (
          <>
            <strong>{shown.n} jours</strong> d'affilée
          </>
        )}
      </span>
    </div>
  );
}
