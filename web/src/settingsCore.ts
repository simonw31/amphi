import { call } from "./bridge";

export type UiSettings = {
  /** Version du format : la v2 passe l'accent par défaut au noir et blanc, la v3 ouvre l'accueil au lancement. */
  v?: number;
  accent: string;
  font: "system" | "serif" | "rounded" | "mono";
  size: number;
  width: "normal" | "wide" | "full";
  prediction: "amphi" | "macos" | "off";
  openHome: boolean;
};

export const DEFAULT_SETTINGS: UiSettings = { v: 3, accent: "mono", font: "system", size: 16, width: "normal", prediction: "amphi", openHome: true };

export const ACCENTS: Record<string, { light: string; dark: string; label: string; ink?: { light: string; dark: string } }> = {
  mono: { light: "#111112", dark: "#f2f2f3", label: "Noir et blanc", ink: { light: "#ffffff", dark: "#0b0b0c" } },
  blue: { light: "#2f7cf6", dark: "#3d8bff", label: "Bleu" },
  violet: { light: "#7c5cff", dark: "#9d85ff", label: "Violet" },
  pink: { light: "#d6409f", dark: "#e85fb2", label: "Rose" },
  orange: { light: "#e5772f", dark: "#f0883e", label: "Orange" },
  green: { light: "#1f9d55", dark: "#2fb36a", label: "Vert" },
  graphite: { light: "#5b5b60", dark: "#9a9aa0", label: "Graphite" },
};

export const FONTS: Record<UiSettings["font"], { css: string; label: string }> = {
  system: { css: "-apple-system, BlinkMacSystemFont, sans-serif", label: "Système" },
  serif: { css: '"New York", ui-serif, Georgia, serif', label: "Serif" },
  rounded: { css: "ui-rounded, -apple-system, sans-serif", label: "Arrondie" },
  mono: { css: "ui-monospace, Menlo, monospace", label: "Mono" },
};

export const WIDTHS: Record<UiSettings["width"], { px: string; label: string }> = {
  normal: { px: "820px", label: "Normale" },
  wide: { px: "1040px", label: "Large" },
  full: { px: "100%", label: "Pleine" },
};

/** Applique les réglages d'apparence (variables CSS sur la racine). */
export function applySettings(s: UiSettings) {
  const root = document.documentElement;
  const dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const accent = ACCENTS[s.accent] ?? ACCENTS.mono;
  root.style.setProperty("--accent", dark ? accent.dark : accent.light);
  root.style.setProperty("--accent-text", accent.ink ? (dark ? accent.ink.dark : accent.ink.light) : "#ffffff");
  root.style.setProperty("--accent-soft", `color-mix(in srgb, ${dark ? accent.dark : accent.light} ${accent.ink ? 10 : dark ? 20 : 12}%, transparent)`);
  root.style.setProperty("--editor-font", FONTS[s.font].css);
  root.style.setProperty("--editor-size", `${s.size}px`);
  root.style.setProperty("--page-width", WIDTHS[s.width].px);
  // Une seule prédiction à la fois : celle de macOS (choisie au lancement de l'app) se tait dès qu'on prend celle d'Amphi ou aucune.
  root.setAttribute("writingsuggestions", String(s.prediction === "macos"));
}

export async function loadSettings(): Promise<UiSettings> {
  try {
    const stored = JSON.parse((await call<string | null>("getPref", { key: "ui.settings" })) ?? "{}");
    // Réglages d'avant la v2 : l'accent bleu n'était qu'un défaut, on passe au noir et blanc.
    if (!stored.v) delete stored.accent;
    // v3 : l'accueil devient la page d'arrivée (une fois ; on peut toujours le décocher dans Réglages).
    if ((stored.v ?? 0) < 3) stored.openHome = true;
    return { ...DEFAULT_SETTINGS, ...stored, v: 3 };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

