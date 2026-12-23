import { call, type Page } from "./bridge";
import { flushNotes } from "./notesSync";
import { blocksToText } from "./PageEditor";

// Photo prête alors que la page où elle a été prise n'est plus à l'écran : elle est rangée à la fin de cette page,
// sans déranger celle qu'on écrit. Page supprimée, tableau blanc ou contenu illisible : une nouvelle page la reçoit.

const imageBlock = (url: string) => ({ id: crypto.randomUUID(), type: "image", props: { url }, content: undefined, children: [] });

function blocksOf(page: Page | null): any[] | null {
  if (!page || page.view === "board") return null;
  if (!page.content) return [];
  try {
    const blocks = JSON.parse(page.content);
    return Array.isArray(blocks) ? blocks : null;
  } catch {
    return null;
  }
}

async function store(pageId: string, url: string, alive: boolean): Promise<{ id: string; title: string; created: boolean }> {
  // Ce qui est tapé à droite dans cette page est enregistré d'abord.
  await flushNotes();
  const page = alive ? await call<Page | null>("getPage", { id: pageId }) : null;
  const blocks = blocksOf(page);
  if (!page || !blocks) {
    const created = await call<Page>("createPage", { parentId: null, title: "Photo", content: JSON.stringify([imageBlock(url)]) });
    return { id: created.id, title: "Photo", created: true };
  }
  // La ligne vide que l'éditeur garde en bas de page reste en bas.
  const last = blocks[blocks.length - 1];
  const empty = last?.type === "paragraph" && !last.content?.length && !last.children?.length;
  const next = empty ? [...blocks.slice(0, -1), imageBlock(url), last] : [...blocks, imageBlock(url)];
  await call("savePage", { id: page.id, title: page.title, icon: page.icon, content: JSON.stringify(next), plain: blocksToText(next) });
  window.dispatchEvent(new CustomEvent("amphi:pages-edited", { detail: [page.id] }));
  return { id: page.id, title: page.title || "Sans titre", created: false };
}

// Une photo à la fois : deux ajouts en même temps dans la même page s'effaceraient.
let queue: Promise<unknown> = Promise.resolve();

export function storePhoto(pageId: string, url: string, alive: boolean) {
  const done = queue.then(() => store(pageId, url, alive));
  queue = done.catch(() => undefined);
  return done;
}
