import "./agents.css";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type JSX, type KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  Ban,
  Check,
  ChevronRight,
  Copy,
  ExternalLink,
  FilePlus2,
  GitCompareArrows,
  Globe,
  Layers,
  ListChecks,
  ListTree,
  MessageSquareText,
  NotebookPen,
  PenLine,
  RotateCcw,
  Search,
  SearchCheck,
  Send,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { cancelJob, cleanMarkdown, currentEngine, ENGINE_LABEL, parseJsonReply, removeJob, startJob, useJobs, type Engine, type Job } from "./ai";
import { EngineSwitch } from "./AIMenu";
import { MiniMarkdown } from "./AIJobs";
import { call, type FileMeta, type PageMeta, type SearchHit } from "./bridge";
import { buildMarkdown, collectPages } from "./exportDoc";
import { FileGlyph, hasText, PageGlyph } from "./icons";
import { resultToBlocks } from "./importer";
import { RICH_FORMAT_GUIDE } from "./richMarkdown";

// ---------------------------------------------------------------------------
// Missions

type MissionId = "ask" | "compare" | "check" | "synth" | "reorg" | "sheet" | "quiz" | "free";

type Mission = {
  id: MissionId;
  label: string;
  hint: string;
  Icon: typeof Search;
  /** Nombre minimal de sources. */
  min: number;
  /** La consigne est obligatoire. */
  needsText: boolean;
  /** Ce que produit la mission. */
  output: "answer" | "page" | "quiz";
  emoji: string;
  placeholder: string;
  /** Début du titre d'une page créée à partir du résultat. */
  pageTitle: string;
};

const MISSIONS: Mission[] = [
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

const MISSION = Object.fromEntries(MISSIONS.map((m) => [m.id, m])) as Record<MissionId, Mission>;

const EXAMPLES: { text: string; mission: MissionId; consigne: string }[] = [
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

type RunStatus = "queued" | "running" | "done" | "error" | "cancelled";

type ScopePage = { id: string; title: string; icon: string; children: boolean };
type ScopeFile = { id: string; name: string; ext: string; pageId: string | null };

type Scope = {
  pages: ScopePage[];
  files: ScopeFile[];
  web?: boolean;
  chars?: number;
  truncated?: boolean;
  createdPageId?: string;
  createdTitle?: string;
  quiz?: { pageId: string; title: string; count: number };
};

type Run = {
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

const BUDGET = 150_000;

let runs: Run[] = [];
let loaded = false;
const runListeners = new Set<() => void>();
/** Mission → tâche de l'agent en cours. */
const active = new Map<string, string>();
/** Heure de relance (secondes), pour afficher la bonne durée. */
const relaunchedAt = new Map<string, number>();
/** Missions annulées pendant la préparation du contexte. */
const aborted = new Set<string>();
/** Dernières pages et rappel connus, pour finir une mission même si l'écran est fermé. */
const hooks: { pages: PageMeta[]; onPagesChanged(): void } = { pages: [], onPagesChanged: () => undefined };

function emit(next: Run[]) {
  runs = next;
  runListeners.forEach((l) => l());
}

function useRuns() {
  return useSyncExternalStore(
    (l) => {
      runListeners.add(l);
      return () => runListeners.delete(l);
    },
    () => runs,
  );
}

function patchRun(id: string, patch: Partial<Run>) {
  if (!runs.some((r) => r.id === id)) return;
  emit(runs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
}

function persist(id: string) {
  const run = runs.find((r) => r.id === id);
  if (run) void call("saveRun", { run }).catch(() => undefined);
}

function parseScope(raw: string): Scope {
  try {
    const scope = JSON.parse(raw || "{}");
    return { pages: scope.pages ?? [], files: scope.files ?? [], ...scope };
  } catch {
    return { pages: [], files: [] };
  }
}

async function loadRuns() {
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

type Source = { title: string; text: string };

const textCache = new Map<string, string>();

function subtree(id: string, pages: PageMeta[]): PageMeta[] {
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

function pageKey(p: ScopePage, pages: PageMeta[]) {
  const all = [pages.find((x) => x.id === p.id), ...(p.children ? subtree(p.id, pages) : [])];
  const stamp = Math.max(0, ...all.map((x) => x?.updatedAt ?? 0));
  return `p:${p.id}:${p.children ? 1 : 0}:${stamp}`;
}

/** Retire les images (souvent en base64) qui gonfleraient le texte pour rien. */
const stripImages = (md: string) =>
  md
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "[image]")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

async function pageText(p: ScopePage, pages: PageMeta[]) {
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

async function fileText(f: ScopeFile) {
  const key = `f:${f.id}`;
  const cached = textCache.get(key);
  if (cached !== undefined) return cached;
  const text = ((await call<string | null>("fileText", { id: f.id }).catch(() => null)) ?? "").trim();
  textCache.set(key, text);
  return text;
}

/** Page déjà lue avec les sous-pages d'une autre page choisie. */
function coveredBy(id: string, scope: { pages: ScopePage[] }, pages: PageMeta[]) {
  return scope.pages.find((p) => p.children && p.id !== id && subtree(p.id, pages).some((x) => x.id === id)) ?? null;
}

async function loadSources(scope: Scope, pages: PageMeta[]): Promise<Source[]> {
  const kept = scope.pages.filter((p) => !coveredBy(p.id, scope, pages));
  const fromPages = await Promise.all(
    kept.map(async (p) => ({ title: pages.find((x) => x.id === p.id)?.title || p.title || "Sans titre", text: await pageText(p, pages) })),
  );
  const fromFiles = await Promise.all(scope.files.map(async (f) => ({ title: f.name, text: await fileText(f) })));
  return [...fromPages, ...fromFiles];
}

/** Partage équitable du budget : les petites sources passent entières, les grandes se partagent le reste. */
function allot(sizes: number[], budget: number) {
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
function shrink(text: string, max: number) {
  if (text.length <= max) return text;
  let cut = text.lastIndexOf("\n\n", max);
  if (cut < max * 0.8) cut = text.lastIndexOf(". ", max) + 1;
  if (cut < max * 0.8) cut = max;
  return `${text.slice(0, cut).trimEnd()}\n\n[… tronqué : ${(text.length - cut).toLocaleString("fr-FR")} caractères non transmis]`;
}

function fitSources(sources: Source[]) {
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

const ONLY_MARKDOWN = "Réponds UNIQUEMENT avec le Markdown de la page, sans texte autour et sans bloc de code qui entoure toute la réponse.";

const MISSION_PROMPTS: Record<MissionId, string> = {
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

function systemPrompt(hasSources: boolean, web: boolean) {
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
    "- Tu ne modifies aucun fichier et tu n'exécutes aucune commande : tu réponds seulement par du texte.",
    "- Écris en français, tutoie l'étudiant, phrases courtes et claires. Pas d'introduction ni de formule de politesse : commence directement.",
  ];
  return rules.filter(Boolean).join("\n");
}

function buildPrompt(run: Run, sources: Source[], previous: Run[], web: boolean) {
  const parts: string[] = [];
  if (sources.length) {
    parts.push(`Sources fournies (${sources.length}) : ${sources.map((s) => `« ${s.title} »`).join(", ")}.`);
    parts.push(sources.map((s) => `<<<SOURCE: ${s.title}>>>\n${s.text || "(source vide ou illisible)"}\n<<<FIN SOURCE>>>`).join("\n\n"));
  }
  if (previous.length) {
    // Les échanges précédents du fil, du plus ancien au plus récent, raccourcis.
    const recent = previous.slice(-5).map((r) => `Question : ${r.prompt.slice(0, 600)}\nRéponse : ${shrink(r.result, 1800)}`);
    parts.push(`Échanges précédents dans ce fil, du plus ancien au plus récent :\n\n${recent.join("\n\n---\n\n")}`);
  }
  parts.push(MISSION_PROMPTS[run.kind]);
  const label = run.kind === "ask" ? (previous.length ? "Question de suivi" : "Question") : run.kind === "free" ? "Consigne" : "Précision de l'étudiant";
  if (run.prompt.trim()) parts.push(`${label} : ${run.prompt.trim()}`);
  return { system: systemPrompt(sources.length > 0, web), prompt: parts.join("\n\n") };
}

// ---------------------------------------------------------------------------
// Lancement et suivi

const firstPageId = (scope: Scope) => scope.pages[0]?.id ?? null;

/** Sépare le titre « # … » du reste du Markdown. */
function splitTitle(md: string, fallback: string) {
  const match = md.match(/^\s*#\s+(.+)\n?/);
  if (!match) return { title: fallback, body: md };
  return { title: match[1].replace(/[*_`]/g, "").trim().slice(0, 120) || fallback, body: md.slice(match[0].length).trim() };
}

function pageFallbackTitle(run: Run, scope: Scope) {
  const mission = MISSION[run.kind];
  if (run.kind === "ask" || run.kind === "free") return run.title || mission.pageTitle;
  const first = scope.pages[0]?.title || scope.files[0]?.name || "";
  return first ? `${mission.pageTitle} — ${first}` : mission.pageTitle;
}

async function createPageFrom(markdown: string, fallbackTitle: string, emoji: string, scope: Scope) {
  const { title, body } = splitTitle(markdown, fallbackTitle);
  const blocks = resultToBlocks({ name: title, kind: "markdown", text: body });
  const page = await call<{ id: string }>("createPage", { parentId: firstPageId(scope), title, icon: emoji, content: JSON.stringify(blocks) });
  hooks.onPagesChanged();
  return { id: page.id, title };
}

type QuizData = { title: string; questions: { question: string; choices: string[]; answer: number; explanation: string }[] };

/** Traite la réponse : page créée, quiz enregistré, ou simple texte. */
async function finish(run: Run, text: string): Promise<Partial<Run>> {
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

async function execute(id: string) {
  const run = runs.find((r) => r.id === id);
  if (!run) return;
  aborted.delete(id);
  const scope = parseScope(run.scope);
  try {
    const all = await loadSources(scope, hooks.pages);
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
    const extra = await finish(current, text);
    patchRun(id, { status: "done", error: "", ...extra, finishedAt: Date.now() / 1000 });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message === "Annulé.") patchRun(id, { status: "cancelled", error: "", finishedAt: Date.now() / 1000 });
    else patchRun(id, { status: "error", error: message || "Erreur inconnue.", finishedAt: Date.now() / 1000 });
  }
  persist(id);
}

function createRun(kind: MissionId, prompt: string, scope: Scope, thread?: string) {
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

function relaunch(id: string, engine: Engine = currentEngine()) {
  if (active.has(id)) return;
  relaunchedAt.set(id, Date.now() / 1000);
  patchRun(id, { status: "queued", result: "", error: "", engine, finishedAt: null });
  persist(id);
  void execute(id);
}

function cancelRun(id: string) {
  const jobId = active.get(id);
  if (jobId) cancelJob(jobId);
  else {
    aborted.add(id);
    patchRun(id, { status: "cancelled", finishedAt: Date.now() / 1000 });
    persist(id);
  }
}

async function deleteThread(thread: string) {
  const ok = await call<boolean>("confirm", {
    title: "Supprimer cette mission de l'historique ?",
    message: "Les pages et quiz déjà créés restent en place.",
    action: "Supprimer",
  });
  if (!ok) return false;
  runs.filter((r) => r.thread === thread && r.status === "queued").forEach((r) => cancelRun(r.id));
  emit(runs.filter((r) => r.thread !== thread));
  await call("deleteRun", { id: thread }).catch(() => undefined);
  return true;
}

// ---------------------------------------------------------------------------
// Petits utilitaires d'affichage

const normalize = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const formatChars = (n: number) => n.toLocaleString("fr-FR");

function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [active]);
  return now;
}

function duration(seconds: number) {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} s`;
  return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
}

function since(seconds: number, now: number) {
  const diff = now / 1000 - seconds;
  if (diff < 60) return "à l'instant";
  if (diff < 3600) return `il y a ${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `il y a ${Math.floor(diff / 3600)} h`;
  if (diff < 2 * 86400) return "hier";
  return new Date(seconds * 1000).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
}

type LiveStatus = "preparing" | "queued" | "running" | "done" | "error" | "cancelled";

function liveStatus(run: Run, jobs: Job[]): { status: LiveStatus; startedAt: number } {
  if (run.status !== "queued" && run.status !== "running") return { status: run.status, startedAt: run.createdAt * 1000 };
  const jobId = active.get(run.id);
  const job = jobId ? jobs.find((j) => j.id === jobId) : undefined;
  if (!job) return { status: "preparing", startedAt: run.createdAt * 1000 };
  return { status: job.status === "queued" ? "queued" : "running", startedAt: job.startedAt };
}

const isBusy = (s: LiveStatus) => s === "preparing" || s === "queued" || s === "running";

function StatusLine({ run, jobs, now }: { run: Run; jobs: Job[]; now: number }) {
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
function citedSources(text: string, scope: Scope, pages: PageMeta[]) {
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
function displayMarkdown(text: string) {
  return text
    .replace(/\((Sources?\s*:[^)*]+)\)/gi, "*($1)*")
    .replace(
      /^>\s*\[!(\w+)\]\s*/gm,
      (_, kind: string) => `> ${{ definition: "📖", important: "🔥", attention: "⚠️", retenir: "✅", idee: "💡", question: "❓" }[normalize(kind)] ?? "💡"} `,
    );
}

function quizMarkdown(raw: string) {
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

async function copyText(text: string) {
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

// ---------------------------------------------------------------------------
// Écran

export function AgentsView(props: { pages: PageMeta[]; currentPageId: string | null; onOpenPage(id: string): void; onPagesChanged(): void }): JSX.Element {
  const { pages, currentPageId, onOpenPage } = props;
  hooks.pages = pages;
  hooks.onPagesChanged = props.onPagesChanged;

  const allRuns = useRuns();
  const jobs = useJobs();
  const [selected, setSelected] = useState<string | null>(null);

  // Contexte
  const [chosen, setChosen] = useState<Map<string, boolean>>(() => new Map(currentPageId ? [[currentPageId, false]] : []));
  const [chosenFiles, setChosenFiles] = useState<Map<string, ScopeFile>>(new Map());
  const [mission, setMission] = useState<MissionId>("ask");
  const [consigne, setConsigne] = useState("");
  const [web, setWeb] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!loaded) void loadRuns();
  }, []);

  // Les pages peuvent arriver après le premier rendu : on garde la page ouverte présélectionnée.
  const touched = useRef(false);
  useEffect(() => {
    if (touched.current || !currentPageId) return;
    if (!chosen.has(currentPageId) && pages.some((p) => p.id === currentPageId)) setChosen(new Map([[currentPageId, false]]));
  }, [pages, currentPageId]);

  // Une page supprimée disparaît du contexte.
  const scopePages: ScopePage[] = useMemo(
    () =>
      [...chosen]
        .map(([id, children]) => {
          const p = pages.find((x) => x.id === id);
          return p ? { id, title: p.title || "Sans titre", icon: p.icon, children } : null;
        })
        .filter((p): p is ScopePage => Boolean(p)),
    [chosen, pages],
  );

  const threads = useMemo(() => {
    const groups = new Map<string, Run[]>();
    for (const run of allRuns) groups.set(run.thread, [...(groups.get(run.thread) ?? []), run]);
    return [...groups.values()]
      .map((list) => list.sort((a, b) => a.createdAt - b.createdAt))
      .sort((a, b) => b[b.length - 1].createdAt - a[a.length - 1].createdAt);
  }, [allRuns]);

  const elsewhere = jobs.filter((j) => j.kind === "block" || j.kind === "page");
  const anyBusy = allRuns.some((r) => r.status === "queued") || elsewhere.some((j) => j.status === "running" || j.status === "queued");
  const now = useNow(anyBusy);

  const openThread = selected ? (threads.find((t) => t[0].thread === selected) ?? null) : null;

  const updateChosen = (fn: (next: Map<string, boolean>) => void) => {
    touched.current = true;
    setChosen((prev) => {
      const next = new Map(prev);
      fn(next);
      return next;
    });
  };

  const launch = (override?: { mission: MissionId; consigne: string }) => {
    const m = MISSION[override?.mission ?? mission];
    const text = (override?.consigne ?? consigne).trim();
    const count = scopePages.length + chosenFiles.size;
    if ((m.needsText && !text) || count < m.min) return;
    const scope: Scope = { pages: scopePages, files: [...chosenFiles.values()], web: (m.id === "ask" || m.id === "free") && web };
    const run = createRun(m.id, text, scope);
    setSelected(run.thread);
    setConsigne("");
  };

  return (
    <div className="ag-shell">
      <div className="ag">
        <Composer
          pages={pages}
          currentPageId={currentPageId}
          chosen={chosen}
          scopePages={scopePages}
          updateChosen={updateChosen}
          chosenFiles={chosenFiles}
          setChosenFiles={setChosenFiles}
          mission={mission}
          setMission={setMission}
          consigne={consigne}
          setConsigne={setConsigne}
          web={web}
          setWeb={setWeb}
          textRef={textRef}
          onLaunch={() => launch()}
        />
        <History
          threads={threads}
          jobs={jobs}
          elsewhere={elsewhere}
          pages={pages}
          now={now}
          selected={selected}
          onSelect={setSelected}
          onOpenPage={onOpenPage}
        />
        <section
          className="ag-detail"
          aria-label="Résultat"
          onKeyDown={(e) => {
            if (e.key === "Escape" && !(e.target instanceof HTMLTextAreaElement)) {
              e.preventDefault();
              setSelected(null);
            }
          }}
        >
          {openThread ? (
            <ThreadView
              key={openThread[0].thread}
              runs={openThread}
              jobs={jobs}
              pages={pages}
              now={now}
              onOpenPage={onOpenPage}
              onDeleted={() => setSelected(null)}
            />
          ) : (
            <EmptyDetail
              hasRuns={threads.length > 0}
              onExample={(ex) => {
                setMission(ex.mission);
                setConsigne(ex.consigne);
                window.setTimeout(() => textRef.current?.focus(), 0);
              }}
            />
          )}
        </section>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Compositeur

function Composer(props: {
  pages: PageMeta[];
  currentPageId: string | null;
  chosen: Map<string, boolean>;
  scopePages: ScopePage[];
  updateChosen(fn: (next: Map<string, boolean>) => void): void;
  chosenFiles: Map<string, ScopeFile>;
  setChosenFiles(fn: (prev: Map<string, ScopeFile>) => Map<string, ScopeFile>): void;
  mission: MissionId;
  setMission(m: MissionId): void;
  consigne: string;
  setConsigne(s: string): void;
  web: boolean;
  setWeb(v: boolean): void;
  textRef: React.RefObject<HTMLTextAreaElement | null>;
  onLaunch(): void;
}) {
  const { pages, chosen, scopePages, chosenFiles, mission } = props;
  const m = MISSION[mission];
  const count = scopePages.length + chosenFiles.size;

  // Taille du contexte, calculée en arrière-plan (textes gardés en cache).
  const [sizes, setSizes] = useState<Map<string, number>>(new Map());
  useEffect(() => {
    let alive = true;
    const t = window.setTimeout(async () => {
      const next = new Map<string, number>();
      await Promise.all([
        ...scopePages.map(async (p) => next.set(`p:${p.id}`, coveredBy(p.id, { pages: scopePages }, pages) ? 0 : (await pageText(p, pages)).length)),
        ...[...chosenFiles.values()].map(async (f) => next.set(`f:${f.id}`, (await fileText(f)).length)),
      ]);
      if (alive) setSizes(next);
    }, 200);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [scopePages, chosenFiles, pages]);
  const keys = [...scopePages.map((p) => `p:${p.id}`), ...[...chosenFiles.keys()].map((id) => `f:${id}`)];
  const total = keys.every((k) => sizes.has(k)) ? keys.reduce((n, k) => n + (sizes.get(k) ?? 0), 0) : null;

  const blocker =
    m.min > count
      ? m.min === 2
        ? "Choisis au moins deux sources à comparer."
        : "Choisis au moins une page ou un document."
      : m.needsText && !props.consigne.trim()
        ? m.id === "ask"
          ? "Écris ta question."
          : "Écris ta consigne."
        : null;

  return (
    <section
      className="ag-compose"
      aria-label="Nouvelle mission"
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          props.onLaunch();
        }
      }}
    >
      <div className="ag-compose-body">
        <header className="ag-head">
          <h1 className="ag-title">
            <Sparkles size={18} className="ag-title-icon" aria-hidden /> Agents
          </h1>
          <p className="ag-sub">
            Confie un travail sur plusieurs pages et documents. L'agent lit, puis répond ou crée une nouvelle page. Rien d'existant n'est modifié.
          </p>
        </header>

        <div className="ag-step">
          <h2 className="ag-label">
            <span className="ag-step-num">1</span> Contexte
          </h2>
          <ContextPicker {...props} />
          <SourceList
            pages={pages}
            scopePages={scopePages}
            chosen={chosen}
            updateChosen={props.updateChosen}
            chosenFiles={chosenFiles}
            setChosenFiles={props.setChosenFiles}
            sizes={sizes}
          />
          <SizeMeter total={total} count={count} />
        </div>

        <div className="ag-step">
          <h2 className="ag-label" id="ag-mission-label">
            <span className="ag-step-num">2</span> Mission
          </h2>
          <div className="ag-missions" role="radiogroup" aria-labelledby="ag-mission-label">
            {MISSIONS.map((item) => (
              <button
                key={item.id}
                role="radio"
                aria-checked={item.id === mission}
                aria-label={`${item.label} : ${item.hint}`}
                className={`ag-mission${item.id === mission ? " on" : ""}`}
                onClick={() => props.setMission(item.id)}
              >
                <item.Icon size={16} strokeWidth={1.9} className="ag-mission-icon" aria-hidden />
                <span className="ag-mission-text">
                  <span className="ag-mission-label">{item.label}</span>
                  <span className="ag-mission-hint">{item.hint}</span>
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="ag-step">
          <h2 className="ag-label">
            <span className="ag-step-num">3</span> {m.id === "ask" ? "Question" : "Consigne"}
          </h2>
          <textarea
            ref={props.textRef}
            className="ag-textarea"
            value={props.consigne}
            placeholder={m.placeholder}
            rows={4}
            aria-label={m.id === "ask" ? "Question" : "Consigne"}
            onChange={(e) => props.setConsigne(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.currentTarget.blur();
              }
            }}
          />
          {(m.id === "ask" || m.id === "free") && (
            <label className="ag-option">
              <input type="checkbox" checked={props.web} onChange={(e) => props.setWeb(e.target.checked)} />
              <Globe size={13} aria-hidden /> Autoriser la recherche web
            </label>
          )}
          {m.output === "page" && (
            <p className="ag-note">Le résultat devient une nouvelle page{scopePages[0] ? ` sous « ${scopePages[0].title} »` : " à la racine"}.</p>
          )}
          {m.output === "quiz" && (
            <p className="ag-note">
              Le quiz sera rangé sur{" "}
              {scopePages[0] ? `« ${scopePages[0].title} »` : chosenFiles.size ? "la page du premier document" : "la première page choisie"}.
            </p>
          )}
        </div>
      </div>

      <footer className="ag-compose-foot">
        {blocker && (
          <p className="ag-blocker" id="ag-blocker">
            {blocker}
          </p>
        )}
        <div className="ag-foot-row">
          <EngineSwitch compact />
          <button className="primary ag-go" disabled={Boolean(blocker)} onClick={props.onLaunch} aria-describedby={blocker ? "ag-blocker" : undefined}>
            Lancer <kbd>⌘↵</kbd>
          </button>
        </div>
      </footer>
    </section>
  );
}

function ContextPicker(props: {
  pages: PageMeta[];
  currentPageId: string | null;
  chosen: Map<string, boolean>;
  updateChosen(fn: (next: Map<string, boolean>) => void): void;
  chosenFiles: Map<string, ScopeFile>;
  setChosenFiles(fn: (prev: Map<string, ScopeFile>) => Map<string, ScopeFile>): void;
}) {
  const { pages, chosen, currentPageId } = props;
  const [query, setQuery] = useState("");
  const [fileHits, setFileHits] = useState<SearchHit[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    // On déplie le chemin de la page ouverte.
    const open = new Set<string>();
    let p = pages.find((x) => x.id === currentPageId);
    while (p?.parentId) {
      open.add(p.parentId);
      p = pages.find((x) => x.id === p!.parentId);
    }
    return open;
  });
  const listRef = useRef<HTMLDivElement>(null);

  const childrenOf = useMemo(() => {
    const map = new Map<string | null, PageMeta[]>();
    for (const p of pages) map.set(p.parentId, [...(map.get(p.parentId) ?? []), p]);
    map.forEach((list) => list.sort((a, b) => a.sort - b.sort));
    return map;
  }, [pages]);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return setFileHits([]);
    const t = window.setTimeout(
      () =>
        void call<SearchHit[]>("search", { query: q })
          .then((hits) => setFileHits((hits ?? []).filter((h) => h.kind === "file" && hasText(h.ext ?? "")).slice(0, 8)))
          .catch(() => setFileHits([])),
      150,
    );
    return () => window.clearTimeout(t);
  }, [query]);

  const rows = useMemo(() => {
    const q = normalize(query.trim());
    if (q) {
      return pages
        .filter((p) => normalize(p.title || "Sans titre").includes(q))
        .slice(0, 60)
        .map((p) => ({ page: p, depth: 0, parent: pages.find((x) => x.id === p.parentId)?.title ?? "" }));
    }
    const out: { page: PageMeta; depth: number; parent: string }[] = [];
    const walk = (parentId: string | null, depth: number) =>
      (childrenOf.get(parentId) ?? []).forEach((p) => {
        out.push({ page: p, depth, parent: "" });
        if (expanded.has(p.id)) walk(p.id, depth + 1);
      });
    walk(null, 0);
    return out;
  }, [pages, query, expanded, childrenOf]);

  const toggle = (id: string) =>
    props.updateChosen((next) => {
      if (next.has(id)) next.delete(id);
      else next.set(id, false);
    });

  const setOpen = (id: string, open: boolean) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });

  const moveFocus = (e: ReactKeyboardEvent, delta: number) => {
    const boxes = [...(listRef.current?.querySelectorAll<HTMLInputElement>("input[type=checkbox]") ?? [])];
    const i = boxes.indexOf(e.target as HTMLInputElement);
    if (i < 0) return;
    e.preventDefault();
    boxes[Math.max(0, Math.min(boxes.length - 1, i + delta))]?.focus();
  };

  const showCurrent = currentPageId && !chosen.has(currentPageId) && pages.some((p) => p.id === currentPageId);

  return (
    <div className="ag-picker">
      <div className="ag-search">
        <Search size={14} aria-hidden />
        <input
          value={query}
          placeholder="Chercher une page ou un document…"
          aria-label="Chercher une page ou un document"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && query) {
              e.preventDefault();
              e.stopPropagation();
              setQuery("");
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              listRef.current?.querySelector<HTMLInputElement>("input[type=checkbox]")?.focus();
            }
          }}
        />
        {showCurrent && (
          <button className="ag-chip-button" onClick={() => toggle(currentPageId!)} title="Ajouter la page ouverte">
            + Page ouverte
          </button>
        )}
      </div>
      <div className="ag-tree" ref={listRef} role="group" aria-label="Pages">
        {rows.length === 0 && fileHits.length === 0 && (
          <div className="ag-tree-empty">{query ? "Aucune page ne correspond." : "Aucune page pour l'instant."}</div>
        )}
        {rows.map(({ page, depth, parent }) => {
          const kids = (childrenOf.get(page.id) ?? []).length > 0;
          const checked = chosen.has(page.id);
          return (
            <div key={page.id} className={`ag-row${checked ? " checked" : ""}`} style={{ paddingLeft: 4 + depth * 14 }}>
              {kids && !query ? (
                <button
                  className={`ag-twisty${expanded.has(page.id) ? " open" : ""}`}
                  tabIndex={-1}
                  aria-label={expanded.has(page.id) ? "Replier" : "Déplier"}
                  onClick={() => setOpen(page.id, !expanded.has(page.id))}
                >
                  <ChevronRight size={12} aria-hidden />
                </button>
              ) : (
                <span className="ag-twisty-space" />
              )}
              <label className="ag-row-label">
                <input
                  type="checkbox"
                  checked={checked}
                  aria-label={page.title || "Sans titre"}
                  onChange={() => toggle(page.id)}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowDown") moveFocus(e, 1);
                    else if (e.key === "ArrowUp") moveFocus(e, -1);
                    else if (e.key === "ArrowRight" && kids && !query) setOpen(page.id, true);
                    else if (e.key === "ArrowLeft" && kids && !query) setOpen(page.id, false);
                  }}
                />
                <PageGlyph page={page} folder={page.view === "folder" || kids} size={15} />
                <span className="ellipsis">{page.title || "Sans titre"}</span>
                {parent && <span className="ag-row-parent ellipsis">{parent}</span>}
              </label>
              {checked && kids && (
                <button
                  className={`ag-sub-toggle${chosen.get(page.id) ? " on" : ""}`}
                  aria-pressed={Boolean(chosen.get(page.id))}
                  title="Inclure aussi toutes ses sous-pages"
                  onClick={() => props.updateChosen((next) => next.set(page.id, !next.get(page.id)))}
                >
                  + sous-pages
                </button>
              )}
            </div>
          );
        })}
        {fileHits.length > 0 && (
          <>
            <div className="ag-tree-group">Documents</div>
            {fileHits.map((hit) => {
              const checked = props.chosenFiles.has(hit.id);
              return (
                <div key={hit.id} className={`ag-row${checked ? " checked" : ""}`} style={{ paddingLeft: 4 }}>
                  <span className="ag-twisty-space" />
                  <label className="ag-row-label">
                    <input
                      type="checkbox"
                      checked={checked}
                      aria-label={hit.title}
                      onKeyDown={(e) => {
                        if (e.key === "ArrowDown") moveFocus(e, 1);
                        else if (e.key === "ArrowUp") moveFocus(e, -1);
                      }}
                      onChange={() =>
                        props.setChosenFiles((prev) => {
                          const next = new Map(prev);
                          if (next.has(hit.id)) next.delete(hit.id);
                          else next.set(hit.id, { id: hit.id, name: hit.title, ext: hit.ext ?? "", pageId: hit.pageId ?? null });
                          return next;
                        })
                      }
                    />
                    <FileGlyph ext={hit.ext ?? ""} size={15} />
                    <span className="ellipsis">{hit.title}</span>
                  </label>
                </div>
              );
            })}
          </>
        )}
      </div>
    </div>
  );
}

function SourceList(props: {
  pages: PageMeta[];
  scopePages: ScopePage[];
  chosen: Map<string, boolean>;
  updateChosen(fn: (next: Map<string, boolean>) => void): void;
  chosenFiles: Map<string, ScopeFile>;
  setChosenFiles(fn: (prev: Map<string, ScopeFile>) => Map<string, ScopeFile>): void;
  sizes: Map<string, number>;
}) {
  const { pages, scopePages, chosenFiles, sizes } = props;

  // Documents rangés dans les pages choisies (et leurs sous-pages si demandé).
  const owners = useMemo(() => {
    const ids = new Set<string>();
    for (const p of scopePages) {
      ids.add(p.id);
      if (p.children) subtree(p.id, pages).forEach((x) => ids.add(x.id));
    }
    return [...ids].filter((id) => pages.find((p) => p.id === id)?.fileCount !== 0);
  }, [scopePages, pages]);
  const [filesByPage, setFilesByPage] = useState<Record<string, FileMeta[]>>({});
  useEffect(() => {
    const missing = owners.filter((id) => !(id in filesByPage));
    if (!missing.length) return;
    let alive = true;
    void Promise.all(missing.map(async (id) => [id, (await call<FileMeta[] | null>("listFiles", { pageId: id }).catch(() => null)) ?? []] as const)).then(
      (entries) => {
        if (alive) setFilesByPage((prev) => ({ ...prev, ...Object.fromEntries(entries) }));
      },
    );
    return () => {
      alive = false;
    };
  }, [owners.join()]);

  const available = owners.flatMap((id) => filesByPage[id] ?? []);
  const extra = [...chosenFiles.values()].filter((f) => !available.some((a) => a.id === f.id));

  const toggleFile = (f: ScopeFile) =>
    props.setChosenFiles((prev) => {
      const next = new Map(prev);
      if (next.has(f.id)) next.delete(f.id);
      else next.set(f.id, f);
      return next;
    });

  const size = (key: string) => {
    const n = sizes.get(key);
    return n === undefined ? "…" : n === 0 ? "vide" : `${formatChars(n)} car.`;
  };

  if (!scopePages.length && !chosenFiles.size && !available.length)
    return <p className="ag-hint">Coche les pages à confier à l'agent. Les PDF et documents Word rangés dedans apparaîtront ici.</p>;

  return (
    <div className="ag-sources">
      {scopePages.map((p) => {
        const parent = coveredBy(p.id, { pages: scopePages }, pages);
        return (
          <div key={p.id} className="ag-source">
            <PageGlyph page={p} folder={false} size={14} />
            <span className="ellipsis ag-source-title">
              {p.title}
              {p.children && <span className="ag-source-tag"> + sous-pages</span>}
            </span>
            <span className="ag-source-size" title={parent ? `Déjà lue avec « ${parent.title} »` : undefined}>
              {parent ? "incluse" : size(`p:${p.id}`)}
            </span>
            <button className="ag-x" aria-label={`Retirer ${p.title}`} onClick={() => props.updateChosen((next) => next.delete(p.id))}>
              <X size={12} aria-hidden />
            </button>
          </div>
        );
      })}
      {[...available.map((f) => ({ id: f.id, name: f.name, ext: f.ext, pageId: f.pageId })), ...extra].map((f) => {
        const readable = hasText(f.ext);
        const checked = chosenFiles.has(f.id);
        return (
          <label
            key={f.id}
            className={`ag-source file${checked ? "" : " off"}${readable ? "" : " unreadable"}`}
            title={readable ? "" : "Pas de texte lisible dans ce type de fichier"}
          >
            <input type="checkbox" checked={checked} disabled={!readable} aria-label={f.name} onChange={() => toggleFile(f)} />
            <FileGlyph ext={f.ext} size={14} />
            <span className="ellipsis ag-source-title">{f.name}</span>
            <span className="ag-source-size">{checked ? size(`f:${f.id}`) : readable ? "" : "illisible"}</span>
          </label>
        );
      })}
    </div>
  );
}

function SizeMeter({ total, count }: { total: number | null; count: number }) {
  if (!count) return null;
  const over = total !== null && total > BUDGET;
  const ratio = total === null ? 0 : Math.min(1, total / BUDGET);
  return (
    <div className={`ag-meter${over ? " over" : ""}`} aria-live="polite">
      <div className="ag-meter-bar">
        <span style={{ width: `${Math.max(2, ratio * 100)}%` }} />
      </div>
      <div className="ag-meter-text">
        {total === null ? (
          "Calcul de la taille…"
        ) : (
          <>
            <span className="ag-num">{formatChars(total)}</span> caractères · {count} source{count > 1 ? "s" : ""}
          </>
        )}
      </div>
      {over && (
        <p className="ag-warn">
          C'est beaucoup : au-delà de 150 000 caractères, chaque source est raccourcie proprement (environ {Math.round((BUDGET / total!) * 100)} % transmis).
          Retire une source pour que l'agent lise tout.
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Historique

function History(props: {
  threads: Run[][];
  jobs: Job[];
  elsewhere: Job[];
  pages: PageMeta[];
  now: number;
  selected: string | null;
  onSelect(id: string | null): void;
  onOpenPage(id: string): void;
}) {
  const { threads, jobs, now, selected } = props;
  const busy = threads.filter((t) => t.some((r) => r.status === "queued")).length;

  return (
    <section className="ag-list" aria-label="Missions">
      <div className="ag-list-head">
        <h2 className="ag-label">Missions</h2>
        {busy > 0 && <span className="ag-busy">{busy} en cours</span>}
      </div>

      {props.elsewhere.length > 0 && (
        <div className="ag-elsewhere">
          <div className="ag-group-title">En cours ailleurs</div>
          {props.elsewhere.map((job) => {
            const page = props.pages.find((p) => p.id === job.pageId);
            const working = job.status === "running" || job.status === "queued";
            return (
              <div key={job.id} className={`ag-other engine-${job.engine}`}>
                {working ? (
                  <span className={`mini-ring${job.status === "queued" ? " ag-ring-wait" : ""}`} aria-hidden />
                ) : (
                  <span className={`ag-dot ${job.status}`} aria-hidden />
                )}
                <div className="ag-other-main">
                  <div className="ellipsis ag-other-label">{job.label}</div>
                  <div className="ag-other-meta">
                    {page ? (
                      <button className="ag-link ellipsis" onClick={() => props.onOpenPage(page.id)}>
                        {page.title || "Sans titre"}
                      </button>
                    ) : (
                      <span>Page fermée</span>
                    )}
                    <span className="ag-num">
                      {job.status === "queued"
                        ? "en attente"
                        : job.status === "running"
                          ? duration((now - job.startedAt) / 1000)
                          : job.status === "done"
                            ? "à valider"
                            : "erreur"}
                    </span>
                  </div>
                </div>
                {working && (
                  <button className="icon-button ag-mini-button" aria-label="Annuler" title="Annuler" onClick={() => cancelJob(job.id)}>
                    <X size={13} aria-hidden />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {threads.length === 0 ? (
        <p className="ag-list-empty">Tes missions apparaîtront ici, avec leur état et leur résultat.</p>
      ) : (
        <div className="ag-items" role="list">
          {threads.map((thread, index) => {
            const root = thread[0];
            const last = thread[thread.length - 1];
            const live = liveStatus(last, jobs).status;
            const M = MISSION[root.kind] ?? MISSION.free;
            return (
              <div key={root.thread} role="listitem" className={`ag-item${selected === root.thread ? " on" : ""} engine-${last.engine}`}>
                <button
                  className="ag-item-main"
                  aria-current={selected === root.thread}
                  onClick={() => props.onSelect(root.thread)}
                  onKeyDown={(e) => {
                    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
                    e.preventDefault();
                    const next = threads[index + (e.key === "ArrowDown" ? 1 : -1)];
                    if (!next) return;
                    props.onSelect(next[0].thread);
                    const items = (e.currentTarget.closest(".ag-items")?.querySelectorAll<HTMLButtonElement>(".ag-item-main") ??
                      []) as NodeListOf<HTMLButtonElement>;
                    items[index + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
                  }}
                >
                  <span className="ag-item-icon">
                    {isBusy(live) ? (
                      <span className={`mini-ring${live === "queued" ? " ag-ring-wait" : ""}`} aria-hidden />
                    ) : (
                      <M.Icon size={14} strokeWidth={1.9} aria-hidden />
                    )}
                  </span>
                  <span className="ag-item-text">
                    <span className="ag-item-title">{root.title || M.label}</span>
                    <span className={`ag-item-meta ${live}`}>
                      {live === "preparing"
                        ? "Lecture des sources…"
                        : live === "queued"
                          ? "En attente"
                          : live === "running"
                            ? `${ENGINE_LABEL[last.engine]} · ${duration((now - liveStatus(last, jobs).startedAt) / 1000)}`
                            : live === "error"
                              ? "Erreur"
                              : live === "cancelled"
                                ? "Annulée"
                                : `${M.label}${thread.length > 1 ? ` · ${thread.length} échanges` : ""} · ${since(last.finishedAt ?? last.createdAt, now)}`}
                    </span>
                  </span>
                </button>
                <div className="ag-item-actions">
                  {isBusy(live) ? (
                    <button className="icon-button ag-mini-button" aria-label="Annuler" title="Annuler" onClick={() => cancelRun(last.id)}>
                      <Ban size={13} aria-hidden />
                    </button>
                  ) : (
                    <button
                      className="icon-button ag-mini-button"
                      aria-label="Supprimer"
                      title="Supprimer de l'historique"
                      onClick={async () => {
                        if ((await deleteThread(root.thread)) && selected === root.thread) props.onSelect(null);
                      }}
                    >
                      <Trash2 size={13} aria-hidden />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Détail d'une mission ou d'un fil

function EmptyDetail({ hasRuns, onExample }: { hasRuns: boolean; onExample(ex: (typeof EXAMPLES)[number]): void }) {
  return (
    <div className="ag-empty">
      <div className="ag-empty-mark" aria-hidden>
        <Sparkles size={22} />
      </div>
      <h2>{hasRuns ? "Choisis une mission dans la liste" : "Confie un travail à un agent"}</h2>
      <p>
        Coche des pages et des documents, choisis une mission, puis lance. Claude ou Codex lisent tout et répondent en citant leurs sources. Compte de 10
        secondes à 2 minutes ; tu peux lancer plusieurs missions à la fois.
      </p>
      <div className="ag-examples">
        <div className="ag-group-title">Par exemple</div>
        {EXAMPLES.map((ex) => {
          const M = MISSION[ex.mission];
          return (
            <button key={ex.text} className="ag-example" onClick={() => onExample(ex)}>
              <M.Icon size={15} strokeWidth={1.9} aria-hidden />
              <span>{ex.text}</span>
              <span className="ag-example-tag">{M.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ScopeChips({ scope, pages, onOpenPage }: { scope: Scope; pages: PageMeta[]; onOpenPage(id: string): void }) {
  if (!scope.pages.length && !scope.files.length) return <span className="ag-chip muted">Sans source</span>;
  return (
    <>
      {scope.pages.map((p) => {
        const exists = pages.some((x) => x.id === p.id);
        return (
          <button key={p.id} className="ag-chip" disabled={!exists} onClick={() => onOpenPage(p.id)} title={exists ? "Ouvrir la page" : "Page supprimée"}>
            <PageGlyph page={p} folder={false} size={13} />
            <span className="ellipsis">{pages.find((x) => x.id === p.id)?.title || p.title}</span>
            {p.children && <span className="ag-chip-tag">+ sous-pages</span>}
          </button>
        );
      })}
      {scope.files.map((f) => (
        <span key={f.id} className="ag-chip">
          <FileGlyph ext={f.ext} size={13} />
          <span className="ellipsis">{f.name}</span>
        </span>
      ))}
    </>
  );
}

function ThreadView(props: { runs: Run[]; jobs: Job[]; pages: PageMeta[]; now: number; onOpenPage(id: string): void; onDeleted(): void }) {
  const { runs: thread, jobs, pages, now, onOpenPage } = props;
  const root = thread[0];
  const scope = parseScope(root.scope);
  const M = MISSION[root.kind] ?? MISSION.free;
  const isThread = root.kind === "ask";
  const busy = thread.some((r) => isBusy(liveStatus(r, jobs).status));
  const [follow, setFollow] = useState("");
  const [followWeb, setFollowWeb] = useState(Boolean(scope.web));
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isThread) endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [thread.length, isThread]);

  const ask = () => {
    const text = follow.trim();
    if (!text) return;
    createRun("ask", text, { pages: scope.pages, files: scope.files, web: followWeb }, root.thread);
    setFollow("");
  };

  return (
    <div className="ag-thread">
      <header className="ag-thread-head">
        <div className="ag-kind">
          <M.Icon size={13} strokeWidth={2} aria-hidden /> {M.label}
        </div>
        <h2 className="ag-thread-title">{root.title || M.label}</h2>
        <div className="ag-chips">
          <ScopeChips scope={scope} pages={pages} onOpenPage={onOpenPage} />
          {scope.chars !== undefined && (
            <span className={`ag-chip muted${scope.truncated ? " warn" : ""}`}>
              {formatChars(scope.chars)} car.{scope.truncated ? " · raccourci" : ""}
            </span>
          )}
          {thread.some((r) => parseScope(r.scope).web) && (
            <span className="ag-chip muted">
              <Globe size={12} aria-hidden /> Web
            </span>
          )}
        </div>
      </header>

      {thread.map((run) => (
        <Exchange key={run.id} run={run} showQuestion={isThread || Boolean(run.prompt)} jobs={jobs} pages={pages} now={now} onOpenPage={onOpenPage} />
      ))}
      <div ref={endRef} className="ag-thread-end" />

      {isThread && (
        <div className="ag-follow">
          <textarea
            className="ag-follow-input"
            rows={1}
            value={follow}
            placeholder={busy ? "Tu peux déjà préparer ta question suivante…" : "Pose une question de suivi…"}
            aria-label="Question de suivi"
            onChange={(e) => setFollow(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                ask();
              } else if (e.key === "Escape") {
                e.preventDefault();
                if (follow) setFollow("");
                else e.currentTarget.blur();
              }
            }}
          />
          <button
            className={`icon-button ag-web-toggle${followWeb ? " on" : ""}`}
            aria-pressed={followWeb}
            aria-label="Recherche web"
            title={followWeb ? "Recherche web autorisée" : "Autoriser la recherche web"}
            onClick={() => setFollowWeb(!followWeb)}
          >
            <Globe size={15} aria-hidden />
          </button>
          <button className="primary ag-send" disabled={!follow.trim()} onClick={ask} aria-label="Envoyer la question" title="Envoyer (↵)">
            <Send size={14} aria-hidden />
          </button>
        </div>
      )}
    </div>
  );
}

function Exchange(props: { run: Run; showQuestion: boolean; jobs: Job[]; pages: PageMeta[]; now: number; onOpenPage(id: string): void }) {
  const { run, jobs, pages, now, onOpenPage } = props;
  const scope = parseScope(run.scope);
  const M = MISSION[run.kind] ?? MISSION.free;
  const live = liveStatus(run, jobs).status;
  const [copied, setCopied] = useState(false);
  const [creating, setCreating] = useState(false);
  const [note, setNote] = useState("");
  const other: Engine = run.engine === "claude" ? "codex" : "claude";
  const shown = M.output === "quiz" && run.status === "done" ? quizMarkdown(run.result) : run.result;
  const cited = useMemo(() => (run.status === "done" ? citedSources(run.result, scope, pages) : []), [run.result, run.status, run.scope, pages]);
  const created = scope.createdPageId && pages.some((p) => p.id === scope.createdPageId) ? scope.createdPageId : null;

  const makePage = async () => {
    setCreating(true);
    try {
      const page = await createPageFrom(run.result, pageFallbackTitle(run, scope), M.emoji, scope);
      patchRun(run.id, { scope: JSON.stringify({ ...scope, createdPageId: page.id, createdTitle: page.title }) });
      persist(run.id);
    } catch (error) {
      setNote(`La page n'a pas pu être créée : ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setCreating(false);
    }
  };

  return (
    <article className={`ag-exchange engine-${run.engine}`}>
      {props.showQuestion && run.prompt && (
        <div className="ag-question">
          <span className="ag-question-text">{run.prompt}</span>
        </div>
      )}
      <div className={`ag-answer ${live}`}>
        <div className="ag-answer-head">
          <span className={`ag-engine engine-${run.engine}`}>
            <span className="ag-engine-dot" aria-hidden />
            {ENGINE_LABEL[run.engine]}
          </span>
          <StatusLine run={run} jobs={jobs} now={now} />
        </div>

        {isBusy(live) && (
          <div className="ag-working">
            <div className="ag-skeleton" />
            <div className="ag-skeleton short" />
            <div className="ag-skeleton" />
          </div>
        )}

        {run.status === "error" && (
          <div className="ag-error" role="alert">
            <p>{run.error}</p>
            <div className="ag-actions">
              <button className="ag-action strong" onClick={() => relaunch(run.id, other)}>
                Essayer avec {ENGINE_LABEL[other]}
              </button>
              <button className="ag-action" onClick={() => relaunch(run.id, run.engine)}>
                <RotateCcw size={13} aria-hidden /> Relancer
              </button>
            </div>
          </div>
        )}

        {run.status === "cancelled" && (
          <div className="ag-actions">
            <button className="ag-action" onClick={() => relaunch(run.id)}>
              <RotateCcw size={13} aria-hidden /> Relancer
            </button>
          </div>
        )}

        {run.status === "done" && (
          <>
            {M.output === "quiz" && scope.quiz && (
              <div className="ag-banner">
                <ListChecks size={14} aria-hidden /> Quiz de {scope.quiz.count} questions rangé sur
                <button className="ag-link" onClick={() => onOpenPage(scope.quiz!.pageId)}>
                  « {pages.find((p) => p.id === scope.quiz!.pageId)?.title || "la page"} »
                </button>
              </div>
            )}
            {created && (
              <div className="ag-banner">
                <FilePlus2 size={14} aria-hidden /> Page créée :
                <button className="ag-link" onClick={() => onOpenPage(created)}>
                  {pages.find((p) => p.id === created)?.title || scope.createdTitle || "Ouvrir"}
                </button>
              </div>
            )}
            {run.error && <p className="ag-error-inline">{run.error}</p>}
            <div className="ag-result">
              <MiniMarkdown text={displayMarkdown(shown)} />
            </div>
            {cited.length > 0 && (
              <div className="ag-cited">
                <span className="ag-cited-label">Sources citées</span>
                {cited.map((c) =>
                  c.pageId ? (
                    <button key={c.key} className="ag-chip" onClick={() => onOpenPage(c.pageId!)}>
                      {c.icon}
                      <span className="ellipsis">{c.label}</span>
                    </button>
                  ) : (
                    <span key={c.key} className="ag-chip">
                      {c.icon}
                      <span className="ellipsis">{c.label}</span>
                    </span>
                  ),
                )}
              </div>
            )}
            <div className="ag-actions">
              {created ? (
                <button className="ag-action strong" onClick={() => onOpenPage(created)}>
                  <ExternalLink size={13} aria-hidden /> Ouvrir la page
                </button>
              ) : (
                M.output !== "quiz" && (
                  <button className="ag-action strong" disabled={creating} onClick={() => void makePage()}>
                    <FilePlus2 size={13} aria-hidden /> {creating ? "Création…" : "Créer une page"}
                  </button>
                )
              )}
              <button
                className="ag-action"
                onClick={async () => {
                  await copyText(M.output === "quiz" ? quizMarkdown(run.result) : run.result);
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1600);
                }}
              >
                {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />} {copied ? "Copié" : "Copier"}
              </button>
              <button className="ag-action" onClick={() => relaunch(run.id)} title={`Relancer avec ${ENGINE_LABEL[currentEngine()]}`}>
                <RotateCcw size={13} aria-hidden /> Relancer
              </button>
            </div>
            {note && <p className="ag-error-inline">{note}</p>}
          </>
        )}

        {isBusy(live) && (
          <div className="ag-actions">
            <button className="ag-action" onClick={() => cancelRun(run.id)}>
              <Ban size={13} aria-hidden /> Annuler
            </button>
          </div>
        )}
      </div>
    </article>
  );
}
