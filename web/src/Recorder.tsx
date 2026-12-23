import "./recorder.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { Copy, FilePlus2, Mic, Pause, Play, Search, Sparkles, Square, Trash2, X } from "lucide-react";
import { call } from "./bridge";
import {
  clock,
  parseMarks,
  parseSegments,
  pauseRecording,
  pausePlayback,
  playRecording,
  resumeRecording,
  seekPlayback,
  usePlayback,
  useRecorder,
  type Recording,
  type RecordingMeta,
  type Segment,
} from "./recordingStore";

// ---------------------------------------------------------------------------
// Barre d'enregistrement : flotte en bas de la fenêtre pendant le cours.

const BARS = [0.55, 0.8, 1, 0.8, 0.55];

/** Point rouge, chrono et barres du micro. */
function RecMeter() {
  const r = useRecorder();
  const live = r.state === "recording";
  return (
    <>
      <span className="rec-dot" aria-hidden />
      <span className="rec-time">{clock(r.time)}</span>
      <span className="rec-level" aria-hidden>
        {BARS.map((weight, i) => (
          <span key={i} style={{ transform: `scaleY(${live ? Math.max(0.12, Math.min(1, r.level * weight * (0.85 + ((i * 37) % 10) / 30))) : 0.12})` }} />
        ))}
      </span>
    </>
  );
}

/** Pause / reprise et fin de l'enregistrement. */
function RecButtons({ onStop }: { onStop(): void }) {
  const r = useRecorder();
  return (
    <>
      {r.state !== "preparing" && (
        <button
          className="rec-btn"
          onClick={() => void (r.state === "paused" ? resumeRecording() : pauseRecording())}
          title={r.state === "paused" ? "Reprendre" : "Pause"}
          aria-label={r.state === "paused" ? "Reprendre" : "Pause"}
        >
          {r.state === "paused" ? <Mic size={14} /> : <Pause size={14} fill="currentColor" />}
        </button>
      )}
      <button className="rec-btn stop" onClick={onStop} disabled={r.state === "preparing"}>
        <Square size={10} fill="currentColor" /> Terminer
      </button>
    </>
  );
}

/** Les derniers mots entendus, sans déborder. */
const tail = (text: string, max = 70) => (text.length > max ? `…${text.slice(-max).replace(/^\S*\s/, "")}` : text);

export function RecorderBar({ onStop, onOpen, hidden }: { onStop(): void; onOpen(id: string): void; hidden?: boolean }) {
  const r = useRecorder();
  if (r.state === "idle" || hidden) return null;
  const last = r.segments[r.segments.length - 1]?.text ?? "";
  const notice = r.lost ? "Le micro ne répond plus, je le reprends dès que possible…" : r.mic ? `Micro : ${r.mic}` : "";
  const caption = r.state === "preparing" ? r.message || "Préparation du micro…" : notice || tail(r.partial || last) || "J'écoute…";
  return (
    <div className={`rec-bar ${r.state}${r.lost ? " lost" : ""}`} role="status" aria-label="Enregistrement du cours">
      <RecMeter />
      <button className="rec-caption" onClick={() => r.id && onOpen(r.id)} title="Voir la transcription">
        <span key={notice || (r.partial ? "live" : last)} className={!notice && r.partial ? "rec-partial" : "rec-final"}>
          {caption}
        </span>
      </button>
      <RecButtons onStop={onStop} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Transcription : réécoute, recherche, et usages (compléter les notes, insérer, copier).

export function TranscriptPanel(props: {
  recordingId: string;
  onStop(): void;
  onClose(): void;
  onComplete(transcript: string, title: string): void;
  onInsert(segments: Segment[], title: string): void;
  onDeleted(): void;
}) {
  const r = useRecorder();
  const playback = usePlayback();
  const [recording, setRecording] = useState<Recording | null>(null);
  const [query, setQuery] = useState("");
  const [rate, setRate] = useState(1);
  const list = useRef<HTMLDivElement>(null);
  const recordingLive = r.id === props.recordingId && r.state !== "idle";

  useEffect(() => {
    void call<Recording | null>("getRecording", { id: props.recordingId }).then(setRecording);
  }, [props.recordingId, r.state]);

  const segments = useMemo(() => {
    const stored = parseSegments(recording?.segments);
    return recordingLive && r.segments.length >= stored.length ? r.segments : stored;
  }, [recording, recordingLive, r.segments]);

  const playingHere = playback.id === props.recordingId;
  const current = playingHere ? segments.findIndex((s) => playback.time >= s.start && playback.time < s.end + 0.3) : -1;
  const duration = recordingLive ? r.time : playingHere && playback.duration ? playback.duration : (recording?.duration ?? 0);

  // Suit la phrase en cours de lecture, sans arracher le défilement si on lit ailleurs.
  useEffect(() => {
    if (current < 0 || query) return;
    list.current?.querySelector(".tr-seg.now")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [current, query]);
  useEffect(() => {
    if (recordingLive && !query) list.current?.scrollTo({ top: list.current.scrollHeight, behavior: "smooth" });
  }, [segments.length, recordingLive, query]);

  const q = query.trim().toLowerCase();
  const shown = q ? segments.map((s, i) => ({ s, i })).filter(({ s }) => s.text.toLowerCase().includes(q)) : segments.map((s, i) => ({ s, i }));
  const title = recording?.title || "Cours";
  const fullText = segments.map((s) => `[${clock(s.start)}] ${s.text}`).join("\n");

  const play = (at?: number) => void playRecording(props.recordingId, at, rate);

  return (
    <aside className="tr-panel" aria-label="Transcription du cours" onKeyDown={(e) => e.key === "Escape" && props.onClose()}>
      <header className="tr-head">
        <div className="tr-title">
          <span className={`tr-badge${recordingLive ? " live" : ""}`}>{recordingLive ? "En direct" : "Enregistrement"}</span>
          <span className="ellipsis">{title}</span>
        </div>
        <button className="tr-icon" onClick={props.onClose} aria-label="Fermer">
          <X size={15} />
        </button>
      </header>

      {recordingLive && (
        <div className={`tr-live${r.lost ? " lost" : ""}`}>
          <RecMeter />
          <span className="ax-gap" style={{ flex: 1 }} />
          <RecButtons onStop={props.onStop} />
        </div>
      )}
      {recordingLive && r.lost && (
        <p className="tr-lost" role="alert">
          Le micro ne répond plus : ce qui se dit maintenant n'est pas enregistré. Amphi le reprend dès qu'il revient.
        </p>
      )}

      {!recordingLive && (
        <div className="tr-player">
          <button
            className="tr-play"
            onClick={() => (playingHere && playback.playing ? void pausePlayback() : play(playingHere ? undefined : 0))}
            aria-label={playingHere && playback.playing ? "Pause" : "Lire"}
          >
            {playingHere && playback.playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
          </button>
          <input
            className="tr-scrub"
            type="range"
            min={0}
            max={Math.max(1, duration)}
            step={0.5}
            value={playingHere ? playback.time : 0}
            style={{ "--p": `${duration ? ((playingHere ? playback.time : 0) / duration) * 100 : 0}%` } as React.CSSProperties}
            onChange={(e) => (playingHere ? void seekPlayback(Number(e.target.value)) : play(Number(e.target.value)))}
            aria-label="Position"
          />
          <span className="tr-clock">
            {clock(playingHere ? playback.time : 0)} / {clock(duration)}
          </span>
          <button
            className="tr-rate"
            onClick={() => {
              const next = rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1;
              setRate(next);
              if (playingHere && playback.playing) void playRecording(props.recordingId, undefined, next);
            }}
            title="Vitesse"
          >
            {rate}×
          </button>
        </div>
      )}

      <label className="tr-search">
        <Search size={13} aria-hidden />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Chercher dans le cours…" />
      </label>

      <div className="tr-list" ref={list}>
        {segments.length === 0 && (
          <p className="tr-empty">{recordingLive ? "La transcription apparaît ici dès que le prof parle." : "Pas de transcription pour cet enregistrement."}</p>
        )}
        {q && shown.length === 0 && <p className="tr-empty">Rien ne correspond.</p>}
        {shown.map(({ s, i }) => (
          <button key={i} className={`tr-seg${i === current ? " now" : ""}`} onClick={() => !recordingLive && play(s.start)} disabled={recordingLive}>
            <span className="tr-time">{clock(s.start)}</span>
            <span className="tr-text">{highlight(s.text, q)}</span>
          </button>
        ))}
        {recordingLive && r.partial && (
          <div className="tr-seg partial">
            <span className="tr-time">{clock(r.time)}</span>
            <span className="tr-text">{r.partial}</span>
          </div>
        )}
      </div>

      <footer className="tr-actions">
        <button className="tr-primary" disabled={!segments.length || recordingLive} onClick={() => props.onComplete(fullText, title)}>
          <Sparkles size={14} /> Compléter mes notes
        </button>
        <button className="tr-icon" disabled={!segments.length} title="Insérer la transcription dans la page" aria-label="Insérer dans la page" onClick={() => props.onInsert(segments, title)}>
          <FilePlus2 size={15} />
        </button>
        <button className="tr-icon" disabled={!segments.length} title="Copier la transcription" aria-label="Copier" onClick={() => void navigator.clipboard?.writeText(fullText).catch(() => call("copyText", { text: fullText }))}>
          <Copy size={15} />
        </button>
        {!recordingLive && (
          <button
            className="tr-icon danger"
            title="Supprimer l'enregistrement"
            aria-label="Supprimer"
            onClick={async () => {
              const ok = await call<boolean>("confirm", { title: "Supprimer cet enregistrement ?", message: "L'audio et sa transcription iront à la corbeille. Tes notes ne bougent pas.", action: "Supprimer" });
              if (!ok) return;
              await call("deleteRecording", { id: props.recordingId });
              props.onDeleted();
            }}
          >
            <Trash2 size={15} />
          </button>
        )}
      </footer>
    </aside>
  );
}

function highlight(text: string, q: string) {
  if (!q) return text;
  const i = text.toLowerCase().indexOf(q);
  if (i < 0) return text;
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  );
}

// ---------------------------------------------------------------------------
// Dans la page : au survol d'un bloc écrit pendant le cours, un bouton pour réentendre ce moment.

export function BlockTimes({ container, recordings, onPlay }: { container: HTMLElement | null; recordings: RecordingMeta[]; onPlay(id: string, at: number): void }) {
  const [hover, setHover] = useState<{ blockId: string; top: number; left: number } | null>(null);
  const marks = useMemo(() => {
    const map = new Map<string, { id: string; at: number }>();
    for (const rec of recordings) for (const [blockId, at] of Object.entries(parseMarks(rec.marks))) map.set(blockId, { id: rec.id, at });
    return map;
  }, [recordings]);

  useEffect(() => {
    if (!container || !marks.size) return setHover(null);
    let frame = 0;
    const onMove = (e: MouseEvent) => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const target = (e.target as HTMLElement | null)?.closest?.(".bn-block-outer[data-id]") as HTMLElement | null;
        if ((e.target as HTMLElement)?.closest?.(".rec-time-chip")) return;
        const id = target?.getAttribute("data-id");
        if (!target || !id || !marks.has(id)) return setHover(null);
        const origin = container.getBoundingClientRect();
        const content = (target.querySelector(".bn-block-content") ?? target).getBoundingClientRect();
        // Au bout du bloc, à hauteur de sa première ligne (le fond de la puce passe au-dessus du texte).
        setHover({ blockId: id, top: content.top - origin.top + Math.min(content.height, 28) / 2 - 11, left: Math.min(content.right, origin.right - 8) - origin.left - 60 });
      });
    };
    const onLeave = () => setHover(null);
    container.addEventListener("mousemove", onMove);
    container.addEventListener("mouseleave", onLeave);
    return () => {
      cancelAnimationFrame(frame);
      container.removeEventListener("mousemove", onMove);
      container.removeEventListener("mouseleave", onLeave);
    };
  }, [container, marks]);

  const mark = hover && marks.get(hover.blockId);
  if (!hover || !mark) return null;
  return (
    <button
      key={hover.blockId}
      className="rec-time-chip"
      style={{ top: hover.top, left: hover.left }}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => onPlay(mark.id, mark.at)}
      title="Réécouter ce moment du cours"
    >
      <Play size={9} fill="currentColor" /> {clock(mark.at)}
    </button>
  );
}
