import { useEffect } from "react";
import { X } from "lucide-react";
import { call } from "./bridge";
import { EngineSwitch } from "./AIMenu";
import { setAutoTranscribe, useAutoTranscribe } from "./ai";
import { GoogleSettings } from "./ExportDialog";

export type UiSettings = {
  accent: string;
  font: "system" | "serif" | "rounded" | "mono";
  size: number;
  width: "normal" | "wide" | "full";
  prediction: "amphi" | "macos" | "off";
  openHome: boolean;
};

export const DEFAULT_SETTINGS: UiSettings = { accent: "blue", font: "system", size: 16, width: "normal", prediction: "amphi", openHome: false };

const ACCENTS: Record<string, { light: string; dark: string; label: string }> = {
  blue: { light: "#2f7cf6", dark: "#3d8bff", label: "Bleu" },
  violet: { light: "#7c5cff", dark: "#9d85ff", label: "Violet" },
  pink: { light: "#d6409f", dark: "#e85fb2", label: "Rose" },
  orange: { light: "#e5772f", dark: "#f0883e", label: "Orange" },
  green: { light: "#1f9d55", dark: "#2fb36a", label: "Vert" },
  graphite: { light: "#5b5b60", dark: "#9a9aa0", label: "Graphite" },
};

const FONTS: Record<UiSettings["font"], { css: string; label: string }> = {
  system: { css: "-apple-system, BlinkMacSystemFont, sans-serif", label: "Système" },
  serif: { css: '"New York", ui-serif, Georgia, serif', label: "Serif" },
  rounded: { css: "ui-rounded, -apple-system, sans-serif", label: "Arrondie" },
  mono: { css: "ui-monospace, Menlo, monospace", label: "Mono" },
};

const WIDTHS: Record<UiSettings["width"], { px: string; label: string }> = {
  normal: { px: "820px", label: "Normale" },
  wide: { px: "1040px", label: "Large" },
  full: { px: "100%", label: "Pleine" },
};

/** Applique les réglages d'apparence (variables CSS sur la racine). */
export function applySettings(s: UiSettings) {
  const root = document.documentElement;
  const dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const accent = ACCENTS[s.accent] ?? ACCENTS.blue;
  root.style.setProperty("--accent", dark ? accent.dark : accent.light);
  root.style.setProperty("--accent-soft", `color-mix(in srgb, ${dark ? accent.dark : accent.light} ${dark ? 20 : 12}%, transparent)`);
  root.style.setProperty("--editor-font", FONTS[s.font].css);
  root.style.setProperty("--editor-size", `${s.size}px`);
  root.style.setProperty("--page-width", WIDTHS[s.width].px);
}

export async function loadSettings(): Promise<UiSettings> {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse((await call<string | null>("getPref", { key: "ui.settings" })) ?? "{}") };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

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
                  style={{ background: a.light }}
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
