import "./screens-base.css";
import "./screens-settings.css";
import { useEffect, useState, type CSSProperties } from "react";
import { X } from "lucide-react";
import { call } from "./bridge";
import { playSound } from "./sounds";
import { EngineSwitch } from "./AIMenu";
import { ModelSettings } from "./ModelSettings";
import { setAutoTranscribe, useAutoTranscribe } from "./ai";
import { GoogleSettings } from "./ExportDialog";
import { ACCENTS, FONTS, WIDTHS, type UiSettings } from "./settingsCore";

export function Settings({ value, onChange, onClose }: { value: UiSettings; onChange(next: UiSettings): void; onClose(): void }) {
  const auto = useAutoTranscribe();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const set = <K extends keyof UiSettings>(key: K, v: UiSettings[K]) => {
    const next = { ...value, [key]: v };
    onChange(next);
    call("setPref", { key: "ui.settings", value: JSON.stringify(next) });
    if (key === "prediction") call("setInlinePredictions", { mode: v });
  };

  const fonts = Object.keys(FONTS) as UiSettings["font"][];
  const widths = Object.keys(WIDTHS) as UiSettings["width"][];
  const predictions = ["amphi", "macos", "off"] as const;
  const seg = (i: number, n: number) => ({ "--i": Math.max(0, i), "--n": n }) as CSSProperties;

  return (
    <div className="overlay sx-overlay sx" onMouseDown={onClose}>
      <div className="sx-dialog st" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label="Réglages">
        <div className="sx-dialog-head">
          <h2 className="sx-dialog-title">Réglages</h2>
          <button className="sx-icon" onClick={onClose} aria-label="Fermer">
            <X size={16} />
          </button>
        </div>

        <div className="sx-dialog-body st-body">
          <section className="sx-section">
            <h3 className="sx-label">Apparence</h3>
            <div className="sx-group">
              <div className="sx-row">
                <span className="sx-row-text">Couleur d'accent</span>
                <div className="sx-row-ctl st-swatches" role="radiogroup" aria-label="Couleur d'accent">
                  {Object.entries(ACCENTS).map(([id, a]) => (
                    <button
                      key={id}
                      role="radio"
                      aria-checked={value.accent === id}
                      className={`st-swatch${value.accent === id ? " on" : ""}`}
                      style={{ background: a.ink ? `linear-gradient(135deg, ${a.light} 50%, ${a.dark} 50%)` : a.light }}
                      onClick={() => set("accent", id)}
                      title={a.label}
                      aria-label={a.label}
                    />
                  ))}
                </div>
              </div>
              <div className="sx-row">
                <span className="sx-row-text">Police des notes</span>
                <div className="sx-row-ctl">
                  <div className="sx-seg" style={seg(fonts.indexOf(value.font), fonts.length)}>
                    {fonts.map((f) => (
                      <button key={f} className={value.font === f ? "on" : ""} style={{ fontFamily: FONTS[f].css }} onClick={() => set("font", f)}>
                        {FONTS[f].label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div className="sx-row">
                <span className="sx-row-text">Taille du texte</span>
                <div className="sx-row-ctl st-range">
                  <input
                    type="range"
                    min={14}
                    max={20}
                    step={1}
                    value={value.size}
                    style={{ "--fill": `${((value.size - 14) / 6) * 100}%` } as CSSProperties}
                    onChange={(e) => set("size", Number(e.target.value))}
                    aria-label="Taille du texte"
                  />
                  <span className="st-range-value">{value.size} px</span>
                </div>
              </div>
              <div className="sx-row">
                <span className="sx-row-text">Largeur des pages</span>
                <div className="sx-row-ctl">
                  <div className="sx-seg" style={seg(widths.indexOf(value.width), widths.length)}>
                    {widths.map((w) => (
                      <button key={w} className={value.width === w ? "on" : ""} onClick={() => set("width", w)}>
                        {WIDTHS[w].label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <label className="sx-row">
                <span className="sx-row-text">Ouvrir l'accueil au lancement</span>
                <input className="sx-switch" type="checkbox" checked={value.openHome} onChange={(e) => set("openHome", e.target.checked)} />
              </label>
              <SoundSetting />
            </div>
          </section>

          <section className="sx-section">
            <h3 className="sx-label">Écriture</h3>
            <div className="sx-group">
              <div className="sx-row">
                <span className="sx-row-text">
                  Prédiction du mot suivant
                  <small key={value.prediction} className="st-swap">
                    {value.prediction === "amphi"
                      ? "Apprend le vocabulaire de chaque cours à partir de tes notes. Tab pour accepter."
                      : value.prediction === "macos"
                        ? "Prédiction de macOS (redémarre Amphi pour l'appliquer)."
                        : "Aucune suggestion."}
                  </small>
                </span>
                <div className="sx-row-ctl">
                  <div className="sx-seg" style={seg(predictions.indexOf(value.prediction), predictions.length)}>
                    {predictions.map((p) => (
                      <button key={p} className={value.prediction === p ? "on" : ""} onClick={() => set("prediction", p)}>
                        {p === "amphi" ? "Amphi" : p === "macos" ? "macOS" : "Non"}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div className="sx-row">
                <span className="sx-row-text">
                  Correcteur
                  <small>
                    Orthographe, grammaire et correction automatique de macOS, comme dans Pages. Réglages : Édition › Orthographe et grammaire. Pour tout
                    relire d'un coup : <kbd className="st-kbd">⌥⌘K</kbd>
                  </small>
                </span>
              </div>
              <label className="sx-row">
                <span className="sx-row-text">
                  Transcrire automatiquement les images collées
                  <small>Photos et captures de diapos deviennent du texte (l'IA propose, tu acceptes).</small>
                </span>
                <input className="sx-switch" type="checkbox" checked={auto} onChange={(e) => setAutoTranscribe(e.target.checked)} />
              </label>
            </div>
          </section>

          <section className="sx-section">
            <h3 className="sx-label">Google Docs</h3>
            <div className="sx-group">
              <GoogleSettings />
            </div>
          </section>

          <section className="sx-section">
            <h3 className="sx-label">Intelligence artificielle</h3>
            <div className="sx-group">
              <div className="sx-row">
                <span className="sx-row-text">
                  Agent par défaut
                  <small>Claude Code ou Codex, installés sur ton Mac. ⇥ dans le menu IA pour changer à la volée.</small>
                </span>
                <div className="sx-row-ctl">
                  <EngineSwitch />
                </div>
              </div>
              <ModelSettings />
              <div className="sx-row">
                <span className="sx-row-text">
                  Raccourcis globaux
                  <small>Recherche rapide depuis n'importe quelle app.</small>
                </span>
                <kbd className="st-kbd">⌃⌥Espace</kbd>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

/** Petits sons de l'interface (ouverture, agent terminé, appliqué). Ils suivent aussi le réglage de macOS. */
function SoundSetting() {
  const [on, setOn] = useState(true);
  useEffect(() => {
    void call<string | null>("getPref", { key: "sounds" }).then((v) => setOn(v !== "off"));
  }, []);
  return (
    <label className="sx-row">
      <span className="sx-row-text">
        Sons de l'interface
        <small>Une note à l'ouverture, quand un agent a fini, un petit « tic » quand tu appliques un résultat.</small>
      </span>
      <input
        className="sx-switch"
        type="checkbox"
        checked={on}
        onChange={(e) => {
          setOn(e.target.checked);
          void call("setPref", { key: "sounds", value: e.target.checked ? "on" : "off" }).then(() => e.target.checked && playSound("done"));
        }}
      />
    </label>
  );
}
