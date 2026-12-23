import { useEffect, useMemo, useRef, useState } from "react";
import { BLOCK_ACTIONS, CHART_ACTION, ENGINE_LABEL, FORMAT_ACTION, SLIDE_ACTION, TRANSCRIBE_ACTION, setEngine, useAgentStatus, useEngine, type AIAction, type Engine } from "./ai";
import { composing } from "./bridge";

export type AIMenuTarget = {
  blockIds: string[];
  rect: { top: number; left: number; bottom: number };
  /** Bloc vide : on demande à l'IA d'écrire. */
  write: boolean;
  /** Bloc image : on propose « diapo → notes ». */
  image: boolean;
  /** Ouvre directement le champ « prompt personnalisé ». */
  customOnly?: boolean;
};

const normalize = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

export function EngineSwitch({ compact }: { compact?: boolean }) {
  const engine = useEngine();
  const status = useAgentStatus();
  return (
    <div className={`engine-switch${compact ? " compact" : ""}`} role="radiogroup" aria-label="Agent">
      {(["claude", "codex"] as Engine[]).map((e) => {
        const state = status?.[e];
        const dot = !status ? "unknown" : !state?.installed ? "missing" : state.loggedIn ? "ok" : "off";
        return (
          <button
            key={e}
            role="radio"
            aria-checked={engine === e}
            className={`engine-${e}${engine === e ? " on" : ""}`}
            onMouseDown={(ev) => ev.preventDefault()}
            onClick={() => setEngine(e)}
            title={dot === "ok" ? "Connecté" : dot === "off" ? "Pas connecté" : dot === "missing" ? "Pas installé" : ""}
          >
            <span className={`engine-dot ${dot}`} />
            {ENGINE_LABEL[e]}
          </button>
        );
      })}
    </div>
  );
}

export function AIMenu({
  target,
  onRun,
  onClose,
}: {
  target: AIMenuTarget;
  onRun(action: AIAction, custom: string): void;
  onClose(): void;
}) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const engine = useEngine();
  const ref = useRef<HTMLDivElement>(null);

  const items = useMemo(() => {
    const q = normalize(query.trim());
    const custom: AIAction = {
      id: target.write ? "write" : "custom",
      label: q ? `${target.write ? "Écrire" : "Demander"} : « ${query.trim()} »` : target.write ? "Écris ta demande ci-dessus…" : "Prompt personnalisé : écris ta demande ci-dessus…",
      icon: "✎",
      instruction: "",
    };
    if (target.write || target.customOnly) return [custom];
    const base = target.image
      ? [TRANSCRIBE_ACTION, SLIDE_ACTION, ...BLOCK_ACTIONS.filter((a) => a.id === "summarize")]
      : [FORMAT_ACTION, ...BLOCK_ACTIONS, CHART_ACTION];
    const matches = base.filter((a) => normalize(a.label).includes(q));
    return q ? [...matches, custom] : [...matches, custom];
  }, [query, target]);

  useEffect(() => setIndex(0), [query]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [onClose]);

  const run = (action: AIAction | undefined) => {
    if (!action) return;
    const text = query.trim();
    if ((action.id === "custom" || action.id === "write") && !text) return;
    onRun(action, text);
  };

  // Le menu s'ouvre sous le bloc, ou au-dessus s'il n'y a pas la place.
  const below = target.rect.bottom + 330 < window.innerHeight;
  const style: React.CSSProperties = {
    left: Math.max(12, Math.min(target.rect.left, window.innerWidth - 392)),
    ...(below ? { top: target.rect.bottom + 6 } : { bottom: window.innerHeight - target.rect.top + 6 }),
  };

  return (
    <div className="ai-menu" style={style} ref={ref} role="dialog" aria-label="Demander à l'IA">
      <div className="ai-menu-head">
        <span className="ai-spark">✦</span>
        <input
          autoFocus
          value={query}
          placeholder={
            target.write
              ? "Demande à l'IA d'écrire…"
              : target.customOnly
                ? "Ta consigne pour ce bloc…"
                : target.blockIds.length > 1
                  ? `Que faire avec ces ${target.blockIds.length} blocs ?`
                  : "Que faire avec ce bloc ?"
          }
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (composing(e)) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setIndex((i) => Math.min(i + 1, items.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setIndex((i) => Math.max(i - 1, 0));
            } else if (e.key === "Enter") {
              e.preventDefault();
              run(items[index]);
            } else if (e.key === "Escape") {
              e.preventDefault();
              onClose();
            } else if (e.key === "Tab") {
              e.preventDefault();
              setEngine(engine === "claude" ? "codex" : "claude");
            }
          }}
        />
      </div>
      <div className="ai-menu-list">
        {items.map((action, i) => (
          <button
            key={action.id + action.label}
            className={`ai-menu-item${i === index ? " selected" : ""}${(action.id === "custom" || action.id === "write") && !query.trim() ? " muted" : ""}`}
            onMouseMove={() => setIndex(i)}
            onClick={() => run(action)}
          >
            <span className="ai-menu-icon">{action.icon}</span>
            {action.label}
          </button>
        ))}
      </div>
      <div className="ai-menu-foot">
        <EngineSwitch compact />
        <span className="ai-menu-hint">
          <kbd>⇥</kbd> changer d'agent · <kbd>↵</kbd> lancer
        </span>
      </div>
    </div>
  );
}
