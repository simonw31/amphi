import { mockCall } from "./mock";

export type PageMeta = {
  id: string;
  parentId: string | null;
  title: string;
  icon: string;
  sort: number;
  updatedAt: number;
};

export type Page = PageMeta & { content: string };

export type SearchHit = { id: string; title: string; icon: string; snippet: string };

export type NativeEvent =
  | { type: "command"; name: string }
  | { type: "photoIncoming" }
  | { type: "insertImage"; url: string; pageId: string | null; straightened: boolean };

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
