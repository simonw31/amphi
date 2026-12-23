// Repère les auteurs cités pendant la prise de notes (« Mintzberg (1987) », « selon Porter », « (Cyert et March, 1963) »)
// et les met en forme : gras et couleur « auteur ». Passe légère, quelques secondes après la dernière frappe,
// seulement sur les blocs touchés depuis la dernière passe. Un auteur que tu remets en texte normal n'est pas reformaté.

/** Auteurs que l'on reconnaît même sans année (management, stratégie, organisation, économie, finance). */
const KNOWN = [
  "Mintzberg", "Ansoff", "Weick", "Schumpeter", "Cyert", "Chandler", "Barney", "Prahalad", "Hamel", "Kotler", "Drucker",
  "Fayol", "Maslow", "Herzberg", "McGregor", "Williamson", "Coase", "Penrose", "Teece", "Wernerfelt", "Hofstede", "Crozier",
  "Friedberg", "Bourdieu", "Keynes", "Ricardo", "Hayek", "Kaplan", "Norton", "Jensen", "Meckling", "Pfeffer", "Salancik",
  "DiMaggio", "Nonaka", "Takeuchi", "Argyris", "Senge", "Lewin", "Kotter", "Whittington", "Rumelt", "Mauborgne", "Osterwalder",
  "Pigneur", "Lindblom", "Hambrick", "Lawrence", "Lorsch", "Woodward", "Galbraith", "Ouchi", "Deming", "Juran", "Ishikawa",
  "Ohno", "Goldratt", "Markowitz", "Modigliani", "Fama", "Christensen", "Learned", "Guth", "Andrews", "Ricœur", "Durkheim",
  "Habermas", "Foucault", "Boltanski", "Thévenot", "Callon", "Latour", "Granovetter", "Hirschman", "Akerlof", "Stiglitz",
  "Tirole", "Arrow", "Pareto", "Nash", "Walras", "Marshall", "Galbraith", "Veblen", "Commons", "Berle", "Means", "Freeman",
  "Mayo", "Taylor", "Ford", "Weber", "Porter", "Simon", "March", "Hart", "Grant", "Quinn", "Kim",
];
/** Noms qui sont aussi des mots courants ou des prénoms : il faut une année ou un contexte (« selon », « modèle de »…). */
const AMBIGUOUS = new Set(["Mayo", "Taylor", "Ford", "Weber", "Porter", "Simon", "March", "Hart", "Grant", "Quinn", "Kim", "Learned", "Means", "Commons", "Arrow", "Nash", "Marshall", "Andrews", "Freeman", "Lawrence"]);

const NAME = "[A-ZÀ-Ý][a-zà-ÿœ'’-]+(?:\\s(?:de|van|von|di|da|Mc)?\\s?[A-ZÀ-Ý][a-zà-ÿœ'’-]+)?";
const PAIR = `${NAME}(?:\\s*(?:,|et|&|and)\\s*${NAME})*(?:\\s+et\\s+al\\.?)?`;
const STOP = new Set(["Le", "La", "Les", "L", "Un", "Une", "Des", "Du", "De", "Ce", "Cette", "Il", "Elle", "On", "En", "Au", "Aux", "Art", "Article", "Loi", "Code", "Cass", "Tribunal", "Cour", "France", "Europe", "Paris", "Exemple", "Ex", "Cf", "Voir", "Source", "Sources", "Page", "Chapitre", "Partie", "Cours", "TD", "CM"]);

export type AuthorHit = { start: number; end: number; name: string };

const KNOWN_SET = new Set(KNOWN);
const known = new RegExp(`\\b(${KNOWN.map((n) => n.replace(/[-]/g, "\\-")).join("|")})\\b`, "g");
// « Mintzberg (1987) », « Cyert et March (1963) »
const withYear = new RegExp(`(${PAIR})\\s*\\((?:\\d{4}|\\d{4}[a-z]?(?:,\\s*\\d{4})*)\\)`, "g");
// « (Porter, 1980) », « (Cyert et March, 1963) »
const citation = new RegExp(`\\((${PAIR}),?\\s+\\d{4}[a-z]?\\)`, "g");
// « selon Mintzberg », « d'après Weick », « modèle de Porter », « la matrice d'Ansoff »
const context = new RegExp(`\\b(?:selon|d'après|d’après|modèle\\s+de|théorie\\s+de|matrice\\s+de|typologie\\s+de|approche\\s+de|grille\\s+de|travaux\\s+de|concept\\s+de|loi\\s+de)\\s+(${NAME})|\\b(?:matrice|théorie|typologie|approche|grille)\\s+d['’](${NAME})`, "g");

/** Mots qui commencent une phrase sans faire partie du nom (« Selon Mintzberg (1987) » → « Mintzberg »). */
const LEAD = new Set(["Selon", "D'après", "D’après", "Pour", "Comme", "Chez", "Et", "Mais", "Ainsi", "Donc", "Enfin", "Puis", "Alors", "Avec", "Sans", "Dans", "Par", "Sur", "Vers", "Après", "Avant", "Depuis", "Notamment", "Également", "Cependant", "Pourtant", "Toutefois", "Car", "Or", "Si", "Quand", "Lorsque", "Ici", "Là", "Voici", "Voilà", "Contrairement", "Surtout"]);

function push(hits: AuthorHit[], text: string, start: number, name: string) {
  const words = name.trim().replace(/[,.;:]+$/, "").split(/\s+/);
  while (words.length > 1 && (LEAD.has(words[0]) || STOP.has(words[0]))) words.shift();
  const clean = words.join(" ");
  const first = clean.split(/\s/)[0].replace(/['’].*$/, "");
  if (!clean || STOP.has(first) || clean.length < 3) return;
  const at = text.indexOf(clean, start);
  if (at < 0) return;
  hits.push({ start: at, end: at + clean.length, name: clean });
}

/** Les passages d'un texte qui nomment un auteur (positions dans le texte). */
export function findAuthors(text: string): AuthorHit[] {
  const hits: AuthorHit[] = [];
  // « Nom (année) » : seulement pour un auteur connu ou une paire (« Cyert et March ») — sinon « Airbnb (2008) » serait un auteur.
  for (const m of text.matchAll(withYear)) {
    const name = m[1];
    if (name.split(/\s/).some((w) => KNOWN_SET.has(w)) || /\s(?:et|&|and)\s|et al/.test(name)) push(hits, text, m.index ?? 0, name);
  }
  for (const m of text.matchAll(citation)) push(hits, text, m.index ?? 0, m[1]);
  for (const m of text.matchAll(context)) push(hits, text, m.index ?? 0, m[1] ?? m[2]);
  for (const m of text.matchAll(known)) {
    const name = m[1];
    const at = m.index ?? 0;
    if (AMBIGUOUS.has(name)) continue; // seulement avec année ou contexte (ci-dessus)
    // En début de phrase, un nom connu reste un nom (pas de verbe ambigu dans cette liste).
    hits.push({ start: at, end: at + name.length, name });
  }
  // Pas de chevauchement : on garde le passage le plus long.
  hits.sort((a, b) => a.start - b.start || b.end - a.end);
  const out: AuthorHit[] = [];
  for (const h of hits) if (!out.length || h.start >= out[out.length - 1].end) out.push(h);
  return out;
}

type PMNode = { isText: boolean; text?: string; nodeSize: number; marks: { type: { name: string }; attrs: Record<string, unknown> }[]; attrs: Record<string, unknown>; type: { name: string }; descendants(f: (n: PMNode, pos: number) => boolean | void): void };

/**
 * Applique la mise en forme « auteur » aux blocs donnés. Renvoie le nombre de noms mis en forme.
 * `done` retient les couples bloc/auteur déjà traités : si tu enlèves le style, il ne revient pas.
 */
export function markAuthors(editor: any, blockIds: Set<string>, done: Set<string>): number {
  const view = editor.prosemirrorView;
  if (!view || view.composing || !blockIds.size) return 0;
  const { state } = view;
  const bold = state.schema.marks.bold;
  const color = state.schema.marks.textColor;
  if (!bold || !color) return 0;
  const ranges: { from: number; to: number }[] = [];
  (state.doc as PMNode).descendants((node, pos) => {
    if (node.type.name !== "blockContainer" || !blockIds.has(String(node.attrs.id))) return true;
    const id = String(node.attrs.id);
    // Contenu du bloc (sans ses enfants, qui sont des blocs à part) : texte continu et position de chaque caractère.
    let text = "";
    const at: number[] = [];
    let first = true;
    node.descendants((child, offset) => {
      if (child.type.name === "blockGroup") return false;
      if (child.isText && child.text) {
        for (let i = 0; i < child.text.length; i++) at.push(pos + 1 + offset + i);
        text += child.text;
      } else if (!child.isText && !first && child.type.name !== "blockContainer") text += "";
      first = false;
      return true;
    });
    for (const hit of findAuthors(text)) {
      const key = `${id}|${hit.name}`;
      if (done.has(key)) continue;
      done.add(key);
      const from = at[hit.start];
      const to = at[hit.end - 1] + 1;
      if (from == null || to == null || to <= from) continue;
      // Déjà en gras (mis en forme à la main) : on n'y touche pas.
      if (state.doc.rangeHasMark(from, to, bold)) continue;
      ranges.push({ from, to });
    }
    return false;
  });
  if (!ranges.length) return 0;
  const tr = state.tr;
  for (const r of ranges) {
    tr.addMark(r.from, r.to, bold.create());
    tr.addMark(r.from, r.to, color.create({ stringValue: "purple" }));
  }
  // Hors de l'historique : ⌘Z annule ce qui a été tapé, jamais une mise en forme arrivée toute seule.
  view.dispatch(tr.setMeta("addToHistory", false));
  return ranges.length;
}
