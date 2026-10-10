// Repère dans les notes ce qui ressemble à une échéance (contrôle, partiel, rendu, oral…) et ce que le prof
// signale pour l'examen. Tout est local et instantané : des règles prudentes, calées sur de vraies notes de cours,
// où « contrôle au fond », « règle d'examen » ou « jugement rendu » ne sont PAS des échéances, et où une année
// seule (« Porter, 1980 ») n'est jamais une date à venir.

export type DeadlineKind = "examen" | "partiel" | "controle" | "qcm" | "rendu" | "oral" | "preparer";

export type Detected = {
  /** Clé stable : la même phrase garde la même clé d'une analyse à l'autre. */
  key: string;
  pageId: string;
  pageTitle: string;
  kind: DeadlineKind;
  label: string;
  /** La phrase des notes, telle quelle. */
  sentence: string;
  /** Date trouvée (AAAA-MM-JJ), ou null : « date à renseigner ». */
  date: string | null;
  /** Indice quand la date reste floue : « janvier », « la semaine prochaine », « à chaque cours »… */
  hint: string | null;
  /** Échéance déjà passée (on ne la propose plus). */
  past: boolean;
};

export type ExamPoint = { key: string; pageId: string; pageTitle: string; sentence: string };

export type PageText = { id: string; parentId: string | null; title: string; plain: string; updatedAt?: number };

const LABEL: Record<DeadlineKind, string> = {
  examen: "Examen",
  partiel: "Partiel",
  controle: "Contrôle",
  qcm: "QCM",
  rendu: "Rendu",
  oral: "Oral",
  preparer: "À préparer",
};

const MONTHS = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"];
const WEEKDAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const DAY = 86400000;

export const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[’`]/g, "'");

// ---------------------------------------------------------------------------
// Ce qui désigne une épreuve ou un rendu (et pas un mot du cours)

const DET = "(?:le|la|les|un|une|du|des|au|aux|ce|cette|notre|nos|mon|ma|mes|ton|ta|tes|votre|vos|prochain|prochaine|petit|petite|premier|premiere|dernier|derniere|1er|2e|second)";

const KIND_RULES: { kind: DeadlineKind; re: RegExp }[] = [
  // « partiel » nom (pas l'adjectif : « capital public partiel »)
  { kind: "partiel", re: new RegExp(`\\b(?:${DET}\\s+|pour\\s+le\\s+|avant\\s+le\\s+|jusqu'au\\s+)partiels?\\b|\\bpartiels?\\s+(?:de|du|d'|le|en|blanc|final|aura|est|sera|porte|portera)\\b|^partiels?\\b`) },
  // « examen » comme épreuve : terminal, final, blanc, de fin…, « objectif examen », « l'examen aura lieu » ; pas « règle d'examen »
  {
    kind: "examen",
    re: /\bexam(?:en)?s?\s+(?:terminal|final|blanc|ecrit|oral|sur\s+table|de\s+fin|de\s+janvier|de\s+mai|de\s+juin|de\s+\d+\s*h|aura|est\s+prevu|sera|le\s+\d|en\s+(?:janvier|fevrier|mars|avril|mai|juin|decembre)|\((?:janvier|fevrier|mars|avril|mai|juin|decembre)|:\s*epreuve)|\bobjectif\s+exam(?:en)?\b|\b(?:l'|un\s+|le\s+prochain\s+|notre\s+|ton\s+|votre\s+)exam(?:en)?\s+(?:aura|sera|est\s+(?:le|prevu|fixe)|a\s+lieu|approche)/,
  },
  // « contrôle » comme épreuve (pas « contrôle au fond », « contrôle des honoraires »)
  {
    kind: "controle",
    re: new RegExp(
      `\\bcontroles?\\s+(?:de\\s+connaissances|surprise|sur\\s+table|ecrit|note|final|le\\s+\\d+|la\\s+semaine|lundi|mardi|mercredi|jeudi|vendredi|samedi|demain|aura|est\\s+prevu|sera)\\b|\\b(?:il\\s+y\\s+(?:a|aura)|on\\s+(?:a|aura))\\s+(?:un|une|le|des)\\s+(?:petit\\s+)?controles?\\b|\\b(?:${DET})\\s+controles?\\s+(?:le|en|du|demain|lundi|mardi|mercredi|jeudi|vendredi|la\\s+semaine)\\b`,
    ),
  },
  { kind: "qcm", re: /\b(?:qcm|interros?|interrogations?(?:\s+ecrite)?|ds|devoirs?\s+surveilles?|test\s+de\s+connaissances)\b/ },
  // Rendus : « à rendre », « rendu du dossier », « livrables hebdomadaires », « deadline le 12/10 »
  {
    kind: "rendu",
    re: /\ba\s+rendre\b|\brendus?\s+(?:du|de\s+la|de\s+l'|des|d'un|d'une|final|le\s+\d|pour|avant)\s*(?:dossier|projet|devoir|travail|rapport|memoire|livrable|expose|etude|cas|fiche)?|\b(?:dossier|projet|devoir|travail|rapport|memoire|livrables?|expose|etude)\s+(?:tuteure\s+)?(?:a\s+rendre|pour\s+le|avant\s+le|a\s+envoyer|a\s+deposer|hebdomadaires?|final|de\s+groupe)\b|\b(?:deadline|date\s+limite)\s*(?:de\s+rendu|pour|le|du|:)\s*\d|\bprojet\s+tuteure\b|\blivrables?\s+hebdomadaires?\b/,
  },
  { kind: "oral", re: /\bsoutenances?\b|\b(?:passage|presentation|expose)\s+(?:a\s+l'|en\s+)?orale?s?\s+(?:le|en|du|lundi|mardi|mercredi|jeudi|vendredi|la\s+semaine|demain)|\boral\s+(?:le|du|en)\s+\d/ },
  // Ce qu'on se note à faire : « préparer le QCM », « réviser pour le partiel », « à faire pour lundi »
  {
    kind: "preparer",
    re: /^(?:[-•*]\s*)?(?:preparer|reviser|finir|terminer|rediger|lire|apprendre|envoyer|imprimer)\b|\ba\s+faire\s+pour\s+(?:le|la|lundi|mardi|mercredi|jeudi|vendredi|demain|la\s+semaine)/,
  },
];

// Ce qui n'est pas une échéance même si un mot-clé y figure : conseils de méthode, vocabulaire juridique, définitions.
const NOT_AN_EVENT = [
  /\b(?:regle|erreur|vocabulaire|matrice|distinction|grille|reflexe|sujet|question)s?\s+(?:stricte\s+|grave\s+|majeure\s+|classique\s+)?(?:d'|de\s+l'|a\s+l')exam/,
  /^a\s+l'examen\s*,/,
  /\b(?:contrat|cas\s+pratique)\s+d'examen\b/,
  /\bse\s+definit\b|\best\s+une\s+production\b|\bassorti\s+d'une\s+echeance\b/,
];

// ---------------------------------------------------------------------------
// Dates

type When = { date: Date | null; hint: string | null; historical: boolean };

/** Date dans le titre de la page (« Cours 2 21/09 ») : le repère pour « la semaine prochaine ». */
function titleDate(title: string, today: Date): Date | null {
  const m = fold(title).match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (!m) return null;
  return resolveDay(Number(m[1]), Number(m[2]) - 1, m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : null, today);
}

/** Jour et mois sans année : l'occurrence la plus plausible autour d'aujourd'hui (année scolaire en cours). */
function resolveDay(day: number, month: number, year: number | null, today: Date): Date | null {
  if (month < 0 || month > 11 || day < 1 || day > 31) return null;
  if (year) return new Date(year, month, day);
  const candidates = [today.getFullYear() - 1, today.getFullYear(), today.getFullYear() + 1].map((y) => new Date(y, month, day));
  // Fenêtre : de 5 mois en arrière à 10 mois en avant.
  return candidates.find((d) => d.getTime() >= today.getTime() - 150 * DAY && d.getTime() <= today.getTime() + 300 * DAY) ?? null;
}

function findWhen(text: string, anchor: Date | null, today: Date): When {
  const t = fold(text);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const numeric = t.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (numeric) {
    const year = numeric[3] ? Number(numeric[3].length === 2 ? `20${numeric[3]}` : numeric[3]) : null;
    if (year && year < start.getFullYear() - (start.getMonth() < 7 ? 1 : 0)) return { date: null, hint: null, historical: true };
    return { date: resolveDay(Number(numeric[1]), Number(numeric[2]) - 1, year, start), hint: null, historical: false };
  }
  const named = t.match(new RegExp(`\\b(\\d{1,2})(?:er)?\\s+(${MONTHS.join("|")})(?:\\s+(\\d{4}))?\\b`));
  if (named) {
    const year = named[3] ? Number(named[3]) : null;
    if (year && year < start.getFullYear() - (start.getMonth() < 7 ? 1 : 0)) return { date: null, hint: null, historical: true };
    return { date: resolveDay(Number(named[1]), MONTHS.indexOf(named[2]), year, start), hint: null, historical: false };
  }
  // Relatif : on part de la date du cours (titre) si on l'a, sinon on garde l'indice.
  const base = anchor ?? null;
  const rel = (days: number, hint: string): When => (base ? { date: new Date(base.getTime() + days * DAY), hint: null, historical: false } : { date: null, hint, historical: false });
  if (/\bapres-demain\b/.test(t)) return rel(2, "après-demain");
  if (/\bdemain\b/.test(t)) return rel(1, "demain");
  if (/\b(?:la\s+)?semaine\s+prochaine\b/.test(t)) return rel(7, "la semaine prochaine");
  const inWeeks = t.match(/\bdans\s+(\d+|deux|trois|quatre)\s+semaines?\b/);
  if (inWeeks) {
    const n = Number(inWeeks[1]) || { deux: 2, trois: 3, quatre: 4 }[inWeeks[1] as "deux"] || 1;
    return rel(n * 7, `dans ${n} semaines`);
  }
  if (/\b(?:au\s+)?prochain\s+(?:cours|td|cm|seance)\b|\bla\s+prochaine\s+(?:seance|fois)\b/.test(t)) return rel(7, "au prochain cours");
  const weekday = t.match(new RegExp(`\\b(${WEEKDAYS.join("|")})\\b`));
  if (weekday) {
    if (!base) return { date: null, hint: weekday[1], historical: false };
    const diff = (WEEKDAYS.indexOf(weekday[1]) - base.getDay() + 7) % 7 || 7;
    return { date: new Date(base.getTime() + diff * DAY), hint: null, historical: false };
  }
  const month = t.match(new RegExp(`\\b(?:en|fin|debut|mi-|courant|\\()\\s*(${MONTHS.join("|")})\\b`)) ?? t.match(new RegExp(`\\((${MONTHS.join("|")})\\)`));
  if (month) return { date: null, hint: month[1] === "aout" ? "août" : month[1] === "fevrier" ? "février" : month[1] === "decembre" ? "décembre" : month[1], historical: false };
  if (/\bfin\s+(?:du\s+|de\s+)?semestre\b/.test(t)) return { date: null, hint: "fin du semestre", historical: false };
  if (/\ba\s+(?:chaque|tous\s+les)\s+(?:cours|seances?|td|cm)\b|\bchaque\s+semaine\b|\bhebdomadaires?\b/.test(t)) return { date: null, hint: "à chaque cours", historical: false };
  // Une année seule (« Porter, 1980 », « en 1929 ») n'est jamais une échéance à venir.
  const years = [...t.matchAll(/\b(1[5-9]\d\d|20\d\d)\b/g)].map((m) => Number(m[1]));
  if (years.length && years.every((y) => y < start.getFullYear())) return { date: null, hint: null, historical: true };
  return { date: null, hint: null, historical: false };
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

/** Découpe en phrases courtes (lignes, puis phrases), sans couper « 12/10 » ni « L. 611-4 ». */
function sentences(plain: string) {
  return plain
    .split(/\n+/)
    .flatMap((line) => line.split(/(?<=[.!?])\s+(?=[A-ZÀ-Ý«])/))
    .map((s) => s.trim())
    .filter((s) => s.length >= 3 && s.length <= 400);
}

// ---------------------------------------------------------------------------

/** Échéances repérées dans toutes les pages. */
export function detectDeadlines(pages: PageText[], today = new Date()): Detected[] {
  const out: Detected[] = [];
  const seen = new Set<string>();
  const byId = new Map(pages.map((p) => [p.id, p]));
  for (const page of pages) {
    const anchor = titleDate(page.title, today);
    for (const sentence of sentences(page.plain ?? "")) {
      const t = fold(sentence);
      if (NOT_AN_EVENT.some((re) => re.test(t))) continue;
      const rule = KIND_RULES.find((r) => r.re.test(t));
      if (!rule) continue;
      const when = findWhen(sentence, anchor, today);
      if (when.historical) continue;
      // « Préparer… » ne compte que s'il vise une épreuve ou une échéance.
      if (rule.kind === "preparer" && !/\b(?:qcm|partiel|controle|examen|exam|oral|expose|presentation|dossier|rendu|projet|soutenance|ds|interro|td|cas)\b/.test(t) && !when.date && !when.hint) continue;
      // Un simple mot « QCM » sans indice de moment ni d'action reste une mention (« un truc du genre QCM ») sauf s'il est noté.
      if (rule.kind === "qcm" && !when.date && !when.hint && !/\b(?:prevoir|preparer|reviser|aura|sera|note|chaque|tous|pour\s+le|le\s+prochain|partiel)\b/.test(t)) continue;
      const kind = rule.kind === "qcm" && /\bpartiel/.test(t) ? "partiel" : rule.kind;
      const past = when.date ? when.date.getTime() < new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() - DAY : false;
      const key = hash(`${page.id}|${t.replace(/\s+/g, " ").slice(0, 160)}`);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ key, pageId: page.id, pageTitle: page.title || "Sans titre", kind, label: LABEL[kind], sentence, date: when.date ? iso(when.date) : null, hint: when.hint, past });
    }
    // Une page rangée dans « À rendre » est un rendu en soi.
    const parent = page.parentId ? byId.get(page.parentId) : null;
    if (parent && /^(?:a\s+rendre|rendus?|devoirs?|deadlines?|echeances?)$/.test(fold(parent.title).trim())) {
      const key = hash(`${page.id}|page`);
      if (!seen.has(key)) {
        seen.add(key);
        const when = findWhen(`${page.title} ${(page.plain ?? "").slice(0, 400)}`, null, today);
        out.push({
          key,
          pageId: page.id,
          pageTitle: page.title || "Sans titre",
          kind: "rendu",
          label: LABEL.rendu,
          sentence: page.title || "Sans titre",
          date: when.date && !when.historical ? iso(when.date) : null,
          hint: when.historical ? null : when.hint,
          past: Boolean(when.date && when.date.getTime() < today.getTime() - DAY),
        });
      }
    }
  }
  return out.sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"));
}

/** Ce que les notes signalent pour l'examen : « à l'examen… », « règle d'examen », « tombe au partiel », « à retenir »… */
export function detectExamPoints(pages: PageText[]): ExamPoint[] {
  const out: ExamPoint[] = [];
  const re =
    /\b(?:a\s+l'(?:examen|exam)|regle\s+(?:stricte\s+)?d'examen|erreur\s+(?:grave\s+)?a\s+l'examen|sujet\s+d'examen|distinction\s+(?:majeure\s+|classique\s+)?d'examen|tombe(?:ra|nt)?\s+(?:souvent\s+|toujours\s+)?(?:au|a\s+l'|en)\s+(?:partiel|examen|exam|controle)|a\s+retenir\b|a\s+savoir\s+par\s+coeur|le\s+prof\s+(?:a\s+)?(?:insiste|dit|precise|souligne)|piege\s+(?:classique|frequent)|question\s+(?:classique|frequente)\s+(?:d'|a\s+l')examen)/;
  for (const page of pages) {
    for (const sentence of sentences(page.plain ?? "")) {
      if (sentence.length < 12 || !re.test(fold(sentence))) continue;
      out.push({ key: hash(`${page.id}|x|${fold(sentence).slice(0, 160)}`), pageId: page.id, pageTitle: page.title || "Sans titre", sentence });
    }
  }
  return out;
}
