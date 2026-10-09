import { useEffect } from "react";
import { X } from "lucide-react";
import { call } from "./bridge";
import { EngineSwitch } from "./AIMenu";
import { setAutoTranscribe, useAutoTranscribe } from "./ai";
import { GoogleSettings } from "./ExportDialog";
import { ACCENTS, FONTS, WIDTHS, type UiSettings } from "./settingsCore";

export function Settings({ value, onChange, onClose }: { value: UiSettings; onChange(next: UiSettings): void; onClose(): void }) {
  const auto = useAutoTranscribe();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const set = <K extends keyof UiSettings>(key: K, v: UiSettings[K]) => {
    const next = { ...value, [key]: v };
    onChange(next);
    call("setPref", { key: "ui.settings", value: JSON.stringify(next) });
    if (key === "prediction") call("setInlinePredictions", { mode: v });
  };

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="settings" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label="Réglages">
        <div className="settings-head">
          <h2>Réglages</h2>
          <button className="icon-button" onClick={onClose} aria-label="Fermer">
            <X size={16} />
          </button>
        </div>

        <section>
          <h3>Apparence</h3>
          <div className="setting-row">
            <span>Couleur d'accent</span>
            <div className="swatches">
              {Object.entries(ACCENTS).map(([id, a]) => (
                <button
                  key={id}
                  className={`swatch${value.accent === id ? " on" : ""}`}
                  style={{ background: a.ink ? `linear-gradient(135deg, ${a.light} 50%, ${a.dark} 50%)` : a.light }}
                  onClick={() => set("accent", id)}
                  title={a.label}
                  aria-label={a.label}
                />
              ))}
            </div>
          </div>
          <div className="setting-row">
            <span>Police des notes</span>
            <div className="segmented">
              {(Object.keys(FONTS) as UiSettings["font"][]).map((f) => (
                <button key={f} className={value.font === f ? "on" : ""} style={{ fontFamily: FONTS[f].css }} onClick={() => set("font", f)}>
                  {FONTS[f].label}
                </button>
              ))}
            </div>
          </div>
          <div className="setting-row">
            <span>Taille du texte</span>
            <div className="range">
              <input type="range" min={14} max={20} step={1} value={value.size} onChange={(e) => set("size", Number(e.target.value))} />
              <span className="muted">{value.size} px</span>
            </div>
          </div>
          <div className="setting-row">
            <span>Largeur des pages</span>
            <div className="segmented">
              {(Object.keys(WIDTHS) as UiSettings["width"][]).map((w) => (
                <button key={w} className={value.width === w ? "on" : ""} onClick={() => set("width", w)}>
                  {WIDTHS[w].label}
                </button>
              ))}
            </div>
          </div>
          <label className="setting-row">
            <span>Ouvrir l'accueil au lancement</span>
            <input type="checkbox" checked={value.openHome} onChange={(e) => set("openHome", e.target.checked)} />
          </label>
        </section>

        <section>
          <h3>Écriture</h3>
          <div className="setting-row">
            <span>
              Prédiction du mot suivant
              <small>
                {value.prediction === "amphi"
                  ? "Apprend le vocabulaire de chaque cours à partir de tes notes. Tab pour accepter."
                  : value.prediction === "macos"
                    ? "Prédiction de macOS (redémarre Amphi pour l'appliquer)."
                    : "Aucune suggestion."}
              </small>
            </span>
            <div className="segmented">
              {(["amphi", "macos", "off"] as const).map((p) => (
                <button key={p} className={value.prediction === p ? "on" : ""} onClick={() => set("prediction", p)}>
                  {p === "amphi" ? "Amphi" : p === "macos" ? "macOS" : "Non"}
                </button>
              ))}
            </div>
          </div>
          <div className="setting-row">
            <span>
              Correcteur
              <small>Orthographe, grammaire et correction automatique de macOS, comme dans Pages. Réglages : Édition › Orthographe et grammaire. Pour tout relire d'un coup : ⌥⌘K.</small>
            </span>
          </div>
          <label className="setting-row">
            <span>
              Transcrire automatiquement les images collées
              <small>Photos et captures de diapos deviennent du texte (l'IA propose, tu acceptes).</small>
            </span>
            <input type="checkbox" checked={auto} onChange={(e) => setAutoTranscribe(e.target.checked)} />
          </label>
        </section>

        <section>
          <h3>Google Docs</h3>
          <GoogleSettings />
        </section>

        <section>
          <h3>Intelligence artificielle</h3>
          <div className="setting-row">
            <span>
              Agent par défaut
              <small>Claude Code ou Codex, installés sur ton Mac. ⇥ dans le menu IA pour changer à la volée.</small>
            </span>
            <EngineSwitch />
          </div>
          <div className="setting-row">
            <span>Raccourcis globaux</span>
            <small className="muted">⌃⌥Espace : recherche rapide depuis n'importe quelle app</small>
          </div>
        </section>
      </div>
    </div>
  );
}
