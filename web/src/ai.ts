import { useSyncExternalStore } from "react";
import { playSound } from "./sounds";
import { call, onNative } from "./bridge";
import { RICH_FORMAT_GUIDE } from "./richMarkdown";

export type Engine = "claude" | "codex";

export type AgentStatus = Record<Engine, { installed: boolean; loggedIn: boolean }>;

export type ActionId =
  | "rephrase"
  | "improve"
  | "simplify"
  | "expand"
  | "fix"
  | "summarize"
  | "bullets"
  | "table"
  | "english"
  | "slide"
  | "transcribe"
  | "chart"
  | "format"
  | "explainCode"
  | "commentCode"
  | "debugCode"
  | "structured"
  | "write"
  | "explain"
  | "custom";

export type AIAction = { id: ActionId; label: string; icon: string; instruction: string };

export const ENGINE_LABEL: Record<Engine, string> = { claude: "Claude", codex: "Codex" };

/** Expliquer un passage : une réponse dans le panneau, jamais une modification de la page. */
export const EXPLAIN_ACTION: AIAction = {
  id: "explain",
  label: "Expliquer",
  icon: "?",
  instruction: "Explique ce passage simplement : le sens, les notions clés et pourquoi c'est important, avec un exemple concret si ça aide.",
};

/**
 * Une demande libre est-elle une question (expliquer, comprendre) plutôt qu'une modification du passage ?
 * « Explique-moi ce schéma », « c'est quoi la cessation des paiements ? » → question ; « fais-en un tableau » → modification.
 */
export function isQuestion(text: string) {
  const t = text.trim().toLowerCase();
  if (!t) return false;
  const edit = /\b(reformul|réécri|reecri|corrig|transform|remplac|tradui|simplifi|raccourci|développ|developp|amélior|amelior|ajout|supprim|mets?\s+(en|le|la|les|ça|ca)|fais[- ](en|un|une|moi\s+un|moi\s+une)|rédige|redige|écris|ecris|convertis|résume|resume|liste|tableau|structure|formate|réorganise|reorganise)/;
  const ask =
    /^(explique|expliques|explication|pourquoi|comment|c'est quoi|c est quoi|qu'est[- ]ce|qu est[- ]ce|que (veut|signifie|dit|faut)|quel|quelle|quels|quelles|qui |quand|où |est-ce|est ce|peux-tu m'expliquer|tu peux m'expliquer|aide-moi à comprendre|aide moi a comprendre|je (ne )?comprends? pas|je capte pas|donne(-moi)? un exemple|définis|definis|définition|definition|à quoi sert|a quoi sert|quelle est la différence|quelle différence|différence entre|difference entre|ça veut dire|ca veut dire|clarifie)/;
  if (ask.test(t)) return !/^(comment|peux-tu|tu peux)\b.*\b(reformul|réécri|corrig|transform|tradui|mets|fais)/.test(t);
  return /\?\s*$/.test(t) && !edit.test(t);
}

/** Répondre à une question sur un passage, sans le réécrire. */
export function explainPrompt(question: string, pageTitle: string, markdown: string, context: string) {
  const system = [
    "Tu es le tuteur d'un étudiant en master de management. Il te pose une question sur un passage de ses notes de cours.",
    "Réponds à sa question, clairement et justement. Tu ne réécris pas le passage et tu ne proposes pas de version modifiée de ses notes.",
    "Commence par la réponse directe en une ou deux phrases, puis détaille si c'est utile : notions clés, mécanisme, exemple concret.",
    "Appuie-toi d'abord sur le passage et sur la page. Si tu ajoutes une connaissance générale, signale-le simplement (« en général… »). N'invente ni chiffre, ni date, ni article de loi.",
    "Écris en français, tutoie l'étudiant, phrases courtes. Markdown simple : gras, puces, petit tableau si ça aide. Pas de formule d'introduction.",
  ].join("\n");
  const parts = [`Question : ${question}`, `Page : « ${pageTitle || "Sans titre"} »`, `Passage concerné :\n<<<\n${markdown}\n>>>`];
  if (context.trim()) parts.push(`Reste de la page, pour le contexte :\n<<<\n${context.slice(0, 12000)}\n>>>`);
  return { system, prompt: parts.join("\n\n") };
}

export const BLOCK_ACTIONS: AIAction[] = [
  EXPLAIN_ACTION,
  { id: "improve", label: "Améliorer", icon: "✦", instruction: "Améliore ce passage : plus clair, mieux structuré, au style de notes de cours soignées. Garde tout le contenu." },
  { id: "rephrase", label: "Reformuler", icon: "↻", instruction: "Reformule ce passage avec d'autres mots, plus clairement, sans changer le sens ni la longueur." },
  { id: "simplify", label: "Simplifier", icon: "◌", instruction: "Simplifie ce passage pour qu'il se comprenne en une lecture. Phrases courtes, mots simples." },
  { id: "expand", label: "Développer", icon: "⤢", instruction: "Développe ce passage : explique les notions et ajoute un exemple concret. Reste factuel ; écris « (à vérifier) » après une affirmation dont tu n'es pas sûr." },
  { id: "fix", label: "Corriger les fautes", icon: "✓", instruction: "Corrige uniquement l'orthographe, la grammaire et la ponctuation. Ne change rien d'autre." },
  { id: "summarize", label: "Résumer", icon: "≡", instruction: "Résume ce passage en 2 à 4 puces essentielles." },
  { id: "bullets", label: "En liste à puces", icon: "•", instruction: "Transforme ce passage en liste à puces structurée, avec des sous-puces si besoin." },
  { id: "table", label: "En tableau", icon: "▦", instruction: "Transforme ce passage en tableau Markdown clair (une ligne d'en-tête)." },
  { id: "english", label: "Traduire en anglais", icon: "⇄", instruction: "Traduis ce passage en anglais." },
];

export const SLIDE_ACTION: AIAction = {
  id: "slide",
  label: "Transformer la diapo en notes",
  icon: "◉",
  instruction:
    "Voici la photo d'une diapo de cours. Transforme-la en notes de cours propres : un titre de niveau 3 (###) avec le titre de la diapo, puis les idées en puces, avec les définitions, chiffres et noms exacts. Si la diapo contient un schéma ou un graphique, décris-le en une ou deux puces. N'ajoute rien qui n'est pas sur la diapo.",
};

export const TRANSCRIBE_ACTION: AIAction = {
  id: "transcribe",
  label: "Transcrire l'image",
  icon: "Aa",
  instruction:
    "Cette image est une photo ou une capture d'écran d'une diapo ou d'un document de cours. Transcris fidèlement TOUT son texte en Markdown " +
    "en gardant la structure : titres (###), listes à puces et numérotées, gras pour ce qui est mis en valeur, tableaux en tableaux Markdown, " +
    "formules en texte simple. Décris un schéma ou un graphique en une ligne entre crochets. Ignore l'interface autour (barres de menus, boutons, " +
    "notifications, logos répétés, numéro de diapo). Ne résume pas, ne commente pas, n'ajoute rien.",
};

export const CHART_ACTION: AIAction = {
  id: "chart",
  label: "Transformer en graphique",
  icon: "▤",
  instruction:
    'Construis un graphique à partir des chiffres de ce passage. Réponds UNIQUEMENT avec un JSON valide, sans texte autour : ' +
    '{"kind": "bar" | "hbar" | "line" | "area" | "pie", "title": "...", "unit": "€, %, M€… ou vide", "data": "Catégorie;Série 1;Série 2\nA;10;12\nB;14;9"}. ' +
    "data est un tableau texte séparé par des points-virgules, première ligne = en-têtes. Choisis line pour une évolution dans le temps, " +
    "pie pour des parts d'un tout (une seule série), bar sinon. N'invente aucun chiffre.",
};

export const FORMAT_ACTION: AIAction = {
  id: "format",
  label: "Mettre en forme joliment",
  icon: "✦",
  instruction:
    "Transforme ces notes de cours en une fiche claire et agréable à réviser, en gardant TOUT le contenu, dans le même ordre : " +
    "aucune information, définition, auteur, date ou chiffre ne doit disparaître ; n'invente rien, ne résume pas. " +
    "Corrige l'orthographe et la grammaire. Garde les niveaux de titres existants et rends-les cohérents (## pour les parties, ### pour les sous-parties, " +
    "#### au plus profond) ; transforme les faux titres (lignes en gras isolées) en vrais titres. Termes clés en **gras**. " +
    "Listes à puces : une puce = une idée complète ; ne coupe jamais une phrase en plusieurs puces et ne fais pas plus de deux niveaux d'imbrication. " +
    "Mets les définitions et citations d'auteurs dans des encadrés [!definition], les points essentiels dans [!retenir], les pièges dans [!attention]. " +
    "Garde les tableaux (améliore leurs en-têtes si besoin) et fais-en un quand une comparaison s'y prête. " +
    "Ajoute un schéma mermaid seulement si une structure s'y prête vraiment (modèle, étapes, classification).",
};

export const CODE_ACTIONS: AIAction[] = [
  { id: "explainCode", label: "Expliquer le code", icon: "?", instruction: "Explique ce code ligne par ligne, simplement, pour un étudiant qui débute. Réponds en Markdown : le code reste inchangé dans un bloc de code, suivi des explications en puces." },
  { id: "commentCode", label: "Commenter le code", icon: "#", instruction: "Ajoute des commentaires clairs en français dans ce code, sans changer son comportement. Réponds uniquement avec le bloc de code commenté, avec le bon langage." },
  { id: "debugCode", label: "Corriger le code", icon: "✓", instruction: "Trouve et corrige les erreurs de ce code. Réponds avec le bloc de code corrigé (bon langage), puis une courte liste des corrections." },
];

// Transcription automatique des images collées ou prises avec l'iPhone.
const AUTO_KEY = "amphi-auto-transcribe";
let autoTranscribe = (() => {
  try {
    return localStorage.getItem(AUTO_KEY) === "1";
  } catch {
    return false;
  }
})();
const autoListeners = new Set<() => void>();
export function setAutoTranscribe(value: boolean) {
  autoTranscribe = value;
  try {
    localStorage.setItem(AUTO_KEY, value ? "1" : "0");
  } catch {
    // préférence non mémorisée
  }
  autoListeners.forEach((l) => l());
}
export function getAutoTranscribe() {
  return autoTranscribe;
}
export function useAutoTranscribe() {
  return useSyncExternalStore(
    (l) => {
      autoListeners.add(l);
      return () => autoListeners.delete(l);
    },
    () => autoTranscribe,
  );
}

const SYSTEM_EDIT =
  "Tu es l'assistant d'écriture intégré à Amphi, l'app de prise de notes de cours d'un étudiant en master de management. " +
  "On te donne un extrait de ses notes en Markdown. Réponds UNIQUEMENT avec le texte final en Markdown : pas d'introduction, pas de commentaire, " +
  "pas de bloc de code autour de la réponse. Écris dans la langue du texte (français par défaut). Garde exacts les chiffres, noms propres et définitions ; n'invente rien.";

const SYSTEM_STUDY =
  "Tu prépares des supports de révision pour un étudiant en master de management. " +
  "Tu t'appuies uniquement sur ses notes de cours. Réponds UNIQUEMENT avec le contenu demandé, sans introduction ni commentaire.";

export function blockPrompt(action: AIAction, custom: string, pageTitle: string, markdown: string, context: string) {
  const instruction = action.id === "custom" || action.id === "write" ? custom : action.instruction;
  const parts = [`Consigne : ${instruction}`, `Page : « ${pageTitle || "Sans titre"} »`];
  if (["custom", "write", "format", "improve", "expand"].includes(action.id)) parts.push(RICH_FORMAT_GUIDE);
  if (action.id === "write") {
    parts.push("Écris le contenu demandé. Il sera inséré à l'endroit du curseur dans la page.");
    if (context.trim()) parts.push(`Contenu actuel de la page, pour le contexte :\n<<<\n${context.slice(0, 12000)}\n>>>`);
  } else if (action.id !== "slide" && action.id !== "transcribe") {
    parts.push(`Texte à traiter :\n<<<\n${markdown}\n>>>`);
  }
  return { system: SYSTEM_EDIT, prompt: parts.join("\n\n") };
}

/** Modifier un graphique, un schéma ou une formule à partir d'une demande en français. */
export function structuredPrompt(type: string, props: Record<string, string>, request: string) {
  const system =
    "Tu modifies un élément d'une page de notes de cours. Réponds UNIQUEMENT avec le résultat demandé, sans texte autour ni balises Markdown.";
  if (type === "chart")
    return {
      system,
      prompt:
        `Voici un graphique au format JSON : ${JSON.stringify({ kind: props.kind, title: props.title, unit: props.unit, data: props.data })}\n` +
        "kind possibles : bar, hbar, line, area, pie, stacked, stacked100, scatter, bubble, radar, waterfall, funnel, treemap. " +
        "data est un tableau texte séparé par des points-virgules, première ligne = en-têtes.\n" +
        `Demande : ${request}\nRenvoie uniquement le JSON modifié, avec les mêmes clés.`,
    };
  if (type === "diagram")
    return { system, prompt: `Voici un schéma Mermaid :\n${props.code}\n\nDemande : ${request}\nRenvoie uniquement le code Mermaid modifié et valide.` };
  return { system, prompt: `Voici une formule LaTeX : ${props.latex}\nDemande : ${request}\nRenvoie uniquement le LaTeX modifié.` };
}

export const PAGE_TASKS = {
  sheet: {
    label: "Fiche de révision",
    instruction:
      "Rédige une fiche de révision claire et complète à partir de ces notes de cours. Structure : " +
      "## L'essentiel (3 à 5 puces) ; ## Notions clés (chaque terme en gras suivi de sa définition) ; " +
      "## Mécanismes et raisonnements ; ## Exemples ; ## Pièges à éviter ; ## Questions pour s'entraîner (5 questions, chacune suivie de sa réponse courte). " +
      "Markdown avec titres ## et ###, puces, gras pour les termes clés. Si une partie manque dans les notes, écris « (à compléter) ».\n" +
      RICH_FORMAT_GUIDE,
  },
  quiz: {
    label: "Quiz",
    instruction:
      'Crée un QCM de 8 questions à partir de ces notes de cours. Réponds UNIQUEMENT avec un JSON valide, sans texte autour, de la forme ' +
      '{"title": "...", "questions": [{"question": "...", "choices": ["...", "...", "...", "..."], "answer": 0, "explanation": "..."}]}. ' +
      "answer est l'index (0 à 3) de la bonne réponse ; varie sa position. Mélange compréhension, application et définitions. " +
      "Les mauvaises réponses doivent être plausibles. Explication en une ou deux phrases.",
  },
  cards: {
    label: "Flashcards",
    instruction:
      'Crée entre 8 et 20 flashcards à partir de ces notes de cours. Réponds UNIQUEMENT avec un JSON valide, sans texte autour, de la forme ' +
      '{"cards": [{"front": "...", "back": "..."}]}. Recto : une question précise (une seule notion). Verso : réponse courte (1 à 3 phrases), exacte.',
  },
} as const;

export type PageTask = keyof typeof PAGE_TASKS;

export function pagePrompt(task: PageTask, pageTitle: string, markdown: string) {
  return {
    system: SYSTEM_STUDY,
    prompt: `Consigne : ${PAGE_TASKS[task].instruction}\n\nCours : « ${pageTitle || "Sans titre"} »\n\nNotes :\n<<<\n${markdown.slice(0, 60000)}\n>>>`,
  };
}

/**
 * Extrait le premier objet JSON lisible d'une réponse, même entourée de texte ou de ```json : on suit les accolades
 * (hors des chaînes), et un vrai retour à la ligne dans une chaîne est accepté.
 */
export function parseJsonReply<T>(text: string): T {
  let start = text.indexOf("{");
  if (start < 0) throw new Error("La réponse ne contient pas de JSON.");
  for (; start >= 0; start = text.indexOf("{", start + 1)) {
    let json = "";
    let depth = 0;
    let quoted = false;
    for (let i = start; i < text.length; i++) {
      const c = text[i];
      if (quoted && c === "\\") {
        json += c + (text[++i] ?? "");
        continue;
      }
      if (c === '"') quoted = !quoted;
      else if (!quoted && c === "{") depth++;
      else if (!quoted && c === "}") depth--;
      json += quoted && c < " " ? JSON.stringify(c).slice(1, -1) : c;
      if (depth) continue;
      try {
        return JSON.parse(json) as T;
      } catch {
        break; // des accolades dans une phrase : on cherche plus loin
      }
    }
  }
  throw new Error("La réponse est incomplète ou illisible. Réessaie.");
}

/** Retire un éventuel ```markdown … ``` qui entourerait toute la réponse, même s'il n'est pas refermé. */
export function cleanMarkdown(text: string) {
  const trimmed = text.trim();
  const open = trimmed.match(/^```(markdown|md)?[ \t]*\n/);
  if (!open) return trimmed;
  const body = trimmed.slice(open[0].length);
  const fences = body.match(/^\s*```.*$/gm) ?? [];
  const closed = /(^|\n)```$/.test(body);
  // Sans « markdown », la réponse peut simplement commencer par un bloc de code : la première barrière qui suit le referme.
  if (!open[1] && (!closed || (fences.length > 1 && fences[0]?.trim() === "```"))) return trimmed;
  // Nombre impair de barrières : la dernière referme l'enveloppe. Pair : elle referme un bloc de code du contenu.
  return (closed && fences.length % 2 ? body.replace(/(^|\n)```$/, "") : body).trim();
}

/** LaTeX seul : sans bloc de code, ni $, ni \\[ \\] autour. */
export function cleanLatex(text: string) {
  return text
    .trim()
    .replace(/^```\w*\s*|\s*```$/g, "")
    .trim()
    .replace(/^(?:\$+|\\\[|\\\()|(?:\$+|\\\]|\\\))$/g, "")
    .trim();
}

// ---------------------------------------------------------------------------
// Tâches en cours

export type Job = {
  id: string;
  pageId: string | null;
  kind: "block" | "page" | "search" | "agent";
  /** Type du bloc visé pour une modification structurée (chart, diagram, math). */
  target?: string;
  /** Début du texte confié à l'agent, rappelé dans le panneau Assistant. */
  excerpt?: string;
  blockIds: string[];
  /** Contenu du passage au moment de la demande : s'il a changé depuis, la réponse ne l'efface pas. */
  source?: string;
  /** Se place à la fin de la page, où qu'elle soit rendue quand on accepte. */
  atEnd?: boolean;
  /** answer : une réponse à lire (question, explication), rien à appliquer dans la page. */
  mode: "replace" | "insert" | "answer";
  action: AIAction;
  custom: string;
  label: string;
  engine: Engine;
  startedAt: number;
  status: "queued" | "running" | "done" | "error";
  result?: string;
  /** Texte déjà écrit par l'agent (mot à mot avec Claude, d'un bloc avec Codex). */
  partial?: string;
  /** Étape en cours : think, search, read, tool. */
  step?: string;
  error?: string;
  code?: string;
  /** effort : pour une tâche courte, plus rapide que l'effort choisi dans les réglages. */
  request: { system: string; prompt: string; images: string[]; attachImages: boolean; effort?: "low" | "medium" | "high" };
};

let jobs: Job[] = [];
const listeners = new Set<() => void>();
const waiting = new Map<string, { resolve(text: string): void; reject(error: Error): void }>();

function publish(next: Job[]) {
  jobs = next;
  listeners.forEach((l) => l());
}

export function useJobs() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => jobs,
  );
}

export function getJobs() {
  return jobs;
}

export function updateJob(id: string, patch: Partial<Job>) {
  publish(jobs.map((j) => (j.id === id ? { ...j, ...patch } : j)));
}

export function removeJob(id: string) {
  publish(jobs.filter((j) => j.id !== id));
  pump();
}

/** Au plus 3 agents en même temps ; les autres attendent leur tour. */
const MAX_RUNNING = 3;

function launch(job: Job) {
  call("runAgent", { id: job.id, engine: job.engine, ...job.request }).catch((error) => {
    updateJob(job.id, { status: "error", error: String(error) });
    waiting.get(job.id)?.reject(new Error(String(error)));
    waiting.delete(job.id);
    pump();
  });
}

function pump() {
  let running = jobs.filter((j) => j.status === "running").length;
  for (const job of jobs) {
    if (running >= MAX_RUNNING) break;
    if (job.status !== "queued") continue;
    running += 1;
    jobs = jobs.map((j) => (j.id === job.id ? { ...j, status: "running", startedAt: Date.now() } : j));
    launch(job);
  }
  listeners.forEach((l) => l());
}

/** Lance l'agent. La promesse renvoie le texte produit ; la tâche reste visible jusqu'à ce qu'on la traite. */
/** Le panneau Assistant est-il ouvert (les réponses s'y empilent) ? */
export const assistant = { open: false };

export function startJob(job: Omit<Job, "id" | "startedAt" | "status">): { id: string; done: Promise<string> } {
  const id = crypto.randomUUID();
  // Une nouvelle demande sur un bloc remplace la précédente sur ce même bloc. Avec le panneau Assistant ouvert,
  // les réponses déjà arrivées restent (on peut comparer) ; seule une demande en cours est arrêtée.
  if (job.kind === "block") {
    for (const old of jobs.filter((j) => j.kind === "block" && j.blockIds.some((b) => job.blockIds.includes(b)))) {
      if (old.status === "running" || old.status === "queued") cancelJob(old.id);
      else if (!assistant.open || old.status === "error") removeJob(old.id);
    }
  }
  const done = new Promise<string>((resolve, reject) => waiting.set(id, { resolve, reject }));
  done.catch(() => undefined);
  publish([...jobs, { ...job, id, startedAt: Date.now(), status: "queued" }]);
  pump();
  return { id, done };
}

export function retryJob(job: Job, engine: Engine = job.engine) {
  removeJob(job.id);
  const { id: _id, startedAt: _s, status: _st, result: _r, error: _e, code: _c, partial: _p, step: _st2, ...rest } = job;
  return startJob({ ...rest, engine });
}

export function cancelJob(id: string) {
  if (jobs.find((j) => j.id === id)?.status === "running") call("cancelAgent", { id });
  removeJob(id);
  waiting.get(id)?.reject(new Error("Annulé."));
  waiting.delete(id);
}

onNative((event: any) => {
  if (event.type === "agentProgress") {
    if (!jobs.some((j) => j.id === event.id && j.status === "running")) return;
    updateJob(event.id, event.text !== undefined ? { partial: event.text } : { step: event.step });
    return;
  }
  if (event.type !== "agentDone") return;
  const job = jobs.find((j) => j.id === event.id);
  const pending = waiting.get(event.id);
  waiting.delete(event.id);
  if (event.ok) {
    if (job) updateJob(event.id, { status: "done", result: event.text });
    pending?.resolve(event.text);
  } else {
    if (job && event.code !== "cancelled") updateJob(event.id, { status: "error", error: event.error, code: event.code });
    pending?.reject(new Error(event.error));
  }
  pump();
  // Une note douce quand le dernier agent au travail a fini (pas une cascade quand dix sections arrivent).
  if (event.ok && job && !jobs.some((j) => j.status === "running" || j.status === "queued")) playSound("done");
});

// ---------------------------------------------------------------------------
// Moteur choisi et état des outils

const ENGINE_KEY = "amphi-engine";
let engine: Engine = (() => {
  try {
    return (localStorage.getItem(ENGINE_KEY) as Engine) || "claude";
  } catch {
    return "claude";
  }
})();
let status: AgentStatus | null = null;
const engineListeners = new Set<() => void>();

export function setEngine(next: Engine) {
  engine = next;
  try {
    localStorage.setItem(ENGINE_KEY, next);
  } catch {
    // préférence non mémorisée, pas grave
  }
  engineListeners.forEach((l) => l());
}

export function setAgentStatus(next: AgentStatus) {
  status = next;
  // Si le moteur choisi n'est pas connecté mais que l'autre l'est, on bascule.
  const other: Engine = engine === "claude" ? "codex" : "claude";
  if (!next[engine]?.loggedIn && next[other]?.loggedIn) engine = other;
  engineListeners.forEach((l) => l());
}

export function useEngine() {
  return useSyncExternalStore(
    (l) => {
      engineListeners.add(l);
      return () => engineListeners.delete(l);
    },
    () => engine,
  );
}

export function useAgentStatus() {
  return useSyncExternalStore(
    (l) => {
      engineListeners.add(l);
      return () => engineListeners.delete(l);
    },
    () => status,
  );
}

export function currentEngine() {
  return engine;
}
