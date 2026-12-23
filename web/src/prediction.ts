// Prédiction du mot suivant, entraînée sur les notes du cours (n-grammes, tout en local).
// Elle complète le mot en cours (« concurr » → « concurrentielle ») ou propose le mot d'après.

const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;

const key = (w: string) => w.toLowerCase();

export class CourseModel {
  private unigrams = new Map<string, Map<string, number>>(); // forme minuscule → formes écrites → fréquence
  private next1 = new Map<string, Map<string, number>>(); // mot → mot suivant
  private next2 = new Map<string, Map<string, number>>(); // deux mots → mot suivant
  size = 0;

  constructor(text = "") {
    this.learn(text);
  }

  /** `weight` : ce que compte chaque mot (le vocabulaire du cours pèse plus que le reste des notes). */
  learn(text: string, weight = 1) {
    for (const sentence of text.split(/[.!?\n;:]+/)) {
      const words = sentence.match(WORD) ?? [];
      for (let i = 0; i < words.length; i++) {
        const w = words[i];
        const forms = this.unigrams.get(key(w)) ?? new Map<string, number>();
        forms.set(w, (forms.get(w) ?? 0) + weight);
        this.unigrams.set(key(w), forms);
        this.size += weight;
        if (i >= 1) bump(this.next1, key(words[i - 1]), w, weight);
        if (i >= 2) bump(this.next2, `${key(words[i - 2])} ${key(words[i - 1])}`, w, weight);
      }
    }
  }

  /** Même apprentissage par petits morceaux : tout un semestre de notes ne bloque pas les premières frappes. */
  async learnGently(text: string, weight = 1) {
    const SLICE = 6000;
    for (let from = 0; from < text.length; ) {
      // On coupe entre deux lignes, sinon entre deux mots.
      let to = Math.min(text.length, from + SLICE);
      if (to < text.length) {
        const line = text.lastIndexOf("\n", to);
        const space = text.lastIndexOf(" ", to);
        to = line > from ? line + 1 : space > from ? space + 1 : to;
      }
      this.learn(text.slice(from, to), weight);
      from = to;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  /** Suggestion à ajouter après le texte donné (fin du bloc avant le curseur), ou null. */
  suggest(before: string): string | null {
    if (this.size < 30) return null;
    const words = before.match(WORD) ?? [];
    const endsWithSpace = /\s$/.test(before);
    if (!words.length) return null;

    if (!endsWithSpace) {
      // Compléter le mot en cours : au moins 3 lettres tapées, un mot du cours sensiblement plus long.
      const prefix = words[words.length - 1];
      if (prefix.length < 3) return null;
      const lower = key(prefix);
      const context = words.length >= 2 ? this.next1.get(key(words[words.length - 2])) : undefined;
      let best: { word: string; score: number } | null = null;
      for (const [k, forms] of this.unigrams) {
        if (k.length < lower.length + 2 || !k.startsWith(lower)) continue;
        const [form, count] = topEntry(forms);
        const score = count + (context?.get(form) ?? 0) * 5;
        if (count >= 2 && (!best || score > best.score)) best = { word: form, score };
      }
      if (!best) return null;
      // Respecte la casse tapée (« Conc » → « Concurrence »).
      return best.word.slice(prefix.length);
    }

    // Mot suivant : d'abord avec les deux mots précédents, sinon avec le dernier.
    const last = key(words[words.length - 1]);
    const pair = words.length >= 2 ? `${key(words[words.length - 2])} ${last}` : "";
    for (const [table, ctx, minCount, minShare] of [
      [this.next2, pair, 2, 0.34],
      [this.next1, last, 3, 0.45],
    ] as const) {
      const options = ctx ? table.get(ctx) : undefined;
      if (!options) continue;
      const total = [...options.values()].reduce((a, b) => a + b, 0);
      const [word, count] = topEntry(options);
      if (count >= minCount && count / total >= minShare) return word;
    }
    return null;
  }
}

function bump(table: Map<string, Map<string, number>>, context: string, word: string, weight: number) {
  const options = table.get(context) ?? new Map<string, number>();
  options.set(word, (options.get(word) ?? 0) + weight);
  table.set(context, options);
}

function topEntry(map: Map<string, number>): [string, number] {
  let best: [string, number] = ["", 0];
  for (const entry of map) if (entry[1] > best[1]) best = entry;
  return best;
}
