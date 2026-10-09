import { useSyncExternalStore } from "react";
import { call } from "./bridge";

// Prise en main : les gestes clés, cochés tout seuls quand on les fait vraiment.

export type StepId = "palette" | "slash" | "ai" | "link" | "photo" | "record" | "agents" | "share";

export const STEPS: { id: StepId; label: string; keys: string[]; hint: string }[] = [
  { id: "palette", label: "Tout retrouver", keys: ["⌘", "K"], hint: "Pages, mots dans tes notes et tes diapos, commandes." },
  { id: "slash", label: "Insérer un bloc", keys: ["/"], hint: "Tableau, graphique, schéma, formule, code…" },
  { id: "link", label: "Citer une autre page", keys: ["@"], hint: "Le lien suit la page même si tu la renommes." },
  { id: "ai", label: "Confier un bloc à l'IA", keys: ["⌘", "J"], hint: "Reformuler, mettre en forme, en tableau…" },
  { id: "photo", label: "Photo de la diapo", keys: ["⇧", "⌘", "P"], hint: "Avec l'iPhone, ou par AirDrop si ça coince." },
  { id: "record", label: "Enregistrer le cours", keys: ["⌥", "⌘", "R"], hint: "Transcrit sur ton Mac, relié à tes notes." },
  { id: "agents", label: "Interroger tes cours", keys: ["⇧", "⌘", "A"], hint: "Comparer, vérifier, faire une fiche ou un quiz." },
  { id: "share", label: "Partager une page", keys: ["⌥", "⌘", "S"], hint: "Google Docs, Word ou PDF pour les copains." },
];

type State = { welcomed: boolean; dismissed: boolean; done: StepId[]; loaded: boolean };

let state: State = { welcomed: true, dismissed: false, done: [], loaded: false };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const useOnboarding = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );

/** `fresh` : aucune page, c'est le tout premier lancement. */
export async function loadOnboarding(fresh: boolean) {
  let stored: Partial<State> = {};
  try {
    stored = JSON.parse((await call<string | null>("getPref", { key: "onboarding" })) ?? "{}") ?? {};
  } catch {
    stored = {};
  }
  state = { welcomed: stored.welcomed ?? !fresh, dismissed: stored.dismissed ?? false, done: stored.done ?? [], loaded: true };
  emit();
}

function save() {
  const { loaded: _l, ...rest } = state;
  void call("setPref", { key: "onboarding", value: JSON.stringify(rest) }).catch(() => undefined);
}

/** Un geste vient d'être fait : coché pour de bon. */
export function markStep(id: StepId) {
  if (!state.loaded || state.done.includes(id)) return;
  state = { ...state, done: [...state.done, id] };
  emit();
  save();
}

export function finishWelcome() {
  state = { ...state, welcomed: true };
  emit();
  save();
}

export function replayWelcome() {
  state = { ...state, welcomed: false };
  emit();
}

export function dismissChecklist() {
  state = { ...state, dismissed: true };
  emit();
  save();
}

// ---------------------------------------------------------------------------
// Cours du semestre : une icône devinée d'après le nom.

const ICONS: [RegExp, string][] = [
  [/strat/i, "🧭"],
  [/difficult|faillite|redressement|proc[ée]dure collective/i, "⚖️"],
  [/enqu[êe]te|sondage|questionnaire/i, "🔎"],
  [/[àa] rendre|devoirs?|rendus?/i, "📬"],
  [/financ|bourse|march[ée]s? fin/i, "💶"],
  [/compta|audit|contr[ôo]le de gestion/i, "📒"],
  [/marketing|commun|pub/i, "📣"],
  [/droit|juri|fiscal/i, "⚖️"],
  [/stat|[ée]conom[ée]tr|data|donn[ée]es/i, "📊"],
  [/math|alg[èe]bre|analyse|proba/i, "➗"],
  [/[ée]co/i, "📈"],
  [/projet/i, "📐"],
  [/info|code|python|algo|program|\br\b/i, "💻"],
  [/rh|ressources humaines|orga/i, "👥"],
  [/recherche|m[ée]thod/i, "🔎"],
  [/anglais|english|langue/i, "🌍"],
  [/manag/i, "🧑‍💼"],
  [/philo|socio|histoire/i, "📜"],
];

export const courseIcon = (name: string) => ICONS.find(([re]) => re.test(name))?.[1] ?? "📘";

export const SUGGESTED_COURSES = ["Stratégie", "Finance d'entreprise", "Marketing", "Droit des affaires", "Statistiques", "Gestion de projet", "Économie", "Python"];
