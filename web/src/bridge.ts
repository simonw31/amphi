import { mockCall } from "./mock";

export type PageMeta = {
  id: string;
  parentId: string | null;
  title: string;
  icon: string;
  sort: number;
  updatedAt: number;
  createdAt?: number;
  /** doc : notes ; folder : dossier ; board : tableau blanc (scène Excalidraw dans `content`). */
  view?: "doc" | "folder" | "board";
  fileCount?: number;
};

export type FileMeta = { id: string; pageId: string | null; name: string; ext: string; size: number; createdAt: number };

export const fileUrl = (f: Pick<FileMeta, "id" | "ext">) => `amphi://file/${f.id}${f.ext ? `.${f.ext}` : ""}`;
export const thumbUrl = (f: Pick<FileMeta, "id">) => `amphi://thumb/${f.id}.png`;

export type Page = PageMeta & { content: string };

export type SearchHit = { id: string; title: string; icon?: string; snippet: string; kind?: "file"; ext?: string; pageId?: string };

export type NativeEvent =
  | { type: "command"; name: string }
  | { type: "photoIncoming" }
  | { type: "insertImage"; url: string; pageId: string | null; straightened: boolean }
  | { type: "openFile"; id: string };

/**
 * Touche qui appartient à une saisie en cours de composition (accent mort, saisie chinoise ou japonaise…) : ↵ y valide
 * le mot, Échap l'annule. Sous WebKit, le ↵ final arrive après `compositionend` : seul `keyCode` 229 le trahit.
 */
export const composing = (e: { nativeEvent: KeyboardEvent }) => e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229;

type Handler = { postMessage(message: unknown): Promise<string> };

const native: Handler | undefined = (window as any).webkit?.messageHandlers?.amphi;

/** Vrai dans l'app Mac, faux dans un navigateur (données de démonstration en localStorage). */
export const isNative = Boolean(native);

async function send(method: string, params: Record<string, unknown>): Promise<unknown> {
  if (!native) return mockCall(method, params);
  const raw = await native.postMessage({ method, params });
  return JSON.parse(raw).v;
}

export async function call<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  // Ces appels modifient ou copient le texte enregistré : il faut d'abord que le dernier texte tapé y soit.
  if (method === "addTask" || method === "setTaskChecked" || method === "snapshot") {
    if (!(await saveUnsaved(params.pageId as string | undefined))) throw new Error("Page pas encore enregistrée");
  }
  const id = params.id as string;
  const kept = unsaved.get(id);
  // Renommée ailleurs : la prochaine tentative ne doit pas remettre l'ancien titre.
  if (method === "renamePage" && kept) unsaved.set(id, { ...kept, title: params.title as string, icon: params.icon as string });
  const result = await send(method, params);
  // Écrit : le texte gardé jusque-là est dépassé (sauf s'il a changé pendant l'écriture).
  if (method === "savePage" && kept && unsaved.get(id) === kept) unsaved.delete(id);
  if (method === "getPage" && result) {
    const last = unsaved.get(id);
    if (last) return { ...result, title: last.title, icon: last.icon, content: last.content } as T;
  }
  return result as T;
}

// --- Texte pas encore enregistré -------------------------------------------
// Si un enregistrement échoue (disque plein, base occupée), le texte est gardé ici, page par page, même une fois
// l'éditeur fermé. Relire la page rend ce texte-là, et chaque nouvelle tentative n'envoie que le plus récent.

type PageText = { id: string; title: string; icon: string; content: string; plain: string; markdown?: string };
const unsaved = new Map<string, PageText>();
const retries = new Map<string, { timer: number; failures: number }>();

/** Enregistre le texte d'une page. Faux si ça échoue : il est gardé et réessayé tout seul (« amphi:saved » une fois écrit). */
export async function saveText(text: PageText): Promise<boolean> {
  unsaved.set(text.id, text);
  return attempt(text.id);
}

/** Retente tout de suite ce qui n'a pas pu être enregistré (une page, ou toutes). Vrai s'il ne reste rien. */
export async function saveUnsaved(id?: string): Promise<boolean> {
  const ids = id ? [id] : [...unsaved.keys()];
  return (await Promise.all(ids.map(attempt))).every(Boolean);
}

async function attempt(id: string): Promise<boolean> {
  const text = unsaved.get(id);
  if (!text) {
    // Tout est écrit, par nous ou par une écriture plus récente.
    if (retries.has(id)) {
      window.clearTimeout(retries.get(id)?.timer);
      retries.delete(id);
      if (!unsaved.size) window.dispatchEvent(new CustomEvent("amphi:saved"));
    }
    return true;
  }
  try {
    await call("savePage", text);
  } catch {
    const failures = (retries.get(id)?.failures ?? 0) + 1;
    window.clearTimeout(retries.get(id)?.timer);
    retries.set(id, { failures, timer: window.setTimeout(() => void attempt(id), Math.min(5_000, 1000 * 2 ** failures)) });
    return false;
  }
  // Changé pendant l'écriture (page renommée…) : ce qui reste part aussitôt.
  return attempt(id);
}

const listeners = new Set<(event: NativeEvent) => void>();

export function emitNative(event: NativeEvent) {
  listeners.forEach((listener) => listener(event));
}

(window as any).amphiNative = emitNative;

export function onNative(listener: (event: NativeEvent) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
