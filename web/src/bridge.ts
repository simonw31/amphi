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

export async function call<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  if (!native) return mockCall(method, params) as Promise<T>;
  const raw = await native.postMessage({ method, params });
  return JSON.parse(raw).v as T;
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
