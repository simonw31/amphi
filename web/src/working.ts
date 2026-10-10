import { useSyncExternalStore } from "react";

// Pages sur lesquelles un agent de l'écran Agents travaille (lecture ou modification), pour les animer
// dans la barre latérale. Les demandes faites dans une page (⌘J) passent, elles, par les tâches de ai.ts.

let pages = new Map<string, number>();
const listeners = new Set<() => void>();
let snapshot: Set<string> = new Set();

function publish() {
  snapshot = new Set(pages.keys());
  listeners.forEach((l) => l());
}

export function markWorking(ids: string[]) {
  const next = new Map(pages);
  for (const id of ids) next.set(id, (next.get(id) ?? 0) + 1);
  pages = next;
  publish();
  return () => {
    const after = new Map(pages);
    for (const id of ids) {
      const n = (after.get(id) ?? 1) - 1;
      if (n > 0) after.set(id, n);
      else after.delete(id);
    }
    pages = after;
    publish();
  };
}

export function useWorkingPages() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => snapshot,
  );
}
