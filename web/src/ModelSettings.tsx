import { useEffect, useState } from "react";
import { call } from "./bridge";

// Modèle et effort de chaque agent. Vide = ce que l'outil utilise par défaut (pour Codex : ~/.codex/config.toml).

type Engine = "claude" | "codex";
type Choice = { model?: string; effort?: string };
type Catalog = Record<Engine, { models: { id: string; name: string; efforts: string[] }[]; default: { model?: string; effort?: string } }>;

const PREF = "agents.models";
const LABEL: Record<Engine, string> = { claude: "Claude Code", codex: "Codex" };
const EFFORT: Record<string, string> = { low: "Faible", medium: "Moyen", high: "Élevé", xhigh: "Très élevé", max: "Maximum", ultra: "Ultra" };
const effortName = (e: string) => EFFORT[e] ?? e;

export function ModelSettings() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [choice, setChoice] = useState<Partial<Record<Engine, Choice>>>({});

  useEffect(() => {
    void call<Catalog | null>("agentModels").then(setCatalog).catch(() => setCatalog(null));
    void call<string | null>("getPref", { key: PREF }).then((raw) => {
      try {
        setChoice(raw ? JSON.parse(raw) : {});
      } catch {
        setChoice({});
      }
    });
  }, []);

  const update = (engine: Engine, patch: Choice) => {
    const next = { ...choice, [engine]: { ...choice[engine], ...patch } };
    // L'effort choisi doit exister pour le nouveau modèle, sinon on revient à celui par défaut.
    const models = catalog?.[engine]?.models ?? [];
    const model = models.find((m) => m.id === next[engine]!.model);
    if (patch.model !== undefined && model && next[engine]!.effort && !model.efforts.includes(next[engine]!.effort!)) next[engine]!.effort = "";
    setChoice(next);
    void call("setPref", { key: PREF, value: JSON.stringify(next) });
  };

  if (!catalog) return null;
  return (
    <>
      {(["claude", "codex"] as Engine[]).map((engine) => {
        const { models, default: fallback } = catalog[engine];
        const current = choice[engine] ?? {};
        const model = models.find((m) => m.id === current.model);
        const defaultModel = fallback.model ? (models.find((m) => m.id === fallback.model)?.name ?? fallback.model) : "celui de l'outil";
        const efforts = model?.efforts ?? models.find((m) => m.id === fallback.model)?.efforts ?? ["low", "medium", "high", "xhigh", "max"];
        return (
          <div className="sx-row" key={engine}>
            <span className="sx-row-text">
              Modèle de {LABEL[engine]}
              <small>
                {current.model ? `${model?.name ?? current.model}` : `Par défaut : ${defaultModel}`}
                {" · "}
                {current.effort ? `effort ${effortName(current.effort).toLowerCase()}` : fallback.effort ? `effort ${effortName(fallback.effort).toLowerCase()} par défaut` : "effort par défaut"}
                . Plus d'effort : réponses plus fouillées, mais plus lentes.
              </small>
            </span>
            <div className="sx-row-ctl sx-models">
              <select className="sx-field" aria-label={`Modèle de ${LABEL[engine]}`} value={current.model ?? ""} onChange={(e) => update(engine, { model: e.target.value })}>
                <option value="">Par défaut</option>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
              <select className="sx-field" aria-label={`Effort de ${LABEL[engine]}`} value={current.effort ?? ""} onChange={(e) => update(engine, { effort: e.target.value })}>
                <option value="">Effort par défaut</option>
                {efforts.map((e) => (
                  <option key={e} value={e}>
                    {effortName(e)}
                  </option>
                ))}
              </select>
            </div>
          </div>
        );
      })}
    </>
  );
}
