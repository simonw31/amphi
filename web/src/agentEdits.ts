// Modifications directes des pages par un agent. L'agent ne touche à rien lui-même : il reçoit les pages avec un repère
// devant chaque bloc, décrit ses changements dans un format simple, et c'est Amphi qui les applique, après avoir gardé
// une version de chaque page (annulable d'un clic).
import { call, type PageMeta } from "./bridge";
import { boardText, parseBoard } from "./boardData";
import { blocksMarkdown } from "./exportDoc";
import { resultToBlocks } from "./importer";
import { liveEditor, syncEditor } from "./liveEditors";
import { blocksToText } from "./PageEditor";

export type EditAction = "replace" | "insert_after" | "insert_before" | "delete";
export type Edit = { page: string; block: string; action: EditAction; markdown: string };

/** Ce qui a été fait sur une page, gardé dans l'historique de la mission. */
export type EditedPage = {
  pageId: string;
  title: string;
  applied: number;
  missed: number;
  /** Blocs que l'étudiant avait changés depuis la lecture par l'agent : son texte reste, la proposition est à côté. */
  kept?: number;
  versionId: number | null;
  wasEmpty?: boolean;
  undone?: boolean;
  /** Blocs ajoutés (avec leur empreinte) et retirés par l'agent : l'annulation ne touche qu'à eux. */
  added?: { id: string; print: string }[];
  removed?: string[];
};

const PAGE_KEY = 8;
const BLOCK_KEY = 6;
const pageKey = (id: string) => id.replace(/-/g, "").slice(0, PAGE_KEY);
const blockKey = (id: string) => id.replace(/-/g, "").slice(0, BLOCK_KEY);

/** Demande de modification dans une question de suivi (« remplace directement dans mes pages »…). */
export function wantsEdit(text: string) {
  const verb = /\b(remplac|modifi|corrig|mets?\s+à\s+jour|met\s+a\s+jour|appliqu|réécri|reecri|intègr|integr|insèr|inser|ajout|supprim|change)\w*/i;
  const target = /(directement|dans\s+(la|les|le|mes|ces|cette|ce)\s+(page|fichier|note|cours|sous-page|doc)|dans\s+les\s+fichiers|à\s+la\s+place|a\s+la\s+place|toi-même|toi\s+même|tu\s+peux\s+(le\s+|les\s+)?faire)/i;
  return verb.test(text) && target.test(text);
}

/** Pages à modifier : celles choisies, plus leurs sous-pages quand elles sont incluses. */
export function editablePages(scope: { pages: { id: string; children: boolean }[] }, pages: PageMeta[]) {
  const out: PageMeta[] = [];
  const seen = new Set<string>();
  const add = (p: PageMeta | undefined) => {
    if (!p || seen.has(p.id)) return;
    seen.add(p.id);
    out.push(p);
  };
  const visit = (id: string) =>
    pages
      .filter((p) => p.parentId === id)
      .sort((a, b) => a.sort - b.sort)
      .forEach((p) => {
        add(p);
        visit(p.id);
      });
  for (const s of scope.pages) {
    add(pages.find((p) => p.id === s.id));
    if (s.children) visit(s.id);
  }
  return out;
}

const parse = (content: string): any[] => {
  try {
    const blocks = JSON.parse(content || "[]");
    return Array.isArray(blocks) ? blocks : [];
  } catch {
    return [];
  }
};

/** Chaque bloc a un identifiant, sous-blocs compris (les encadrés, formules et schémas créés depuis du Markdown n'en ont pas). */
export const withIds = (blocks: any[]): any[] =>
  blocks.map((b) => ({ ...b, id: b.id || crypto.randomUUID(), ...(b.children?.length ? { children: withIds(b.children) } : {}) }));

/** Empreinte courte du contenu d'un bloc : dit s'il a changé, sans tenir compte de la mise en forme. */
function printOf(block: any): string {
  const walk = (b: any): unknown => [
    b.type,
    typeof b.content === "string" ? b.content : blocksToText([{ ...b, children: [] }]),
    b.props?.latex ?? b.props?.code ?? b.props?.url ?? "",
    Boolean(b.props?.checked),
    (b.children ?? []).map(walk),
  ];
  const text = JSON.stringify(walk(block));
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
  return `${hash.toString(36)}.${text.length}`;
}

/** Blocs d'une page tels que l'agent les a lus : identifiant → empreinte. */
export type ReadPrints = Map<string, Map<string, string>>;

/** Texte d'une page avec un repère ⟦page:bloc⟧ devant chaque bloc de premier niveau. */
export async function anchoredSource(page: PageMeta, prints?: ReadPrints) {
  const row = await call<{ title: string; icon: string; content: string } | null>("getPage", { id: page.id });
  // Un tableau blanc se lit mais ne se modifie pas par ce moyen.
  const board = parseBoard(row?.content);
  if (board) return { title: `${page.title || "Sans titre"} (tableau blanc, lecture seule)`, text: boardText(board) || "(tableau sans texte)" };
  let blocks = parse(row?.content ?? "");
  if (row && blocks.some((b) => !b.id)) {
    // Page importée ou créée par un agent, jamais retouchée : on garde les identifiants, sinon les repères ne désigneraient rien.
    blocks = liveEditor(page.id)?.editor.document ?? withIds(blocks);
    await call("savePage", { id: page.id, title: row.title, icon: row.icon, content: JSON.stringify(blocks), plain: blocksToText(blocks) });
  }
  prints?.set(page.id, new Map(blocks.map((b) => [b.id, printOf(b)])));
  const pk = pageKey(page.id);
  const text = blocks
    .map((block) => {
      let md = "";
      try {
        md = blocksMarkdown([block]).trim();
      } catch {
        md = "";
      }
      md = md.replace(/!\[[^\]]*\]\([^)]*\)/g, "[image]");
      if (!md && block.type === "image") md = "[image]";
      return `⟦${pk}:${blockKey(block.id ?? "")}⟧\n${md || "(bloc vide)"}`;
    })
    .join("\n\n");
  return { title: `${page.title || "Sans titre"} [page ${pk}]`, text: text || `⟦${pk}:début⟧\n(page vide)` };
}

export const EDIT_PROMPT =
  "Mission : modifie directement les pages de l'étudiant, selon sa consigne. Amphi appliquera tes changements dans ses notes.\n" +
  "Dans les sources, chaque bloc est précédé d'un repère ⟦page:bloc⟧ (par exemple ⟦1a2b3c4d:9f8e7d⟧). Une page vide a le repère ⟦page:début⟧.\n" +
  "Réponds en deux parties :\n" +
  "1. Un résumé court en Markdown : ce que tu changes, page par page (une puce par changement). Pas de repères dans ce résumé.\n" +
  "2. Puis chaque modification, l'une après l'autre, exactement dans ce format :\n" +
  "<<<EDIT page=1a2b3c4d bloc=9f8e7d action=replace>>>\n" +
  "le nouveau contenu, en Markdown\n" +
  "<<<FIN EDIT>>>\n" +
  "Actions possibles : replace (remplace le bloc entier, sous-éléments compris), insert_after (ajoute après le bloc), insert_before (ajoute avant), delete (supprime le bloc ; laisse le contenu vide).\n" +
  "Règles :\n" +
  "- Ne touche qu'aux blocs concernés par la consigne. Tout le reste doit rester tel quel.\n" +
  "- Ne recopie jamais les repères ⟦…⟧ dans le contenu.\n" +
  "- Un bloc qui contient [image] ne doit être ni remplacé ni supprimé : ajoute plutôt ton contenu avant ou après.\n" +
  "- Un schéma en texte (cadres, flèches) va dans un bloc de code ```text. Un tableau va en tableau Markdown.\n" +
  "- Si la consigne reprend une proposition faite plus tôt dans le fil (des schémas refaits, par exemple), applique cette proposition.\n" +
  "- Si un passage à modifier est introuvable dans les sources, dis-le dans le résumé au lieu d'inventer un repère.";

/** Sépare le résumé des modifications proposées. `cut` : une dernière modification coupée en route, donc ignorée. */
export function parseEdits(text: string): { summary: string; edits: Edit[]; cut: boolean } {
  const edits: Edit[] = [];
  // Une fin oubliée ne doit pas avaler la modification suivante : on s'arrête aussi au prochain <<<EDIT.
  const re = /<<<EDIT\s+([^>]*)>>>\n?((?:(?!<<<EDIT\s)[\s\S])*?)(?:<<<FIN EDIT>>>|(?=<<<EDIT\s))/g;
  for (const m of text.matchAll(re)) {
    const attrs = Object.fromEntries([...m[1].matchAll(/(\w+)\s*=\s*"?([^\s"]+)"?/g)].map((a) => [a[1].toLowerCase(), a[2]]));
    const action = (attrs.action ?? "replace").toLowerCase() as EditAction;
    const page = (attrs.page ?? "").replace(/-/g, "");
    const block = (attrs.bloc ?? attrs.block ?? "").replace(/-/g, "");
    if (!page || !["replace", "insert_after", "insert_before", "delete"].includes(action)) continue;
    edits.push({ page, block, action, markdown: m[2].replace(/⟦[^⟧]*⟧\n?/g, "").trim() });
  }
  const start = text.indexOf("<<<EDIT");
  const summary = (start >= 0 ? text.slice(0, start) : text).replace(/⟦[^⟧]*⟧/g, "").trim();
  return { summary, edits, cut: text.lastIndexOf("<<<EDIT") > text.lastIndexOf("<<<FIN EDIT>>>") };
}

/** Le résumé seul, pour l'affichage (y compris pendant l'écriture). */
export const summaryOnly = (text: string) => {
  const cut = text.indexOf("<<<EDIT");
  return (cut >= 0 ? text.slice(0, cut) : text).replace(/⟦[^⟧]*⟧/g, "").trimEnd();
};

const toBlocks = (markdown: string) => (markdown.trim() ? withIds(resultToBlocks({ name: "", kind: "markdown", text: markdown })) : []);

const isStart = (block: string) => !block || block === "début" || block === "debut";

/**
 * Place les modifications autour des blocs d'origine, puis retire ceux qui sont remplacés ou supprimés.
 * Les repères restent donc valables jusqu'au bout, et plusieurs ajouts au même endroit gardent leur ordre.
 */
function placeEdits(blocks: any[], list: { edit: Edit; fresh: any[] }[], read?: Map<string, string>) {
  const head: any[] = [];
  const spots = new Map<string, { before: any[]; instead: any[]; after: any[] }>();
  const gone = new Set<string>();
  let applied = 0;
  let missed = 0;
  let kept = 0;
  for (const { edit, fresh } of list) {
    if (edit.action !== "delete" && !fresh.length) {
      missed++;
      continue;
    }
    if (isStart(edit.block)) {
      // Page vide (ou repère « début ») : le contenu va en tête de page. Un repère inconnu, lui, est compté comme manqué.
      if (edit.action === "delete") missed++;
      else {
        head.push(...fresh);
        applied++;
      }
      continue;
    }
    const target = blocks.find((b) => blockKey(b.id ?? "") === edit.block.slice(0, BLOCK_KEY));
    if (!target) {
      missed++;
      continue;
    }
    const spot = spots.get(target.id) ?? { before: [], instead: [], after: [] };
    spots.set(target.id, spot);
    if (edit.action === "insert_before") spot.before.push(...fresh);
    else if (edit.action === "insert_after") spot.after.push(...fresh);
    else {
      // Bloc changé depuis que l'agent l'a lu : on n'efface pas ce que l'étudiant vient d'écrire.
      const seen = read?.get(target.id);
      const changed = seen !== undefined && seen !== printOf(target);
      if (changed) kept++;
      else gone.add(target.id);
      if (edit.action === "delete" && changed) continue;
      spot.instead.push(...fresh);
    }
    applied++;
  }
  const next = [
    ...head,
    ...blocks.flatMap((b) => {
      const spot = spots.get(b.id);
      if (!spot) return [b];
      return [...spot.before, ...(gone.has(b.id) ? [] : [b]), ...spot.instead, ...spot.after];
    }),
  ];
  const added = [...head, ...[...spots.values()].flatMap((s) => [...s.before, ...s.instead, ...s.after])];
  return { next, applied, missed, kept, added: added.map((b) => ({ id: b.id as string, print: printOf(b) })), removed: [...gone] };
}

/**
 * Change les blocs d'une page : dans son éditeur si elle est ouverte, sinon dans la base.
 * Renvoie vrai si la page a été changée dans la base (une vue qui l'a en mémoire doit alors la relire).
 */
async function changePage(pageId: string, change: (blocks: any[]) => any[] | null): Promise<boolean> {
  const open = liveEditor(pageId);
  if (open) {
    const next = change(open.editor.document);
    if (!next) return false;
    syncEditor(open.editor, next);
    await open.flush();
    return false;
  }
  const row = await call<{ title: string; icon: string; content: string } | null>("getPage", { id: pageId });
  const next = row && change(parse(row.content));
  if (!row || !next) return false;
  await call("savePage", { id: pageId, title: row.title, icon: row.icon, content: next.length ? JSON.stringify(next) : "", plain: blocksToText(next) });
  return true;
}

/** Remplace un bloc, même imbriqué, que la page soit ouverte ou non. Sans effet s'il a été supprimé. */
export async function replaceBlock(pageId: string, id: string, block: any) {
  const open = liveEditor(pageId);
  if (open) {
    if (!open.editor.getBlock(id)) return;
    open.editor.replaceBlocks([id], [block]);
    return open.flush();
  }
  const swap = (blocks: any[]): any[] => blocks.map((b) => (b.id === id ? { ...block, id } : b.children?.length ? { ...b, children: swap(b.children) } : b));
  if (await changePage(pageId, swap)) window.dispatchEvent(new CustomEvent("amphi:pages-edited", { detail: [pageId] }));
}

/** Garde une version de la page et renvoie son numéro. */
async function keepVersion(pageId: string): Promise<number | null> {
  const before = Date.now() / 1000 - 2;
  await call("snapshot", { pageId });
  const latest = (await call<{ id: number; createdAt: number }[] | null>("listVersions", { pageId }))?.[0];
  return latest && latest.createdAt >= before ? latest.id : null;
}

/** Applique les modifications, page par page. Chaque page modifiée garde d'abord une version restaurable. */
export async function applyEdits(edits: Edit[], pages: PageMeta[], read?: ReadPrints): Promise<EditedPage[]> {
  await (window as any).amphiFlush?.().catch(() => undefined);
  const byPage = new Map<string, Edit[]>();
  for (const e of edits) byPage.set(e.page, [...(byPage.get(e.page) ?? []), e]);
  const out: EditedPage[] = [];
  const changed: string[] = [];
  for (const [key, list] of byPage) {
    const meta = pages.find((p) => pageKey(p.id) === key.slice(0, PAGE_KEY));
    const row = meta && (await call<{ title: string; content: string } | null>("getPage", { id: meta.id }));
    if (!meta || !row || parseBoard(row.content)) {
      out.push({ pageId: row ? meta!.id : "", title: row?.title || meta?.title || `page ${key}`, applied: 0, missed: list.length, versionId: null });
      continue;
    }
    const prepared = list.map((edit) => ({ edit, fresh: toBlocks(edit.markdown) }));
    const seen = read?.get(meta.id);
    const stored = parse(row.content);
    // Rien à placer : on ne garde pas de version pour rien.
    const possible = placeEdits(stored, prepared, seen).applied > 0;
    const wasEmpty = !stored.length;
    const versionId = possible && !wasEmpty ? await keepVersion(meta.id) : null;
    let result: ReturnType<typeof placeEdits> | null = null;
    const saved = await changePage(meta.id, (blocks) => {
      result = placeEdits(blocks, prepared, seen);
      return result.applied ? result.next : null;
    });
    const { applied, missed, kept, added, removed } = result ?? { applied: 0, missed: list.length, kept: 0, added: [], removed: [] };
    if (saved) changed.push(meta.id);
    out.push({ pageId: meta.id, title: row.title || "Sans titre", applied, missed, kept, versionId, wasEmpty, added, removed });
  }
  if (changed.length) window.dispatchEvent(new CustomEvent("amphi:pages-edited", { detail: changed }));
  return out;
}

const deepIds = (blocks: any[]): string[] => blocks.flatMap((b) => [b.id, ...deepIds(b.children ?? [])]);

/** Défait le travail de l'agent bloc par bloc ; ce que l'étudiant a écrit depuis reste, même dans un bloc de l'agent. */
function revert(current: any[], base: any[], page: EditedPage): any[] {
  const prints = new Map((page.added ?? []).map((a) => [a.id, a.print]));
  const next = current.filter((b) => !prints.has(b.id) || prints.get(b.id) !== printOf(b));
  const present = new Set(deepIds(next));
  const back = new Set(page.removed ?? []);
  base.forEach((block, i) => {
    if (!back.has(block.id) || present.has(block.id)) return;
    // À sa place d'avant : juste après le premier voisin du dessus encore là, sinon avant celui du dessous.
    const above = base.slice(0, i).reverse().find((b) => next.some((n) => n.id === b.id));
    const below = base.slice(i + 1).find((b) => next.some((n) => n.id === b.id));
    const at = above ? next.findIndex((n) => n.id === above.id) + 1 : below ? next.findIndex((n) => n.id === below.id) : 0;
    next.splice(at, 0, block);
    present.add(block.id);
  });
  return next;
}

/** Annule les modifications de l'agent (la version actuelle reste dans l'historique). */
export async function undoEdits(edited: EditedPage[]) {
  await (window as any).amphiFlush?.().catch(() => undefined);
  const done: string[] = [];
  const changed: string[] = [];
  for (const p of edited) {
    if (!p.applied || p.undone || (p.versionId == null && !p.wasEmpty)) continue;
    const version = p.wasEmpty ? { content: "" } : await call<{ title: string; content: string } | null>("getVersion", { id: p.versionId });
    const row = await call<{ title: string; icon: string } | null>("getPage", { id: p.pageId });
    if (!version || !row) continue;
    const base = parse(version.content);
    await call("snapshot", { pageId: p.pageId });
    // Mission d'avant ce suivi bloc par bloc : la page entière revient à sa version gardée.
    if (await changePage(p.pageId, (blocks) => (p.added ? revert(blocks, base, p) : base))) changed.push(p.pageId);
    done.push(p.pageId);
  }
  if (changed.length) window.dispatchEvent(new CustomEvent("amphi:pages-edited", { detail: changed }));
  return edited.map((p) => (done.includes(p.pageId) ? { ...p, undone: true } : p));
}
