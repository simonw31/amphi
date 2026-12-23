// Moteur de l'écran Agents : missions, sources, prompts, exécution et historique (indépendant de l'affichage).
import { useEffect, useState, useSyncExternalStore, type JSX } from "react";
import { Check, FilePen, Globe, GitCompareArrows, Layers, ListChecks, ListTree, MessageSquareText, NotebookPen, PenLine, Search, SearchCheck } from "lucide-react";
import { cancelJob, cleanMarkdown, currentEngine, ENGINE_LABEL, parseJsonReply, removeJob, startJob, type Engine, type Job } from "./ai";
import { call, type PageMeta } from "./bridge";
import { buildMarkdown, collectPages } from "./exportDoc";
import { FileGlyph, PageGlyph } from "./icons";
import { resultToBlocks } from "./importer";
import { RICH_FORMAT_GUIDE } from "./richMarkdown";
import { markStep } from "./onboardingStore";
import { markWorking } from "./working";
import { anchoredSource, applyEdits, EDIT_PROMPT, editablePages, parseEdits, summaryOnly, wantsEdit, withIds, type EditedPage, type ReadPrints } from "./agentEdits";

// ---------------------------------------------------------------------------
// Missions

export type MissionId = "ask" | "edit" | "compare" | "check" | "synth" | "reorg" | "sheet" | "quiz" | "free";

export type Mission = {
  id: MissionId;
  label: string;
  hint: string;
  Icon: typeof Search;
  /** Nombre minimal de sources. */
  min: number;
  /** La consigne est obligatoire. */
  needsText: boolean;
  /** Ce que produit la mission. */
  output: "answer" | "page" | "quiz" | "edits";
  emoji: string;
  placeholder: string;
  /** Début du titre d'une page créée à partir du résultat. */
  pageTitle: string;
};

export const MISSIONS: Mission[] = [
  {
    id: "ask",
    label: "Poser une question",
    hint: "Réponse sourcée",
    Icon: MessageSquareText,
    min: 0,
    needsText: true,
    output: "answer",
    emoji: "💬",
    placeholder: "Ta question… Ex. : quelle différence entre BFR et trésorerie ?",
    pageTitle: "Réponse",
  },
  {
    id: "edit",
    label: "Modifier mes pages",
    hint: "Les changements vont dans tes notes",
    Icon: FilePen,
    min: 1,
    needsText: true,
    output: "edits",
    emoji: "✏️",
    placeholder: "Quoi changer ? Ex. : refais tous les schémas en plus clair, directement dans les cours",
    pageTitle: "Modifications",
  },
  {
    id: "compare",
    label: "Comparer",
    hint: "Points communs et écarts",
    Icon: GitCompareArrows,
    min: 2,
    needsText: false,
    output: "answer",
    emoji: "⚖️",
    placeholder: "Un angle précis ? (facultatif) Ex. : les définitions de la stratégie",
    pageTitle: "Comparaison",
  },
  {
    id: "check",
    label: "Vérifier",
    hint: "Fautes, manques, contradictions",
    Icon: SearchCheck,
    min: 1,
    needsText: false,
    output: "answer",
    emoji: "🔎",
    placeholder: "Un point à surveiller ? (facultatif) Ex. : les chiffres du cas",
    pageTitle: "Vérification",
  },
  {
    id: "synth",
    label: "Synthétiser",
    hint: "Une nouvelle page à partir de plusieurs",
    Icon: Layers,
    min: 1,
    needsText: false,
    output: "page",
    emoji: "🧩",
    placeholder: "Une précision ? (facultatif) Ex. : garde les exemples d'entreprises",
    pageTitle: "Synthèse",
  },
  {
    id: "reorg",
    label: "Réorganiser",
    hint: "Nouveau plan, rien de perdu",
    Icon: ListTree,
    min: 1,
    needsText: false,
    output: "page",
    emoji: "🗂️",
    placeholder: "Un plan souhaité ? (facultatif) Ex. : diagnostic, choix, mise en œuvre",
    pageTitle: "Version réorganisée",
  },
  {
    id: "sheet",
    label: "Fiche de révision",
    hint: "Combinée, toutes sources",
    Icon: NotebookPen,
    min: 1,
    needsText: false,
    output: "page",
    emoji: "📝",
    placeholder: "Une précision ? (facultatif) Ex. : insiste sur les auteurs",
    pageTitle: "Fiche",
  },
  {
    id: "quiz",
    label: "Quiz combiné",
    hint: "QCM sur toutes les sources",
    Icon: ListChecks,
    min: 1,
    needsText: false,
    output: "quiz",
    emoji: "🎯",
    placeholder: "Une précision ? (facultatif) Ex. : niveau partiel, surtout des calculs",
    pageTitle: "Quiz",
  },
  {
    id: "free",
    label: "Libre",
    hint: "Ta propre consigne",
    Icon: PenLine,
    min: 0,
    needsText: true,
    output: "answer",
    emoji: "✨",
    placeholder: "Ta consigne… Ex. : fais un tableau des modèles vus dans ces cours",
    pageTitle: "Note",
  },
];

export const MISSION = Object.fromEntries(MISSIONS.map((m) => [m.id, m])) as Record<MissionId, Mission>;

export const EXAMPLES: { text: string; mission: MissionId; consigne: string }[] = [
  {
    text: "Compare mes notes du CM 1 et le PDF du cours",
    mission: "compare",
    consigne: "Compare mes notes du CM 1 avec le PDF du cours : ce que j'ai bien noté, ce qui diffère.",
  },
  { text: "Fais-moi une fiche à partir de ces 3 pages", mission: "sheet", consigne: "" },
  {
    text: "Qu'est-ce qui manque dans mes notes par rapport au poly ?",
    mission: "check",
    consigne: "Qu'est-ce qui manque dans mes notes par rapport au poly ?",
  },
];

// ---------------------------------------------------------------------------
// Missions enregistrées

export type RunStatus = "queued" | "running" | "done" | "error" | "cancelled";

export type ScopePage = { id: string; title: string; icon: string; children: boolean };
export type ScopeFile = { id: string; name: string; ext: string; pageId: string | null };

export type Scope = {
  pages: ScopePage[];
  files: ScopeFile[];
  web?: boolean;
  chars?: number;
  truncated?: boolean;
  createdPageId?: string;
  createdTitle?: string;
  quiz?: { pageId: string; title: string; count: number };
  /** Pages modifiées par la mission « Modifier mes pages ». */
  edited?: EditedPage[];
};

export type Run = {
  id: string;
  thread: string;
  title: string;
  kind: MissionId;
  scope: string;
  prompt: string;
  result: string;
  status: RunStatus;
  engine: Engine;
  error: string;
  createdAt: number;
  finishedAt: number | null;
};

export const BUDGET = 150_000;

let runs: Run[] = [];
let loaded = false;
export const runListeners = new Set<() => void>();
/** Mission → tâche de l'agent en cours. */
export const active = new Map<string, string>();
/** Heure de relance (secondes), pour afficher la bonne durée. */
export const relaunchedAt = new Map<string, number>();
/** Missions annulées pendant la préparation du contexte. */
export const aborted = new Set<string>();
/** Dernières pages et rappel connus, pour finir une mission même si l'écran est fermé. */
export const hooks: { pages: PageMeta[]; onPagesChanged(): void } = { pages: [], onPagesChanged: () => undefined };

export function emit(next: Run[]) {
  runs = next;
  runListeners.forEach((l) => l());
}

export function useRuns() {
  return useSyncExternalStore(
    (l) => {
      runListeners.add(l);
      return () => runListeners.delete(l);
    },
    () => runs,
  );
}

export function patchRun(id: string, patch: Partial<Run>) {
  if (!runs.some((r) => r.id === id)) return;
  emit(runs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
}

export function persist(id: string) {
  const run = runs.find((r) => r.id === id);
  if (run) void call("saveRun", { run }).catch(() => undefined);
}

export function parseScope(raw: string): Scope {
  try {
    const scope = JSON.parse(raw || "{}");
    return { pages: scope.pages ?? [], files: scope.files ?? [], ...scope };
  } catch {
    return { pages: [], files: [] };
  }
}

export async function loadRuns() {
  const stored = (await call<Run[] | null>("listRuns", { limit: 200 }).catch(() => null)) ?? [];
  const mine = new Map(runs.map((r) => [r.id, r]));
  const stale: string[] = [];
  const merged = stored.map((r) => {
    const live = mine.get(r.id);
    if (live) return live;
    // Restée « en cours » alors que l'app a été fermée.
    if (r.status === "queued" || r.status === "running") {
      stale.push(r.id);
      return { ...r, status: "error" as const, error: "Interrompue : l'app a été fermée pendant le travail." };
    }
    return { ...r, result: r.result ?? "", error: r.error ?? "", prompt: r.prompt ?? "" };
  });
  const unsaved = runs.filter((r) => !stored.some((s) => s.id === r.id));
  emit([...unsaved, ...merged]);
  loaded = true;
  stale.forEach(persist);
}

// ---------------------------------------------------------------------------
// Sources

export type Source = { title: string; text: string };

export const textCache = new Map<string, string>();

export function subtree(id: string, pages: PageMeta[]): PageMeta[] {
  const out: PageMeta[] = [];
  const visit = (pid: string) =>
    pages
      .filter((p) => p.parentId === pid)
      .forEach((p) => {
        out.push(p);
        visit(p.id);
      });
  visit(id);
  return out;
}

export function pageKey(p: ScopePage, pages: PageMeta[]) {
  const all = [pages.find((x) => x.id === p.id), ...(p.children ? subtree(p.id, pages) : [])];
  const stamp = Math.max(0, ...all.map((x) => x?.updatedAt ?? 0));
  return `p:${p.id}:${p.children ? 1 : 0}:${stamp}`;
}

/** Retire les images (souvent en base64) qui gonfleraient le texte pour rien. */
export const stripImages = (md: string) =>
  md
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "[image]")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

export async function pageText(p: ScopePage, pages: PageMeta[]) {
  const key = pageKey(p, pages);
  const cached = textCache.get(key);
  if (cached !== undefined) return cached;
  let text = "";
  try {
    text = stripImages(buildMarkdown(await collectPages(p.id, p.children, pages)));
  } catch {
    text = "";
  }
  textCache.set(key, text);
  return text;
}

export async function fileText(f: ScopeFile) {
  const key = `f:${f.id}`;
  const cached = textCache.get(key);
  if (cached !== undefined) return cached;
  const text = ((await call<string | null>("fileText", { id: f.id }).catch(() => null)) ?? "").trim();
  textCache.set(key, text);
  return text;
}

/** Page déjà lue avec les sous-pages d'une autre page choisie. */
export function coveredBy(id: string, scope: { pages: ScopePage[] }, pages: PageMeta[]) {
  return scope.pages.find((p) => p.children && p.id !== id && subtree(p.id, pages).some((x) => x.id === id)) ?? null;
}

export async function loadSources(scope: Scope, pages: PageMeta[], kind?: MissionId, read?: ReadPrints): Promise<Source[]> {
  if (kind === "edit") {
    // Une source par page (sous-pages comprises), avec un repère devant chaque bloc pour pouvoir le cibler.
    const fromPages = await Promise.all(editablePages(scope, pages).map((p) => anchoredSource(p, read)));
    const fromFiles = await Promise.all(scope.files.map(async (f) => ({ title: `${f.name} (document, lecture seule)`, text: await fileText(f) })));
    return [...fromPages, ...fromFiles];
  }
  const kept = scope.pages.filter((p) => !coveredBy(p.id, scope, pages));
  const fromPages = await Promise.all(
    kept.map(async (p) => ({ title: pages.find((x) => x.id === p.id)?.title || p.title || "Sans titre", text: await pageText(p, pages) })),
  );
  const fromFiles = await Promise.all(scope.files.map(async (f) => ({ title: f.name, text: await fileText(f) })));
  return [...fromPages, ...fromFiles];
}

/** Partage équitable du budget : les petites sources passent entières, les grandes se partagent le reste. */
export function allot(sizes: number[], budget: number) {
  const order = sizes.map((_, i) => i).sort((a, b) => sizes[a] - sizes[b]);
  const out = sizes.map(() => 0);
  let left = budget;
  order.forEach((i, k) => {
    out[i] = Math.min(sizes[i], Math.floor(left / (order.length - k)));
    left -= out[i];
  });
  return out;
}

/** Coupe proprement à la fin d'un paragraphe ou d'une phrase. */
export function shrink(text: string, max: number) {
  if (text.length <= max) return text;
  let cut = text.lastIndexOf("\n\n", max);
  if (cut < max * 0.8) cut = text.lastIndexOf(". ", max) + 1;
  if (cut < max * 0.8) cut = max;
  return `${text.slice(0, cut).trimEnd()}\n\n[… tronqué : ${(text.length - cut).toLocaleString("fr-FR")} caractères non transmis]`;
}

export function fitSources(sources: Source[]) {
  const total = sources.reduce((n, s) => n + s.text.length, 0);
  if (total <= BUDGET) return { sources, total, truncated: false };
  const limits = allot(
    sources.map((s) => s.text.length),
    BUDGET,
  );
  return { sources: sources.map((s, i) => ({ ...s, text: shrink(s.text, limits[i]) })), total, truncated: true };
}

// ---------------------------------------------------------------------------
// Prompts

export const ONLY_MARKDOWN = "Réponds UNIQUEMENT avec le Markdown de la page, sans texte autour et sans bloc de code qui entoure toute la réponse.";

export const MISSION_PROMPTS: Record<MissionId, string> = {
  edit: EDIT_PROMPT,
  ask:
    "Mission : réponds à la question de l'étudiant.\n" +
    "Commence par la réponse directe, en une à trois phrases. Détaille ensuite si c'est utile : puces, petit tableau si ça aide. " +
    "Cite la source après chaque élément. Si les sources ne permettent pas de répondre, dis-le d'abord, puis indique ce qu'il faudrait chercher et où. " +
    "Format : Markdown simple (titres ###, puces, gras).",
  compare:
    "Mission : compare les sources entre elles.\nStructure :\n" +
    "## En bref\n3 puces : l'essentiel de la comparaison.\n" +
    "## Points communs\n" +
    "## Différences\nUn tableau Markdown : une ligne par thème, une colonne par source (titre court en en-tête).\n" +
    "## Ce que chaque source apporte en plus\nUne sous-partie ### par source.\n" +
    "## Contradictions\nCite le passage de chaque source entre guillemets. Écris « Aucune contradiction repérée » s'il n'y en a pas.\n" +
    "Si l'étudiant donne un angle de comparaison, suis-le.",
  check:
    "Mission : relis les sources comme un correcteur exigeant et signale tout ce qui pose problème. Ne réécris pas les notes.\nStructure :\n" +
    "## À corriger en priorité\n3 à 5 puces : les problèmes les plus importants.\n" +
    "## Fautes\nOrthographe, grammaire, termes mal écrits : « passage exact » → correction (Source : titre).\n" +
    "## Erreurs et incohérences\nChiffre, date, définition, nom ou raisonnement qui semble faux ou incohérent. Explique pourquoi en une phrase. " +
    "Si tu t'appuies sur tes connaissances générales plutôt que sur les sources, écris « (connaissance générale, à vérifier) ».\n" +
    "## Contradictions entre les sources\nLes deux passages entre guillemets, avec leurs sources, et lequel semble juste.\n" +
    "## Manques\nCe qui figure dans un document de cours mais manque ou reste incomplet dans les notes : notions, définitions, exemples, parties « à compléter ».\n" +
    "Dans une rubrique sans problème, écris « Rien à signaler ».",
  synth:
    "Mission : rédige une nouvelle page de cours qui synthétise toutes les sources en un seul document.\n" +
    "- Première ligne : un titre de niveau 1 (# …), court et parlant.\n" +
    "- Organise par thème, pas source par source. Fusionne les doublons en gardant la version la plus complète.\n" +
    "- Garde chaque définition, chiffre, auteur, date et exemple utile. Ne résume pas au point de perdre une notion.\n" +
    "- Si les sources se contredisent, garde les deux versions dans un encadré [!attention] en citant chaque source.\n" +
    "- Indique la source en fin de paragraphe ou de puce : (Source : titre).\n" +
    "- Termine par ## Sources (la liste des titres utilisés) puis ## À compléter (ce qui manque ou reste flou, sinon « Rien »).\n" +
    `${ONLY_MARKDOWN}\n\n${RICH_FORMAT_GUIDE}`,
  reorg:
    "Mission : réorganise le contenu des sources selon un meilleur plan et produis la version restructurée complète. RIEN ne doit se perdre.\n" +
    "- Première ligne : un titre de niveau 1 (# …).\n" +
    "- Puis un encadré « > [!idee] **Nouveau plan** : … » qui donne les parties et dit en une phrase pourquoi ce plan est plus clair.\n" +
    "- Puis tout le contenu, réorganisé en parties ## et sous-parties ###. Chaque phrase, définition, chiffre, exemple, citation, tableau et schéma des sources doit s'y retrouver. " +
    "Tu peux déplacer, regrouper et ajouter des phrases de liaison. Tu ne résumes pas et tu ne supprimes rien, sauf les doublons exacts (garde alors la version la plus complète).\n" +
    "- Corrige les fautes d'orthographe au passage, sans changer le sens.\n" +
    "- Termine par ## Contrôle : ce que tu as fusionné ou déplacé. Un passage que tu ne sais pas où placer va dans une partie ## Divers, jamais à la poubelle.\n" +
    `${ONLY_MARKDOWN}\n\n${RICH_FORMAT_GUIDE}`,
  sheet:
    "Mission : rédige une fiche de révision combinée qui couvre toutes les sources de façon équilibrée.\n" +
    "- Première ligne : # Fiche — sujet.\n" +
    "- Structure : ## L'essentiel (3 à 6 puces) ; ## Notions clés (chaque terme en **gras** suivi de sa définition, les plus importantes en encadré [!definition]) ; " +
    "## Mécanismes et raisonnements ; ## Auteurs, modèles et chiffres à connaître (un tableau si ça s'y prête) ; ## Exemples ; " +
    "## Liens entre les sources (ce qui se complète ou se répond) ; ## Pièges à éviter (encadré [!attention]) ; " +
    "## Questions pour s'entraîner (6 questions, chacune suivie de sa réponse courte).\n" +
    "- Si une partie n'est pas couverte par les sources, écris « (à compléter) ».\n" +
    `${ONLY_MARKDOWN}\n\n${RICH_FORMAT_GUIDE}`,
  quiz:
    "Mission : crée un QCM de 10 à 15 questions qui couvre toutes les sources de façon équilibrée (au moins une question par source). " +
    'Réponds UNIQUEMENT avec un JSON valide, sans texte autour, de la forme {"title": "...", "questions": [{"question": "...", "choices": ["...", "...", "...", "..."], "answer": 0, "explanation": "..."}]}. ' +
    "answer est l'index (0 à 3) de la bonne réponse ; varie sa position. Mélange définitions, compréhension et application. " +
    "Les mauvaises réponses doivent être plausibles. L'explication tient en une ou deux phrases et finit par (Source : titre).",
  free:
    "Mission : suis la consigne de l'étudiant, en t'appuyant sur les sources. " +
    "Si elle demande un contenu de cours (notes, plan, fiche, tableau…), réponds en Markdown prêt à devenir une page : commence par un titre # et utilise les outils ci-dessous.\n\n" +
    RICH_FORMAT_GUIDE,
};

export function systemPrompt(hasSources: boolean, web: boolean, edit = false) {
  const rules = [
    "Tu es un agent de travail intégré à Amphi, l'app de prise de notes de cours d'un étudiant en master de management.",
    hasSources
      ? "On te transmet des sources : ses pages de notes et ses documents de cours (PDF, Word…). Chaque source est balisée entre <<<SOURCE: titre>>> et <<<FIN SOURCE>>>."
      : "Aucune source n'est jointe à cette demande.",
    "Règles :",
    hasSources
      ? "- Appuie-toi uniquement sur ces sources. N'invente aucun chiffre, nom, date, définition ni citation."
      : "- Réponds avec tes connaissances générales, en le signalant, et indique ce qui reste à vérifier dans le cours.",
    "- Si une information manque ou reste floue, dis-le clairement : « Les sources ne précisent pas… ».",
    hasSources ? "- Cite tes sources : écris (Source : titre exact) après chaque idée importante, ou (Sources : titre 1 ; titre 2)." : "",
    hasSources
      ? "- Une source peut être tronquée, signalée par « [… tronqué] » : ne conclus pas qu'un élément manque s'il pouvait se trouver dans la partie coupée, signale-le plutôt."
      : "",
    web
      ? "- Tu peux chercher sur le web pour compléter. Sépare toujours ce qui vient du web : (Source : web, nom du site). Les sources fournies restent prioritaires."
      : "- N'utilise pas le web.",
    edit
      ? "- Tu n'exécutes aucune commande et tu ne touches à aucun fichier toi-même : tu décris tes modifications dans le format demandé, et Amphi les applique aux pages."
      : "- Tu ne modifies aucun fichier et tu n'exécutes aucune commande : tu réponds seulement par du texte. Si l'étudiant veut que tu modifies ses pages, dis-lui de choisir la mission « Modifier mes pages ».",
    "- Écris en français, tutoie l'étudiant, phrases courtes et claires. Pas d'introduction ni de formule de politesse : commence directement.",
  ];
  return rules.filter(Boolean).join("\n");
}

export function buildPrompt(run: Run, sources: Source[], previous: Run[], web: boolean) {
  const parts: string[] = [];
  if (sources.length) {
    parts.push(`Sources fournies (${sources.length}) : ${sources.map((s) => `« ${s.title} »`).join(", ")}.`);
    parts.push(sources.map((s) => `<<<SOURCE: ${s.title}>>>\n${s.text || "(source vide ou illisible)"}\n<<<FIN SOURCE>>>`).join("\n\n"));
  }
  if (previous.length) {
    // Les échanges précédents du fil, du plus ancien au plus récent, raccourcis.
    // Pour modifier les pages, la dernière réponse passe en entier : c'est souvent elle qu'il faut appliquer.
    const recent = previous
      .slice(-5)
      .map((r, i, all) => `Question : ${r.prompt.slice(0, 600)}\nRéponse : ${shrink(r.result, run.kind === "edit" && i === all.length - 1 ? 40_000 : 1800)}`);
    parts.push(`Échanges précédents dans ce fil, du plus ancien au plus récent :\n\n${recent.join("\n\n---\n\n")}`);
  }
  parts.push(MISSION_PROMPTS[run.kind]);
  const label = run.kind === "ask" ? (previous.length ? "Question de suivi" : "Question") : run.kind === "free" ? "Consigne" : "Précision de l'étudiant";
  if (run.prompt.trim()) parts.push(`${label} : ${run.prompt.trim()}`);
  return { system: systemPrompt(sources.length > 0, web, run.kind === "edit"), prompt: parts.join("\n\n") };
}

// ---------------------------------------------------------------------------
// Lancement et suivi

export const firstPageId = (scope: Scope) => scope.pages[0]?.id ?? null;

/** Sépare le titre « # … » du reste du Markdown. */
export function splitTitle(md: string, fallback: string) {
  const match = md.match(/^\s*#\s+(.+)\n?/);
  if (!match) return { title: fallback, body: md };
  return { title: match[1].replace(/[*_`]/g, "").trim().slice(0, 120) || fallback, body: md.slice(match[0].length).trim() };
}

export function pageFallbackTitle(run: Run, scope: Scope) {
  const mission = MISSION[run.kind];
  if (run.kind === "ask" || run.kind === "free") return run.title || mission.pageTitle;
  const first = scope.pages[0]?.title || scope.files[0]?.name || "";
  return first ? `${mission.pageTitle} — ${first}` : mission.pageTitle;
}

export async function createPageFrom(markdown: string, fallbackTitle: string, emoji: string, scope: Scope) {
  const { title, body } = splitTitle(markdown, fallbackTitle);
  const blocks = withIds(resultToBlocks({ name: title, kind: "markdown", text: body }));
  const page = await call<{ id: string }>("createPage", { parentId: firstPageId(scope), title, icon: emoji, content: JSON.stringify(blocks) });
  hooks.onPagesChanged();
  return { id: page.id, title };
}

export type QuizData = { title: string; questions: { question: string; choices: string[]; answer: number; explanation: string }[] };

/** Traite la réponse : page créée, quiz enregistré, ou simple texte. */
export async function finish(run: Run, text: string, read?: ReadPrints): Promise<Partial<Run>> {
  const scope = parseScope(run.scope);
  const mission = MISSION[run.kind];
  if (mission.output === "quiz") {
    const data = parseJsonReply<QuizData>(text);
    if (!data.questions?.length) throw new Error("Le quiz est vide.");
    const pageId = firstPageId(scope) ?? scope.files.find((f) => f.pageId)?.pageId ?? null;
    if (!pageId) throw new Error("Choisis au moins une page pour y ranger le quiz.");
    const title = data.title || `Quiz — ${run.title}`;
    await call("saveQuiz", { pageId, title, data: JSON.stringify(data) });
    return { result: JSON.stringify(data), scope: JSON.stringify({ ...scope, quiz: { pageId, title, count: data.questions.length } }) };
  }
  if (mission.output === "edits") {
    const { summary, edits, cut } = parseEdits(text);
    const unfinished = cut ? "La réponse s'est arrêtée avant la fin : la dernière modification n'a pas été appliquée." : "";
    if (!edits.length) return { result: cleanMarkdown(summary || text), error: unfinished || "Aucune modification proposée : rien n'a été changé dans tes pages." };
    const edited = await applyEdits(edits, hooks.pages, read);
    hooks.onPagesChanged();
    const missed = edited.reduce((n, p) => n + p.missed, 0);
    const kept = edited.reduce((n, p) => n + (p.kept ?? 0), 0);
    return {
      result: cleanMarkdown(summary),
      scope: JSON.stringify({ ...scope, edited }),
      error: [
        missed > 1 ? `${missed} modifications n'ont pas pu être placées (bloc introuvable).` : missed ? "1 modification n'a pas pu être placée (bloc introuvable)." : "",
        kept ? `Tu avais changé ${kept > 1 ? `${kept} passages` : "un passage"} entre-temps : ton texte est resté, la proposition de l'agent est juste dessous.` : "",
        unfinished,
      ]
        .filter(Boolean)
        .join(" "),
    };
  }
  const md = cleanMarkdown(text);
  if (mission.output === "page") {
    try {
      const page = await createPageFrom(md, pageFallbackTitle(run, scope), mission.emoji, scope);
      return { result: md, scope: JSON.stringify({ ...scope, createdPageId: page.id, createdTitle: page.title }) };
    } catch (error) {
      return { result: md, error: `La page n'a pas pu être créée : ${error instanceof Error ? error.message : String(error)}` };
    }
  }
  return { result: md };
}

/** Tour en cours de chaque mission : arrêtée puis relancée aussitôt, l'ancienne préparation ne lance pas un second agent. */
const turns = new Map<string, symbol>();

export async function execute(id: string) {
  const run = runs.find((r) => r.id === id);
  if (!run) return;
  aborted.delete(id);
  const turn = Symbol(id);
  turns.set(id, turn);
  const scope = parseScope(run.scope);
  const read: ReadPrints = new Map();
  // Les pages lues (et modifiées) s'animent dans la barre latérale le temps de la mission.
  const release = markWorking(editablePages(scope, hooks.pages).map((p) => p.id));
  try {
    // Ce qui vient d'être tapé part d'abord en base, et les dates des pages sont relues : l'agent lit les notes du moment.
    await (window as any).amphiFlush?.().catch(() => undefined);
    hooks.pages = (await call<PageMeta[] | null>("listPages").catch(() => null)) ?? hooks.pages;
    const all = await loadSources(scope, hooks.pages, run.kind, read);
    if (turns.get(id) !== turn) return;
    if (aborted.has(id)) throw new Error("Annulé.");
    const { sources, total, truncated } = fitSources(all);
    const previous = runs
      .filter((r) => r.thread === run.thread && r.id !== run.id && r.createdAt < run.createdAt && r.status === "done")
      .sort((a, b) => a.createdAt - b.createdAt);
    const request = buildPrompt(run, sources, previous, Boolean(scope.web));
    const job = startJob({
      pageId: null,
      kind: "agent",
      blockIds: [],
      mode: "insert",
      action: { id: "custom", label: "Agent", icon: "✦", instruction: "" },
      custom: run.prompt,
      label: run.title,
      engine: run.engine,
      request: { ...request, images: [], attachImages: false, ...(scope.web ? { web: true } : {}) } as any,
    });
    active.set(id, job.id);
    patchRun(id, { scope: JSON.stringify({ ...scope, chars: total, truncated }) });
    let text: string;
    try {
      text = await job.done;
    } finally {
      active.delete(id);
      removeJob(job.id);
    }
    const current = runs.find((r) => r.id === id);
    if (!current) return;
    const extra = await finish(current, text, read);
    patchRun(id, { status: "done", error: "", ...extra, finishedAt: Date.now() / 1000 });
  } catch (error) {
    if (turns.get(id) !== turn) return;
    const message = error instanceof Error ? error.message : String(error);
    if (message === "Annulé.") patchRun(id, { status: "cancelled", error: "", finishedAt: Date.now() / 1000 });
    else patchRun(id, { status: "error", error: message || "Erreur inconnue.", finishedAt: Date.now() / 1000 });
  } finally {
    release();
  }
  persist(id);
}

export function createRun(kind: MissionId, prompt: string, scope: Scope, thread?: string) {
  markStep("agents");
  // « Tu peux remplacer directement dans mes pages ? » : la question devient une modification.
  if ((kind === "ask" || kind === "free") && scope.pages.length && wantsEdit(prompt)) kind = "edit";
  const id = crypto.randomUUID();
  const titles = [...scope.pages.map((p) => p.title || "Sans titre"), ...scope.files.map((f) => f.name)];
  const about = titles.slice(0, 3).join(" · ") + (titles.length > 3 ? ` +${titles.length - 3}` : "");
  const firstLine = prompt.split("\n")[0].trim();
  const title =
    kind === "ask" || kind === "free"
      ? firstLine.length > 90
        ? `${firstLine.slice(0, 90)}…`
        : firstLine
      : `${MISSION[kind].label}${about ? ` — ${about}` : ""}`;
  const run: Run = {
    id,
    thread: thread ?? id,
    title,
    kind,
    scope: JSON.stringify(scope),
    prompt,
    result: "",
    status: "queued",
    engine: currentEngine(),
    error: "",
    createdAt: Date.now() / 1000,
    finishedAt: null,
  };
  emit([run, ...runs]);
  persist(id);
  void execute(id);
  return run;
}

export function relaunch(id: string, engine: Engine = currentEngine()) {
  if (active.has(id)) return;
  relaunchedAt.set(id, Date.now() / 1000);
  patchRun(id, { status: "queued", result: "", error: "", engine, finishedAt: null });
  persist(id);
  void execute(id);
}

export function cancelRun(id: string) {
  const jobId = active.get(id);
  if (jobId) cancelJob(jobId);
  else {
    aborted.add(id);
    patchRun(id, { status: "cancelled", finishedAt: Date.now() / 1000 });
    persist(id);
  }
}

export async function deleteThread(thread: string) {
  const ok = await call<boolean>("confirm", {
    title: "Supprimer cette mission de l'historique ?",
    message: "Les pages et quiz déjà créés restent en place.",
    action: "Supprimer",
  });
  if (!ok) return false;
  // Une mission encore en cours est arrêtée : sinon sa réponse la ferait revenir dans l'historique.
  runs.filter((r) => r.thread === thread && (r.status === "queued" || r.status === "running")).forEach((r) => cancelRun(r.id));
  emit(runs.filter((r) => r.thread !== thread));
  await call("deleteRun", { id: thread }).catch(() => undefined);
  return true;
}

// ---------------------------------------------------------------------------
// Petits utilitaires d'affichage

export const normalize = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
export const formatChars = (n: number) => n.toLocaleString("fr-FR");

export function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [active]);
  return now;
}

export function duration(seconds: number) {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} s`;
  return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
}

export function since(seconds: number, now: number) {
  const diff = now / 1000 - seconds;
  if (diff < 60) return "à l'instant";
  if (diff < 3600) return `il y a ${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `il y a ${Math.floor(diff / 3600)} h`;
  if (diff < 2 * 86400) return "hier";
  return new Date(seconds * 1000).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
}

export type LiveStatus = "preparing" | "queued" | "running" | "done" | "error" | "cancelled";

export function liveStatus(run: Run, jobs: Job[]): { status: LiveStatus; startedAt: number } {
  if (run.status !== "queued" && run.status !== "running") return { status: run.status, startedAt: run.createdAt * 1000 };
  const jobId = active.get(run.id);
  const job = jobId ? jobs.find((j) => j.id === jobId) : undefined;
  if (!job) return { status: "preparing", startedAt: run.createdAt * 1000 };
  return { status: job.status === "queued" ? "queued" : "running", startedAt: job.startedAt };
}

export const isBusy = (s: LiveStatus) => s === "preparing" || s === "queued" || s === "running";

export function StatusLine({ run, jobs, now }: { run: Run; jobs: Job[]; now: number }) {
  const { status, startedAt } = liveStatus(run, jobs);
  if (status === "preparing")
    return (
      <span className="ag-status">
        <span className="mini-ring" aria-hidden /> Lecture des sources…
      </span>
    );
  if (status === "queued")
    return (
      <span className="ag-status waiting">
        <span className="ag-wait-dot" aria-hidden /> En attente d'un agent libre
      </span>
    );
  if (status === "running")
    return (
      <span className="ag-status">
        <span className="mini-ring" aria-hidden /> {ENGINE_LABEL[run.engine]} travaille · <span className="ag-num">{duration((now - startedAt) / 1000)}</span>
      </span>
    );
  if (status === "error") return <span className="ag-status error">Erreur</span>;
  if (status === "cancelled") return <span className="ag-status muted">Annulée</span>;
  return (
    <span className="ag-status ok">
      <Check size={12} strokeWidth={2.5} aria-hidden /> Terminée{run.finishedAt ? ` en ${duration(run.finishedAt - (relaunchedAt.get(run.id) ?? run.createdAt))}` : ""}
    </span>
  );
}

/** Sources citées « (Source : titre) » reconnues dans la réponse. */
export function citedSources(text: string, scope: Scope, pages: PageMeta[]) {
  const names: string[] = [];
  for (const match of text.matchAll(/\(Sources?\s*:\s*([^)]+)\)/gi)) names.push(...match[1].split(/\s*;\s*/));
  const wanted = names.map((n) => normalize(n.trim())).filter(Boolean);
  const hit = (title: string) => wanted.some((w) => w.includes(normalize(title)) || normalize(title).includes(w));
  const out: { key: string; label: string; icon: JSX.Element; pageId: string | null }[] = [];
  for (const p of scope.pages) {
    const family = [p, ...(p.children ? subtree(p.id, pages).map((x) => ({ id: x.id, title: x.title, icon: x.icon })) : [])];
    for (const member of family)
      if (member.title && hit(member.title) && !out.some((o) => o.key === member.id))
        out.push({ key: member.id, label: member.title, icon: <PageGlyph page={member} folder={false} size={13} />, pageId: member.id });
  }
  for (const f of scope.files) if (hit(f.name)) out.push({ key: f.id, label: f.name, icon: <FileGlyph ext={f.ext} size={13} />, pageId: f.pageId });
  if (wanted.some((w) => w.startsWith("web"))) out.push({ key: "web", label: "Web", icon: <Globe size={13} aria-hidden />, pageId: null });
  return out;
}

/** Met les mentions de source en italique et rend les encadrés lisibles dans l'aperçu. */
export function displayMarkdown(text: string) {
  return summaryOnly(text)
    .replace(/<{1,3}E?D?I?T?$/, "")
    .replace(/\((Sources?\s*:[^)*]+)\)/gi, "*($1)*")
    .replace(
      /^>\s*\[!(\w+)\]\s*/gm,
      (_, kind: string) => `> ${{ definition: "📖", important: "🔥", attention: "⚠️", retenir: "✅", idee: "💡", question: "❓" }[normalize(kind)] ?? "💡"} `,
    );
}

export function quizMarkdown(raw: string) {
  try {
    const data = JSON.parse(raw) as QuizData;
    return [
      `### ${data.title}`,
      ...data.questions.map((q, i) => `${i + 1}. **${q.question}**\n   - ✓ ${q.choices[q.answer] ?? ""}\n   - *${q.explanation}*`),
    ].join("\n");
  } catch {
    return raw;
  }
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
}


export function setHooks(pages: PageMeta[], onPagesChanged: () => void) {
  hooks.pages = pages;
  hooks.onPagesChanged = onPagesChanged;
}

export function isLoaded() {
  return loaded;
}
