import { call } from "./bridge";

// Écritures dans une page depuis un autre écran (tâches cochées ou ajoutées). La page peut être ouverte dans
// l'éditeur ou dans le volet de droite : on enregistre d'abord ce qui y est tapé, on écrit, puis elle se recharge.
// Sinon l'éditeur, resté sur l'ancien contenu, effacerait la tâche à la frappe suivante.

/** Enregistre tout de suite ce qui reste en attente dans les éditeurs ouverts. */
export const flushNotes = (): Promise<unknown> => (window as any).amphiFlush?.() ?? Promise.resolve();

function changed(pageId?: string | null) {
  if (pageId) window.dispatchEvent(new CustomEvent("amphi:pages-edited", { detail: [pageId] }));
  window.dispatchEvent(new CustomEvent("amphi-tasks-changed"));
}

export async function setTaskChecked(task: { pageId: string; blockId: string }, checked: boolean) {
  await flushNotes();
  await call("setTaskChecked", { pageId: task.pageId, blockId: task.blockId, checked });
  changed(task.pageId);
}

export async function addTask(text: string, pageId?: string | null) {
  await flushNotes();
  const done = await call<{ pageId: string; blockId: string }>("addTask", { text, pageId: pageId || undefined });
  changed(done?.pageId);
  return done;
}
