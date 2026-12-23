// Éditeurs montés à l'écran (page de gauche, volet de droite). Quand un agent modifie une page ouverte,
// on passe par son éditeur plutôt que par la base : le curseur ne bouge pas, ⌘Z annule, et ce qu'on tape
// au même moment n'écrase rien.

export type LiveEditor = { editor: any; flush(): Promise<void> };

const live = new Map<string, Set<LiveEditor>>();

/** À appeler au montage de l'éditeur ; la fonction renvoyée le retire. */
export function registerLiveEditor(pageId: string, entry: LiveEditor) {
  const set = live.get(pageId) ?? new Set<LiveEditor>();
  live.set(pageId, set.add(entry));
  return () => {
    set.delete(entry);
    if (!set.size && live.get(pageId) === set) live.delete(pageId);
  };
}

/** L'éditeur ouvert sur cette page, s'il y en a un. */
export const liveEditor = (pageId: string): LiveEditor | null => [...(live.get(pageId) ?? [])].pop() ?? null;

/** Le prochain changement commence une étape d'annulation à lui : ⌘Z ne reprend pas la frappe d'avant. */
export const newUndoStep = (tr: any) => tr.setMeta("closeHistory$", true);

/** Amène l'éditeur à l'état `next` sans toucher aux blocs communs (mêmes identifiants, même ordre). Une seule annulation. */
export function syncEditor(editor: any, next: any[]) {
  editor.transact((tr: any) => {
    newUndoStep(tr);
    const current = editor.document as any[];
    const have = new Set(current.map((b) => b.id));
    const wanted = next.length ? next : [{ type: "paragraph" }];
    const keep = new Set(wanted.map((b) => b.id));
    let group: any[] = [];
    for (const block of wanted) {
      if (!have.has(block.id)) {
        group.push(block);
        continue;
      }
      if (group.length) editor.insertBlocks(group, block.id, "before");
      group = [];
    }
    if (group.length) editor.insertBlocks(group, current[current.length - 1].id, "after");
    const gone = current.filter((b) => !keep.has(b.id)).map((b) => b.id);
    if (gone.length) editor.removeBlocks(gone);
  });
}
