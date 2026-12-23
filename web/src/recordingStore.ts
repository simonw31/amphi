import { useSyncExternalStore } from "react";
import { call, onNative } from "./bridge";

// État de l'enregistrement du cours et de la réécoute, alimenté par l'app Mac (événements « recorder » et « playback »).

export type Segment = { start: number; end: number; text: string };
export type RecordingMeta = { id: string; pageId: string | null; fileId: string; title: string; createdAt: number; duration: number; marks: string };
export type Recording = RecordingMeta & { segments: string };

export type RecorderState = {
  state: "idle" | "preparing" | "recording" | "paused";
  id: string | null;
  pageId: string | null;
  time: number;
  level: number;
  partial: string;
  segments: Segment[];
  message: string;
  /** Plus aucun son du micro (casque débranché…) : l'app Mac essaie de le reprendre. */
  lost: boolean;
  /** Nom du micro qui vient de prendre le relais, affiché quelques secondes. */
  mic: string;
};

export type Playback = { id: string | null; playing: boolean; time: number; duration: number };

let rec: RecorderState = { state: "idle", id: null, pageId: null, time: 0, level: 0, partial: "", segments: [], message: "", lost: false, mic: "" };
let playback: Playback = { id: null, playing: false, time: 0, duration: 0 };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const useRecorder = () => useSyncExternalStore(subscribe, () => rec);
export const usePlayback = () => useSyncExternalStore(subscribe, () => playback);
export const recorderState = () => rec;

let micTimer = 0;
onNative((event: any) => {
  if (event.type === "recorder") {
    const next = { ...rec };
    if (event.state) next.state = event.state;
    if (event.state === "idle") Object.assign(next, { level: 0, partial: "", message: "", lost: false, mic: "" });
    if (typeof event.lost === "boolean") next.lost = event.lost;
    if (typeof event.mic === "string") {
      next.mic = event.mic;
      window.clearTimeout(micTimer);
      micTimer = window.setTimeout(() => {
        rec = { ...rec, mic: "" };
        emit();
      }, 4000);
    }
    if (typeof event.time === "number") next.time = event.time;
    if (typeof event.level === "number") next.level = event.level;
    if (typeof event.partial === "string") next.partial = event.partial;
    if (Array.isArray(event.segments)) next.segments = [...next.segments, ...event.segments];
    if (typeof event.message === "string") next.message = event.message;
    rec = next;
    emit();
  } else if (event.type === "playback") {
    playback = { id: event.id ?? null, playing: Boolean(event.playing), time: event.time ?? 0, duration: event.duration ?? 0 };
    emit();
  }
});

// ---------------------------------------------------------------------------
// Commandes

export async function startRecording(pageId: string | null, title: string) {
  rec = { state: "preparing", id: null, pageId, time: 0, level: 0, partial: "", segments: [], message: "", lost: false, mic: "" };
  marks = {};
  emit();
  try {
    const started = await call<{ id: string }>("recStart", { pageId, title });
    rec = { ...rec, id: started.id, pageId };
    emit();
    return started.id;
  } catch (error) {
    rec = { ...rec, state: "idle" };
    emit();
    throw error;
  }
}

export const pauseRecording = () => call("recPause");
export const resumeRecording = () => call("recResume");

let stopping: ReturnType<typeof finishRecording> | null = null;

/** Termine l'enregistrement. Un second appel pendant la fin (double clic sur « Terminer ») ne refait rien. */
export async function stopRecording() {
  if (stopping) return null;
  stopping = finishRecording();
  try {
    return await stopping;
  } finally {
    stopping = null;
  }
}

async function finishRecording() {
  const id = rec.id;
  await flushMarks();
  const info = await call<{ id: string; duration: number; segments: number } | null>("recStop");
  rec = { ...rec, state: "idle", level: 0, partial: "" };
  emit();
  return info ?? (id ? { id, duration: rec.time, segments: rec.segments.length } : null);
}

export const playRecording = (id: string, at?: number, rate = 1) => call("playRecording", { id, at, rate });
export const pausePlayback = () => call("pausePlayback");
export const seekPlayback = (at: number) => call("seekPlayback", { at });

// ---------------------------------------------------------------------------
// Notes reliées au cours : le moment où chaque bloc a été commencé pendant l'enregistrement.

let marks: Record<string, number> = {};
let saveTimer = 0;

/** À appeler quand on écrit dans un bloc : la première fois, il reçoit l'instant du cours. */
export function markBlock(pageId: string, blockId: string) {
  if ((rec.state !== "recording" && rec.state !== "paused") || !rec.id || rec.pageId !== pageId || blockId in marks) return;
  // Un peu avant : on commence souvent à écrire après que le prof a fini sa phrase.
  marks[blockId] = Math.max(0, Math.round(rec.time - 4));
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => void flushMarks(), 1500);
}

async function flushMarks() {
  window.clearTimeout(saveTimer);
  if (!rec.id) return;
  await call("saveRecordingMarks", { id: rec.id, marks: JSON.stringify(marks) }).catch(() => undefined);
}

export function parseSegments(raw: string | undefined): Segment[] {
  try {
    return JSON.parse(raw || "[]");
  } catch {
    return [];
  }
}

export function parseMarks(raw: string | undefined): Record<string, number> {
  try {
    return JSON.parse(raw || "{}");
  } catch {
    return {};
  }
}

export function clock(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

export function lectureTitle(date = new Date()) {
  return `Cours du ${date.toLocaleDateString("fr-FR", { day: "numeric", month: "long" })} à ${date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }).replace(":", " h ")}`;
}
