import { BlockNoteEditor } from "@blocknote/core";
import { schema } from "./schema";

// HTML d'une page OneNote (Microsoft Graph) → blocs Amphi, en gardant le plus d'information possible :
// titres, listes, cases à cocher, tableaux, gras/italique/souligné/barré, surlignage et couleurs,
// code (police à chasse fixe), images, pièces jointes, et l'ordre de lecture des zones de la page.

const NAMED: Record<string, string> = { yellow: "yellow", aqua: "blue", cyan: "blue", lime: "green", fuchsia: "pink", magenta: "pink", red: "red", blue: "blue", green: "green", gray: "gray", grey: "gray", orange: "orange", purple: "purple" };

function rgb(value: string): [number, number, number] | null {
  const v = value.trim().toLowerCase();
  const hex = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].replace(/./g, "$&$&") : hex[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const m = v.match(/rgba?\(([^)]+)\)/);
  if (m) {
    const [r, g, b] = m[1].split(",").map((x) => parseFloat(x));
    return [r, g, b];
  }
  return null;
}

/** Couleur de la palette de l'éditeur selon la teinte (le noir, le blanc et les gris très clairs ne comptent pas). */
function nearest(value: string): string | null {
  const v = value.trim().toLowerCase();
  if (NAMED[v]) return NAMED[v];
  const c = rgb(v);
  if (!c) return null;
  const [r, g, b] = c.map((x) => x / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const light = (max + min) / 2;
  if (max < 0.2 || light > 0.9) return null;
  const sat = max === min ? 0 : (max - min) / (1 - Math.abs(2 * light - 1));
  if (sat < 0.18) return light > 0.75 ? null : "gray";
  let hue = max === r ? ((g - b) / (max - min)) % 6 : max === g ? (b - r) / (max - min) + 2 : (r - g) / (max - min) + 4;
  hue = (hue * 60 + 360) % 360;
  if (hue >= 15 && hue < 45 && light < 0.38) return "brown";
  if (hue < 15 || hue >= 345) return "red";
  if (hue < 45) return "orange";
  if (hue < 68) return "yellow";
  if (hue < 170) return "green";
  if (hue < 255) return "blue";
  if (hue < 290) return "purple";
  return "pink";
}

const TAG_PREFIX: [RegExp, string][] = [
  [/important|star/i, "⭐ "],
  [/question/i, "❓ "],
  [/definition/i, "📖 "],
  [/remember|critical/i, "📌 "],
  [/idea/i, "💡 "],
  [/contact|phone|address/i, "📇 "],
  [/highlight/i, ""],
];

const MONO = /courier|consolas|menlo|monaco|mono/i;

/** Remet les zones de la page (positionnées en absolu par OneNote) dans l'ordre de lecture : de haut en bas, puis de gauche à droite. */
function readingOrder(body: HTMLElement) {
  const at = (el: Element) => {
    const style = el.getAttribute("style") ?? "";
    return { top: parseFloat(style.match(/top:\s*([\d.]+)/)?.[1] ?? "0"), left: parseFloat(style.match(/left:\s*([\d.]+)/)?.[1] ?? "0") };
  };
  const zones = [...body.children];
  zones.sort((a, b) => {
    const pa = at(a);
    const pb = at(b);
    return Math.abs(pa.top - pb.top) < 24 ? pa.left - pb.left : pa.top - pb.top;
  });
  zones.forEach((z) => body.appendChild(z));
}

function wrap(el: Element, tag: string) {
  const outer = el.ownerDocument.createElement(tag);
  while (el.firstChild) outer.appendChild(el.firstChild);
  el.appendChild(outer);
}

export function onenoteToHTML(raw: string): { title: string; html: string } {
  const doc = new DOMParser().parseFromString(raw, "text/html");
  const title = doc.querySelector("title")?.textContent?.trim() ?? "";
  doc.querySelectorAll("head, script, style, meta").forEach((el) => el.remove());
  readingOrder(doc.body);

  // Vidéos intégrées (YouTube…) : un lien à leur place.
  doc.querySelectorAll("iframe").forEach((frame) => {
    const url = frame.getAttribute("data-original-src") ?? frame.getAttribute("src") ?? "";
    const p = doc.createElement("p");
    if (url) {
      const a = doc.createElement("a");
      a.href = url;
      a.textContent = `▶ Vidéo : ${url}`;
      p.appendChild(a);
    }
    frame.replaceWith(p);
  });

  // Étiquettes OneNote : « À faire » devient une vraie case à cocher, les autres un petit symbole.
  doc.querySelectorAll("[data-tag]").forEach((el) => {
    const tags = (el.getAttribute("data-tag") ?? "").split(",");
    const todo = tags.find((t) => t.startsWith("to-do"));
    if (todo) {
      el.setAttribute("data-amphi-todo", todo.includes("completed") ? "done" : "open");
      return;
    }
    const prefix = TAG_PREFIX.find(([re]) => tags.some((t) => re.test(t)))?.[1];
    if (prefix) el.insertBefore(doc.createTextNode(prefix), el.firstChild);
  });

  // Paragraphes entièrement en police à chasse fixe (souvent des schémas en texte) → bloc de code.
  const isMono = (p: Element) => {
    const text = p.textContent?.trim() ?? "";
    if (!text) return false;
    const own = MONO.test(p.getAttribute("style") ?? "");
    const spans = [...p.querySelectorAll("span[style]")].filter((s) => s.textContent?.trim());
    return own || (spans.length > 0 && spans.every((s) => MONO.test(s.getAttribute("style") ?? "")));
  };
  for (const p of [...doc.querySelectorAll("p")]) {
    if (!p.isConnected || !isMono(p)) continue;
    const lines = [p];
    let next = p.nextElementSibling;
    while (next && next.tagName === "P" && isMono(next)) {
      lines.push(next as HTMLParagraphElement);
      next = next.nextElementSibling;
    }
    const pre = doc.createElement("pre");
    const code = doc.createElement("code");
    // Schéma en texte, pas du code : pas de coloration.
    code.className = "language-text";
    code.textContent = lines.map((l) => (l.textContent ?? "").replace(/ /g, " ")).join("\n");
    pre.appendChild(code);
    p.replaceWith(pre);
    lines.slice(1).forEach((l) => l.remove());
  }

  // Mise en forme exprimée en CSS → balises et couleurs que l'éditeur sait lire.
  doc.querySelectorAll("span, p, li, td, h1, h2, h3, h4, h5, h6").forEach((el) => {
    const style = (el.getAttribute("style") ?? "").toLowerCase();
    if (!style) return;
    if (/font-weight\s*:\s*(bold|[6-9]00)/.test(style) && !/^H\d$/.test(el.tagName)) wrap(el, "b");
    if (/font-style\s*:\s*italic/.test(style)) wrap(el, "i");
    if (/text-decoration[^;]*underline/.test(style)) wrap(el, "u");
    if (/text-decoration[^;]*line-through/.test(style)) wrap(el, "s");
    if (el.tagName === "SPAN" && MONO.test(style)) wrap(el, "code");
    const bg = style.match(/background(?:-color)?\s*:\s*([^;]+)/)?.[1];
    // Les couleurs par défaut des titres OneNote (bleus) ne sont pas un choix : on les ignore.
    const fg = /^H\d$/.test(el.tagName) ? undefined : style.match(/(?:^|;)\s*color\s*:\s*([^;]+)/)?.[1];
    const bgName = bg ? nearest(bg) : null;
    const fgName = fg ? nearest(fg) : null;
    if (bgName || fgName) {
      const span = doc.createElement("span");
      if (bgName) span.style.backgroundColor = bgName;
      if (fgName) span.style.color = fgName;
      while (el.firstChild) span.appendChild(el.firstChild);
      el.appendChild(span);
    }
  });

  // Cases à cocher (après la mise en forme, pour garder le gras/italique du texte).
  doc.querySelectorAll("[data-amphi-todo]").forEach((el) => {
    const ul = doc.createElement("ul");
    const li = doc.createElement("li");
    const box = doc.createElement("input");
    box.type = "checkbox";
    if (el.getAttribute("data-amphi-todo") === "done") box.setAttribute("checked", "");
    li.appendChild(box);
    while (el.firstChild) li.appendChild(el.firstChild);
    ul.appendChild(li);
    el.replaceWith(ul);
  });

  // Zones de positionnement : on ne garde que leur contenu.
  doc.querySelectorAll("div").forEach((div) => div.replaceWith(...div.childNodes));

  // Nettoyage des attributs (on garde les couleurs posées ci-dessus).
  doc.querySelectorAll("*").forEach((el) => {
    for (const attr of [...el.attributes]) {
      const keep = ["href", "src", "alt", "colspan", "rowspan", "type", "checked", "start"].includes(attr.name) || (attr.name === "class" && el.tagName === "CODE") || (attr.name === "style" && el.tagName === "SPAN" && /color/.test(attr.value));
      if (!keep) el.removeAttribute(attr.name);
    }
  });
  // Paragraphes vides en série.
  doc.querySelectorAll("p").forEach((p) => {
    if (!p.textContent?.replace(/ /g, "").trim() && !p.querySelector("img, input") && p.previousElementSibling?.tagName === "P" && !p.previousElementSibling.textContent?.trim()) p.remove();
  });
  return { title, html: doc.body.innerHTML };
}

let reader: BlockNoteEditor<any, any, any> | null = null;

const letters = (text: string) => text.replace(/[\s\u00a0⭐❓📖📌💡📇]+/gu, "").length;

/** Texte des blocs (paragraphes, cellules de tableaux, code), pour le contrôle de fidélité. */
function blockText(blocks: any[]): string {
  const inline = (content: any): string =>
    Array.isArray(content) ? content.map((c) => c.text ?? inline(c.content)).join("") : content?.type === "tableContent" ? content.rows.flatMap((r: any) => r.cells.map((c: any) => inline(Array.isArray(c) ? c : c.content))).join(" ") : "";
  return blocks.map((b) => inline(b.content) + " " + blockText(b.children ?? [])).join(" ");
}

/** Blocs de l'éditeur à partir du HTML nettoyé, et la part du texte d'origine retrouvée (1 = tout). */
export function onenoteToBlocks(raw: string): { title: string; blocks: any[]; kept: number; lost: string[] } {
  const source = new DOMParser().parseFromString(raw, "text/html");
  source.querySelectorAll("head, script, style").forEach((el) => el.remove());
  const sourceLetters = letters(source.body.textContent ?? "");
  // Ce qu'Amphi ne sait pas reprendre tel quel (vidéos intégrées, objets inconnus).
  const lost: string[] = [];
  if ([...source.querySelectorAll("iframe")].some((f) => !f.getAttribute("data-original-src") && !f.getAttribute("src"))) lost.push("contenu intégré");
  if ([...source.querySelectorAll("object")].some((o) => !o.getAttribute("data-attachment"))) lost.push("objet intégré");

  const { title, html } = onenoteToHTML(raw);
  reader ??= BlockNoteEditor.create({ schema });
  const blocks = reader.tryParseHTMLToBlocks(html);
  const kept = sourceLetters ? Math.min(1, letters(blockText(blocks)) / sourceLetters) : 1;
  return { title, blocks, kept, lost };
}

// ---------------------------------------------------------------------------
// Page copiée depuis OneNote pour le web (⌘A, ⌘C) : HTML d'Office Online avec les styles calculés.
// Les titres n'y sont que du texte plus grand : on les reconnaît à leur taille par rapport au texte courant.

const pt = (style: string) => {
  const m = style.match(/font-size:\s*([\d.]+)(pt|px)/);
  return m ? (m[2] === "px" ? parseFloat(m[1]) * 0.75 : parseFloat(m[1])) : 0;
};

export function officeWebToHTML(raw: string): string {
  const doc = new DOMParser().parseFromString(raw, "text/html");
  // Marqueurs internes d'Office : fin de paragraphe, descriptions d'images pour lecteurs d'écran…
  doc.querySelectorAll(".EOP, .WACAltTextDescribedBy, span[hidden], meta").forEach((el) => el.remove());

  // Office pose taille, police, gras… sur des enveloppes : on ramène ces styles sur chaque morceau de texte.
  const PROPS = ["font-size", "font-family", "font-weight", "font-style", "text-decoration", "color", "background-color"];
  const styleOf = (el: Element) => {
    const out = new Map<string, string>();
    for (const part of (el.getAttribute("style") ?? "").split(";")) {
      const i = part.indexOf(":");
      if (i > 0) out.set(part.slice(0, i).trim().toLowerCase(), part.slice(i + 1).trim());
    }
    return out;
  };
  const leaves = [...doc.querySelectorAll<HTMLElement>("span")].filter((s) => !s.querySelector("span") && s.textContent);
  for (const leaf of leaves) {
    const merged = new Map<string, string>();
    for (let el: Element | null = leaf; el && el.tagName !== "P" && el !== doc.body; el = el.parentElement) {
      const own = styleOf(el);
      for (const prop of PROPS) if (!merged.has(prop) && own.has(prop)) merged.set(prop, own.get(prop)!);
    }
    leaf.setAttribute("style", [...merged].map(([k, v]) => `${k}: ${v}`).join("; "));
  }
  // Les enveloppes n'ont plus besoin de leurs styles (sinon le gras serait appliqué deux fois).
  doc.querySelectorAll("span").forEach((span) => span.querySelector("span") && span.removeAttribute("style"));

  // Chaque paragraphe est dans sa propre enveloppe : on les retire pour que les lignes d'un schéma soient voisines.
  doc.querySelectorAll("div").forEach((div) => div.replaceWith(...div.childNodes));

  // Taille du texte courant : celle qui porte le plus de caractères.
  const weight = new Map<number, number>();
  leaves.forEach((span) => {
    const size = pt(span.getAttribute("style") ?? "");
    if (size) weight.set(size, (weight.get(size) ?? 0) + (span.textContent?.length ?? 0));
  });
  const body = [...weight].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 11;

  doc.querySelectorAll("p").forEach((p) => {
    const text = p.textContent?.replace(/ /g, " ").trim() ?? "";
    if (!text || text.length > 160 || p.closest("li, td")) return;
    const runs = [...p.querySelectorAll<HTMLElement>("span")].filter((s) => s.textContent?.trim() && !s.querySelector("span"));
    if (!runs.length) return;
    const size = Math.max(...runs.map((s) => pt(s.getAttribute("style") ?? "")));
    const bold = runs.every((s) => /font-weight:\s*(bold|[6-9]00)/.test(s.getAttribute("style") ?? "") || s.classList.contains("MacChromeBold"));
    let level = 0;
    if (size >= body * 1.7) level = 1;
    else if (size >= body * 1.18) level = 2;
    else if (size >= body * 1.03 && bold) level = 3;
    if (!level) return;
    const h = doc.createElement(`h${level}`);
    h.innerHTML = p.innerHTML;
    p.replaceWith(h);
  });
  return `<html><body>${doc.body.innerHTML}</body></html>`;
}

/** Page copiée depuis OneNote pour le web → blocs, avec la part du texte retrouvée. */
export function officeWebToBlocks(raw: string) {
  return onenoteToBlocks(officeWebToHTML(raw));
}
