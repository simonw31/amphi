import { useSyncExternalStore } from "react";
import { call } from "./bridge";

// Série de jours de travail d'affilée : un jour compte dès qu'on écrit dans ses notes ou qu'on révise.
// Les jours sont gardés dans la préférence « streak.days » (AAAA-MM-JJ, les 400 derniers).

const KEY = "streak.days";
const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const shift = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

let days: Set<string> | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
let snapshot: StreakState = { current: 0, best: 0, today: false, week: [] };

export type StreakState = {
  /** Jours d'affilée (aujourd'hui compris s'il compte déjà, sinon jusqu'à hier). */
  current: number;
  best: number;
  /** Aujourd'hui compte déjà. */
  today: boolean;
  /** Les 7 derniers jours, du plus ancien à aujourd'hui. */
  week: { key: string; label: string; done: boolean }[];
};

function compute(set: Set<string>): StreakState {
  const now = new Date();
  const today = set.has(dayKey(now));
  let current = 0;
  for (let d = today ? now : shift(now, -1); set.has(dayKey(d)); d = shift(d, -1)) current++;
  // Meilleure série : parcours des jours triés.
  const sorted = [...set].sort();
  let best = 0;
  let run = 0;
  let previous: string | null = null;
  for (const key of sorted) {
    const [y, m, dd] = key.split("-").map(Number);
    run = previous && dayKey(shift(new Date(y, m - 1, dd), -1)) === previous ? run + 1 : 1;
    best = Math.max(best, run);
    previous = key;
  }
  const week = Array.from({ length: 7 }, (_, i) => {
    const d = shift(now, i - 6);
    return { key: dayKey(d), label: d.toLocaleDateString("fr-FR", { weekday: "narrow" }), done: set.has(dayKey(d)) };
  });
  return { current, best: Math.max(best, current), today, week };
}

function publish() {
  snapshot = compute(days ?? new Set());
  listeners.forEach((l) => l());
}

function load() {
  loading ??= call<string | null>("getPref", { key: KEY })
    .then((raw) => {
      try {
        const list = JSON.parse(raw ?? "[]");
        days = new Set(Array.isArray(list) ? list.filter((d) => typeof d === "string") : []);
      } catch {
        days = new Set();
      }
      publish();
    })
    .catch(() => {
      // Lecture ratée : on réessaiera. Surtout ne pas repartir de zéro, la série enregistrée serait écrasée.
      loading = null;
    });
  return loading;
}

/**
 * Note que l'on a travaillé aujourd'hui. Renvoie la nouvelle série si c'est le premier geste du jour
 * (pour la célébrer), sinon null. Peu coûteux : une fois le jour compté, plus rien n'est écrit.
 */
export async function markActive(): Promise<number | null> {
  await load();
  const key = dayKey();
  if (!days || days.has(key)) return null;
  days.add(key);
  const list = [...days].sort().slice(-400);
  days = new Set(list);
  void call("setPref", { key: KEY, value: JSON.stringify(list) });
  publish();
  window.dispatchEvent(new CustomEvent("amphi:streak", { detail: snapshot.current }));
  return snapshot.current;
}

/** Nouveau jour : la série affichée se recalcule. */
export function refreshStreak() {
  if (days) publish();
}

/** Relit la série depuis les préférences (après une importation ou une restauration). */
export function reloadStreak() {
  loading = null;
  return load();
}

export function useStreak() {
  void load();
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => snapshot,
  );
}
