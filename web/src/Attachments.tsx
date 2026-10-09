import { Mic, Paperclip } from "lucide-react";
import type { FileMeta } from "./bridge";
import { FileGlyph } from "./icons";
import { clock, type RecordingMeta } from "./recordingStore";

/** Sous le titre de la page : enregistrements du cours et fichiers rangés dans la page (null s'il n'y a rien). */
export function attachmentsHeader(props: {
  recordings: RecordingMeta[];
  files: FileMeta[];
  folder: boolean;
  onRecording(id: string): void;
  onFile(file: FileMeta): void;
  onShowAll(): void;
}) {
  const { recordings, folder } = props;
  // Le fichier audio d'un enregistrement a déjà sa puce : on ne le montre pas deux fois.
  const recordingFiles = new Set(recordings.map((r) => r.fileId));
  const otherFiles = props.files.filter((f) => !recordingFiles.has(f.id));
  if ((otherFiles.length === 0 && recordings.length === 0) || folder) return null;
  return (
    <div className="attachments">
      {recordings.map((r) => (
        <button key={r.id} className="rec-chip" onClick={() => props.onRecording(r.id)} title="Transcription et réécoute">
          <Mic size={13} /> <span className="ellipsis">{r.title}</span> <small>{clock(r.duration)}</small>
        </button>
      ))}
      {otherFiles.length > 0 && <Paperclip size={14} />}
      {otherFiles.slice(0, 6).map((f) => (
        <button key={f.id} className="attachment" onClick={() => props.onFile(f)} title={f.name}>
          <FileGlyph ext={f.ext} size={14} />
          <span className="ellipsis">{f.name}</span>
        </button>
      ))}
      {otherFiles.length > 6 && <span className="muted">+{otherFiles.length - 6}</span>}
      <button className="attachment more" onClick={props.onShowAll}>
        Tout voir
      </button>
    </div>
  );
}
