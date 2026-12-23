import { useCallback, useEffect, useState, type RefObject } from "react";
import { call, type Page } from "./bridge";
import { markStep } from "./onboardingStore";
import type { EditorHandle } from "./PageEditor";
import { clock, lectureTitle, startRecording, stopRecording, type RecorderState, type RecordingMeta } from "./recordingStore";

// Enregistrement du cours : enregistrements de la page ouverte, démarrage et arrêt, compléments des notes.

type Toast = { label: string; run(): void };

export function useLecture(deps: {
  currentId: string | undefined;
  recorderState: RecorderState["state"];
  currentRef: RefObject<Page | null>;
  editorRef: RefObject<EditorHandle | null>;
  open(id: string): Promise<void>;
  flash(message: string, action?: Toast): void;
}) {
  const { currentId, recorderState, currentRef, editorRef, open, flash } = deps;
  const [recordings, setRecordings] = useState<RecordingMeta[]>([]);
  // Le micro s'arrête avant que la durée et la transcription soient écrites : on relit une fois la fin confirmée.
  const [ended, setEnded] = useState(0);

  // Relu à chaque changement d'état du micro : un enregistrement terminé apparaît tout de suite.
  useEffect(() => {
    if (!currentId) return setRecordings([]);
    let alive = true;
    void call<RecordingMeta[]>("listRecordings", { pageId: currentId })
      .then((list) => alive && setRecordings(list ?? []))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [currentId, recorderState, ended]);

  const completeFromLecture = useCallback(
    async (id: string) => {
      const rec = await call<{ segments: string; title: string; pageId: string | null } | null>("getRecording", { id });
      if (!rec) return;
      // Autre page, ou autre écran (Accueil, Agents…) avec cette page en arrière-plan : on revient dessus.
      if (rec.pageId && (currentRef.current?.id !== rec.pageId || !editorRef.current)) await open(rec.pageId);
      const segments: { start: number; text: string }[] = JSON.parse(rec.segments || "[]");
      if (!segments.length) return flash("La transcription est vide : rien à ajouter.");
      window.setTimeout(() => {
        const ok = editorRef.current?.completeFromLecture(segments.map((x) => `[${clock(x.start)}] ${x.text}`).join("\n"), rec.title);
        flash(ok ? "L'IA compare le cours à tes notes : les compléments arrivent en bas de la page." : "Ouvre la page du cours pour la compléter.");
      }, 200);
    },
    [flash, open, currentRef, editorRef],
  );

  const toggleRecording = useCallback(async () => {
    if (recorderState === "idle") {
      const page = currentRef.current;
      try {
        await startRecording(page?.id ?? null, lectureTitle());
        markStep("record");
        flash("Enregistrement lancé : écris tes notes, elles seront reliées au cours.");
      } catch (error) {
        flash(error instanceof Error ? error.message : String(error));
      }
      return;
    }
    if (recorderState === "preparing") return;
    const info = await stopRecording();
    if (!info) return;
    setEnded((n) => n + 1);
    flash(`Cours enregistré · ${clock(info.duration)} · ${info.segments} phrases`, { label: "Compléter mes notes", run: () => void completeFromLecture(info.id) });
  }, [recorderState, flash, completeFromLecture, currentRef]);

  return { recordings, setRecordings, completeFromLecture, toggleRecording };
}
