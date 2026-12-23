import { useEffect, useState } from "react";

// Dates des tâches et des échéances. Les jours se décalent sur le calendrier (jamais de + 24 h :
// le jour du changement d'heure en dure 23 ou 25), et une date impossible (31/02, 15/20) n'en est pas une.

export const DAY = 86400000;
export const MONTHS = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"];
export const WEEKDAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];

/** Sans majuscules ni accents, apostrophes droites : pour comparer et chercher. */
export const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’`]/g, "'")
    .replace(/œ/g, "oe");

export const startOfDay = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** Ce jour s'il existe (mois de 0 à 11), sinon null. */
export function validDay(year: number, month: number, day: number): Date | null {
  const d = new Date(year, month, day);
  return d.getFullYear() === year && d.getMonth() === month && d.getDate() === day ? d : null;
}

/** Jour et mois sans année : l'occurrence comprise entre `back` jours avant aujourd'hui et `ahead` jours après. */
export function nearestDay(day: number, month: number, today: Date, back: number, ahead: number): Date | null {
  const start = startOfDay(today);
  const from = addDays(start, -back).getTime();
  const to = addDays(start, ahead).getTime();
  for (let y = start.getFullYear() - 1; y <= start.getFullYear() + 1; y++) {
    const d = validDay(y, month, day);
    if (d && d.getTime() >= from && d.getTime() <= to) return d;
  }
  return null;
}

/** Tâche sans année : jusqu'à deux mois de retard, sinon la prochaine fois (« 20/12 » lu en janvier est en retard). */
function taskDay(day: number, month: number, start: Date): Date | null {
  const near = nearestDay(day, month, start, 60, 306);
  if (near) return near;
  // 29 février : la prochaine année bissextile.
  for (let y = start.getFullYear(); y <= start.getFullYear() + 8; y++) {
    const d = validDay(y, month, day);
    if (d && d >= start) return d;
  }
  return null;
}

/** Date écrite en toutes lettres ou en chiffres : 12/10, 12/10/2026, « le 12 octobre 2026 ». */
function writtenDate(t: string, start: Date): Date | null {
  for (const m of t.matchAll(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?\b/g)) {
    const [day, month] = [Number(m[1]), Number(m[2]) - 1];
    const d = m[3] ? validDay(Number(m[3].length === 2 ? `20${m[3]}` : m[3]), month, day) : taskDay(day, month, start);
    if (d) return d;
  }
  for (const m of t.matchAll(new RegExp(`\\b(\\d{1,2})(?:er)?\\s+(${MONTHS.join("|")})(?:\\s+(\\d{4}))?\\b`, "g"))) {
    const [day, month] = [Number(m[1]), MONTHS.indexOf(m[2])];
    const d = m[3] ? validDay(Number(m[3]), month, day) : taskDay(day, month, start);
    if (d) return d;
  }
  return null;
}

/** Repère une échéance dans le texte : 12/10, 12/10/2026, « le 12 octobre », demain, vendredi… */
export function dueDate(text: string, today = new Date()): Date | null {
  const t = fold(text);
  const start = startOfDay(today);
  const written = writtenDate(t, start);
  if (written) return written;
  if (/\baujourd'?hui\b|\bce soir\b/.test(t)) return start;
  if (/\bapres-demain\b/.test(t)) return addDays(start, 2);
  if (/\bdemain\b/.test(t)) return addDays(start, 1);
  const weekday = t.match(new RegExp(`\\b(${WEEKDAYS.join("|")})\\b`));
  if (weekday) return addDays(start, (WEEKDAYS.indexOf(weekday[1]) - start.getDay() + 7) % 7 || 7);
  return null;
}

/** « 12/10 », avec l'année seulement si « 12/10 » tout court serait compris autrement. */
export function shortDay(d: Date, today = new Date()) {
  const text = `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
  return dueDate(text, today)?.getTime() === startOfDay(d).getTime() ? text : `${text}/${d.getFullYear()}`;
}

/**
 * Texte d'une nouvelle tâche avec sa vraie date. « demain » ou « vendredi » se relisent chaque jour par rapport au
 * jour même : la tâche ne serait jamais due. On écrit donc la date à côté. `chosen` : date choisie dans le calendrier.
 */
export function datedTask(text: string, chosen: Date | null = null, today = new Date()): string {
  const written = writtenDate(fold(text), startOfDay(today));
  if (written && (!chosen || written.getTime() === startOfDay(chosen).getTime())) return text;
  // Le texte cite une autre date que celle choisie : la première lue gagne, on met donc la bonne devant.
  if (written && chosen) return `${shortDay(chosen, today)} — ${text}`;
  const date = chosen ?? dueDate(text, today);
  return date ? `${text} — ${shortDay(date, today)}` : text;
}

/** Aujourd'hui à minuit ; change tout seul au passage de minuit, et au réveil du Mac. */
export function useToday(): Date {
  const [today, setToday] = useState(() => startOfDay());
  useEffect(() => {
    let timer = 0;
    const check = () => {
      window.clearTimeout(timer);
      const now = startOfDay();
      setToday((d) => (d.getTime() === now.getTime() ? d : now));
      timer = window.setTimeout(check, addDays(now, 1).getTime() - Date.now() + 500);
    };
    check();
    // Une minuterie s'arrête pendant la veille : on revérifie quand la fenêtre revient.
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return today;
}
