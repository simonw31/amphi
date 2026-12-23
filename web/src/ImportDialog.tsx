import { useEffect, useState } from "react";
import { FileUp, X } from "lucide-react";
import { call, onNative } from "./bridge";
import type { ImportResult } from "./importer";

export type ImportOptions = { images: "auto" | "always" | "never"; ocr: boolean; format: boolean };

/** Import de PDF et documents en pages : options, choix des fichiers, progression. */
export function ImportDialog({ onDone, onClose }: { onDone(results: ImportResult[], options: ImportOptions): void; onClose(): void }) {
  const [options, setOptions] = useState<ImportOptions>({ images: "auto", ocr: true, format: false });
  const [progress, setProgress] = useState<{ file: string; done: number; total: number; fileIndex: number; files: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(
    () =>
      onNative((event: any) => {
        if (event.type === "importProgress") setProgress(event);
      }),
    [],
  );

  const start = async () => {
    setBusy(true);
    setError("");
    try {
      const results = await call<ImportResult[]>("importDocuments", { images: options.images, ocr: options.ocr });
      if (results?.length) return onDone(results, options);
    } catch (e) {
      setError(`L'import n'a pas abouti : ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
    setProgress(null);
  };

  return (
    <div className="overlay" onMouseDown={() => !busy && onClose()}>
      <div className="settings import-dialog" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label="Importer comme page">
        <div className="settings-head">
          <h2>Importer comme page</h2>
          <button className="icon-button" onClick={onClose} disabled={busy} aria-label="Fermer">
            <X size={16} />
          </button>
        </div>
        <p className="muted import-intro">
          PDF de diapos ou de polycopiés, export PDF ou Word de OneNote et de Pages, documents Word, RTF, ODT, HTML, Markdown. Chaque fichier
          devient une page avec ses titres, listes, tableaux et images. Le PDF d'origine est rangé avec la page.
        </p>
        <section>
          <div className="setting-row">
            <span>
              Images des pages du PDF
              <small>Auto : une image par page pour les diapos (paysage), le texte seul pour les polycopiés.</small>
            </span>
            <div className="segmented">
              {(["auto", "always", "never"] as const).map((v) => (
                <button key={v} className={options.images === v ? "on" : ""} onClick={() => setOptions({ ...options, images: v })}>
                  {v === "auto" ? "Auto" : v === "always" ? "Toujours" : "Jamais"}
                </button>
              ))}
            </div>
          </div>
          <label className="setting-row">
            <span>
              Lire le texte des pages scannées
              <small>OCR sur le Mac, pour les PDF sans texte (photos, scans).</small>
            </span>
            <input type="checkbox" checked={options.ocr} onChange={(e) => setOptions({ ...options, ocr: e.target.checked })} />
          </label>
          <label className="setting-row">
            <span>
              Mettre en forme avec l'IA ensuite
              <small>Titres, tableaux, encadrés… Le résultat est proposé, tu acceptes.</small>
            </span>
            <input type="checkbox" checked={options.format} onChange={(e) => setOptions({ ...options, format: e.target.checked })} />
          </label>
        </section>
        {progress && busy && (
          <div className="import-progress">
            <div className="import-progress-label">
              {progress.files > 1 ? `Fichier ${progress.fileIndex}/${progress.files} · ` : ""}
              {progress.file} — page {progress.done}/{progress.total}
            </div>
            <div className="quiz-bar">
              <div style={{ width: `${(progress.done / progress.total) * 100}%` }} />
            </div>
          </div>
        )}
        {error && (
          <p className="muted import-intro" role="alert">
            {error}
          </p>
        )}
        <div className="rename-actions">
          <button onClick={onClose} disabled={busy}>
            Annuler
          </button>
          <button className="primary" onClick={() => void start()} disabled={busy}>
            {busy ? <span className="mini-ring" /> : <FileUp size={15} />} {busy ? "Conversion…" : "Choisir les fichiers…"}
          </button>
        </div>
      </div>
    </div>
  );
}
