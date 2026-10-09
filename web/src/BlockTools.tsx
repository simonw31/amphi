import { useEffect, useState } from "react";
import { Copy, Play, Sparkles, Trash2, X } from "lucide-react";
import { call } from "./bridge";
import { RUNNABLE } from "./schema";
import { useRelayout } from "./relayout";

export type RunResult = { stdout: string; stderr: string; status: number; seconds: number; images: string[] };

/** Bouton « Exécuter » sur les blocs de code Python et R, et la sortie du programme. */
export function CodeRunner({
  container,
  editor,
  onInsertOutput,
}: {
  container: HTMLElement | null;
  editor: any;
  onInsertOutput(blockId: string, result: RunResult): void;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const [box, setBox] = useState<{ top: number; right: number } | null>(null);
  const [runs, setRuns] = useState<Record<string, { running: boolean; result?: RunResult; bottom: number; left: number; width: number }>>({});

  const languageOf = (id: string) => normalizeLanguage((editor.getBlock(id) as any)?.props?.language ?? "");

  useEffect(() => {
    if (!container) return;
    const onMove = (e: MouseEvent) => {
      const outer = (e.target as Element).closest?.(".bn-block-outer");
      const code = outer?.querySelector(":scope > .bn-block > .bn-block-content[data-content-type='codeBlock']");
      if (outer && code) setHover(outer.getAttribute("data-id"));
      else if (!(e.target as Element).closest?.(".code-run-button")) setHover(null);
    };
    container.addEventListener("mousemove", onMove);
    return () => container.removeEventListener("mousemove", onMove);
  }, [container]);

  // Suit la position des blocs de code survolés ou exécutés, seulement quand la mise en page change.
  useRelayout(container, Boolean(hover) || Object.keys(runs).length > 0, () => {
    if (!container) return;
    const origin = container.getBoundingClientRect();
    if (hover) {
      const el = container.querySelector(`.bn-block-outer[data-id="${CSS.escape(hover)}"] [data-content-type='codeBlock']`);
      const r = el?.getBoundingClientRect();
      const next = r ? { top: r.top - origin.top + 6, right: origin.right - r.right + 8 } : null;
      setBox((prev) => (prev && next && prev.top === next.top && prev.right === next.right ? prev : next));
    }
    setRuns((all) => {
      let changed = false;
      const next = { ...all };
      for (const id of Object.keys(all)) {
        const el = container.querySelector(`.bn-block-outer[data-id="${CSS.escape(id)}"] [data-content-type='codeBlock']`);
        const r = el?.getBoundingClientRect();
        if (!r) continue;
        const bottom = r.bottom - origin.top + 6;
        if (bottom !== all[id].bottom || r.left - origin.left !== all[id].left) {
          next[id] = { ...all[id], bottom, left: r.left - origin.left, width: r.width };
          changed = true;
        }
      }
      return changed ? next : all;
    });
  }, { key: `${hover}|${Object.keys(runs).join()}` });

  const run = async (id: string) => {
    const block = editor.getBlock(id) as any;
    if (!block) return;
    const code = (block.content ?? []).map((c: any) => c.text ?? "").join("");
    setRuns((all) => ({ ...all, [id]: { running: true, bottom: all[id]?.bottom ?? 0, left: all[id]?.left ?? 0, width: all[id]?.width ?? 400 } }));
    const result = await call<RunResult>("runCode", { language: languageOf(id), code });
    setRuns((all) => ({ ...all, [id]: { ...all[id], running: false, result } }));
  };

  // ⌘↵ dans un bloc de code exécutable : on le lance.
  useEffect(() => {
    const onRun = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      if (RUNNABLE.has(languageOf(id))) void run(id);
    };
    window.addEventListener("amphi-run-code", onRun);
    return () => window.removeEventListener("amphi-run-code", onRun);
  });

  const showButton = hover && box && RUNNABLE.has(languageOf(hover)) && !runs[hover]?.running;

  return (
    <>
      {showButton && (
        <button className="code-run-button" style={{ top: box!.top, right: box!.right }} onClick={() => run(hover!)} title="Exécuter (⌘↵)">
          <Play size={13} fill="currentColor" /> Exécuter
        </button>
      )}
      {Object.entries(runs).map(([id, state]) => (
        <div key={id} className="code-output" style={{ top: state.bottom, left: state.left, width: state.width }}>
          <div className="code-output-head">
            {state.running ? (
              <>
                <span className="mini-ring" /> Exécution…
              </>
            ) : (
              <>
                <span className={state.result?.status === 0 ? "ok" : "ko"}>{state.result?.status === 0 ? "Terminé" : "Erreur"}</span>
                <span className="muted">{state.result?.seconds.toFixed(1)} s</span>
              </>
            )}
            <span className="spacer" />
            {state.result && (
              <>
                <button onClick={() => onInsertOutput(id, state.result!)} title="Insérer la sortie sous le code">
                  <Copy size={13} /> Insérer
                </button>
                <button onClick={() => run(id)} title="Relancer">
                  <Play size={13} />
                </button>
              </>
            )}
            <button onClick={() => setRuns(({ [id]: _, ...rest }) => rest)} title="Fermer">
              <X size={13} />
            </button>
          </div>
          {state.result?.stdout && <pre className="code-stdout">{state.result.stdout}</pre>}
          {state.result?.stderr && <pre className="code-stderr">{state.result.stderr}</pre>}
          {state.result?.images.map((src, i) => <img key={i} src={src} alt={`Figure ${i + 1}`} className="code-plot" />)}
          {state.result && !state.result.stdout && !state.result.stderr && !state.result.images.length && (
            <div className="muted">Aucune sortie.</div>
          )}
        </div>
      ))}
    </>
  );
}

export function normalizeLanguage(language: string) {
  const l = language.toLowerCase();
  return l === "py" ? "python" : l;
}

export type BlockMenuAction = { label: string; icon?: React.ReactNode; run(): void; danger?: boolean };

/** Actions du clic droit pour les blocs spéciaux (graphique, schéma, formule, image, code). */
export function blockMenuItems(type: string, handlers: { ask(): void; remove(): void; extra: BlockMenuAction[] }) {
  return [
    { label: "Demander à l'IA…", icon: <Sparkles size={15} />, hint: "⌘J", run: handlers.ask },
    ...handlers.extra.map((a) => ({ ...a, hint: undefined })),
    "separator" as const,
    { label: type === "image" ? "Supprimer l'image" : "Supprimer le bloc", icon: <Trash2 size={15} />, danger: true, run: handlers.remove },
  ];
}
