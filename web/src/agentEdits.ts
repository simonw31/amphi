// Modifications directes des pages par un agent. L'agent ne touche à rien lui-même : il reçoit les pages avec un repère
// devant chaque bloc, décrit ses changements dans un format simple, et c'est Amphi qui les applique, après avoir gardé
// une version de chaque page (annulable d'un clic).
import { call, type PageMeta } from "./bridge";
import { boardText, parseBoard } from "./boardData";
import { blocksMarkdown } from "./exportDoc";
import { resultToBlocks } from "./importer";
import { blocksToText } from "./PageEditor";

export type EditAction = "replace" | "insert_after" | "insert_before" | "delete";
export type Edit = { page: string; block: string; action: EditAction; markdown: string };

/** Ce qui a été fait sur une page, gardé dans l'historique de la mission. */
export type EditedPage = { pageId: string; title: string; applied: number; missed: number; versionId: number | null; wasEmpty?: boolean; undone?: boolean };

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

/** Texte d'une page avec un repère ⟦page:bloc⟧ devant chaque bloc de premier niveau. */
export async function anchoredSource(page: PageMeta) {
  const row = await call<{ content: string } | null>("getPage", { id: page.id });
  // Un tableau blanc se lit mais ne se modifie pas par ce moyen.
  const board = parseBoard(row?.content);
  if (board) return { title: `${page.title || "Sans titre"} (tableau blanc, lecture seule)`, text: boardText(board) || "(tableau sans texte)" };
  const blocks = parse(row?.content ?? "");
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

/** Sépare le résumé des modifications proposées. */
export function parseEdits(text: string): { summary: string; edits: Edit[] } {
  const edits: Edit[] = [];
  const re = /<<<EDIT\s+([^>]*)>>>\n?([\s\S]*?)<<<FIN EDIT>>>/g;
  for (const m of text.matchAll(re)) {
    const attrs = Object.fromEntries([...m[1].matchAll(/(\w+)\s*=\s*"?([^\s"]+)"?/g)].map((a) => [a[1].toLowerCase(), a[2]]));
    const action = (attrs.action ?? "replace").toLowerCase() as EditAction;
    const page = (attrs.page ?? "").replace(/-/g, "");
    const block = (attrs.bloc ?? attrs.block ?? "").replace(/-/g, "");
    if (!page || !["replace", "insert_after", "insert_before", "delete"].includes(action)) continue;
    edits.push({ page, block, action, markdown: m[2].replace(/⟦[^⟧]*⟧\n?/g, "").trim() });
  }
  const cut = text.indexOf("<<<EDIT");
  const summary = (cut >= 0 ? text.slice(0, cut) : text).replace(/⟦[^⟧]*⟧/g, "").trim();
  return { summary, edits };
}

/** Le résumé seul, pour l'affichage (y compris pendant l'écriture). */
export const summaryOnly = (text: string) => {
  const cut = text.indexOf("<<<EDIT");
  return (cut >= 0 ? text.slice(0, cut) : text).replace(/⟦[^⟧]*⟧/g, "").trimEnd();
};

const toBlocks = (markdown: string) => (markdown.trim() ? resultToBlocks({ name: "", kind: "markdown", text: markdown }) : []);

/** Applique les modifications, page par page. Chaque page modifiée garde d'abord une version restaurable. */
export async function applyEdits(edits: Edit[], pages: PageMeta[]): Promise<EditedPage[]> {
  await (window as any).amphiFlush?.().catch(() => undefined);
  const byPage = new Map<string, Edit[]>();
  for (const e of edits) byPage.set(e.page, [...(byPage.get(e.page) ?? []), e]);
  const out: EditedPage[] = [];
  for (const [key, list] of byPage) {
    const meta = pages.find((p) => pageKey(p.id) === key.slice(0, PAGE_KEY));
    if (!meta) {
      out.push({ pageId: "", title: `page ${key}`, applied: 0, missed: list.length, versionId: null });
      continue;
    }
    const row = await call<{ title: string; icon: string; content: string } | null>("getPage", { id: meta.id });
    if (!row) continue;
    if (parseBoard(row.content)) {
      out.push({ pageId: meta.id, title: row.title || "Sans titre", applied: 0, missed: list.length, versionId: null });
      continue;
    }
    let blocks = parse(row.content);
    let applied = 0;
    let missed = 0;
    for (const e of list) {
      const index = e.block === "début" || e.block === "debut" || !e.block ? -1 : blocks.findIndex((b) => blockKey(b.id ?? "").startsWith(e.block.slice(0, BLOCK_KEY)));
      const fresh = toBlocks(e.markdown);
      if (index < 0) {
        // Page vide (ou repère « début ») : le contenu va en tête de page. Un repère inconnu, lui, est compté comme manqué.
        if ((e.block === "début" || e.block === "debut" || !e.block) && e.action !== "delete" && fresh.length) {
          blocks = [...fresh, ...blocks];
          applied++;
        } else missed++;
        continue;
      }
      if (e.action === "delete") blocks.splice(index, 1);
      else if (e.action === "insert_after") blocks.splice(index + 1, 0, ...fresh);
      else if (e.action === "insert_before") blocks.splice(index, 0, ...fresh);
      else if (fresh.length) blocks.splice(index, 1, ...fresh);
      else {
        missed++;
        continue;
      }
      applied++;
    }
    let versionId: number | null = null;
    const wasEmpty = !row.content || !parse(row.content).length;
    if (applied) {
      if (!wasEmpty) {
        const before = Date.now() / 1000 - 2;
        await call("snapshot", { pageId: meta.id });
        const latest = (await call<{ id: number; createdAt: number }[] | null>("listVersions", { pageId: meta.id }))?.[0];
        versionId = latest && latest.createdAt >= before ? latest.id : null;
      }
      await call("savePage", { id: meta.id, title: row.title, icon: row.icon, content: JSON.stringify(blocks), plain: blocksToText(blocks) });
    }
    out.push({ pageId: meta.id, title: row.title || "Sans titre", applied, missed, versionId, wasEmpty });
  }
  const changed = out.filter((p) => p.applied).map((p) => p.pageId);
  if (changed.length) window.dispatchEvent(new CustomEvent("amphi:pages-edited", { detail: changed }));
  return out;
}

/** Remet chaque page dans l'état d'avant les modifications (la version actuelle reste dans l'historique). */
export async function undoEdits(edited: EditedPage[]) {
  await (window as any).amphiFlush?.().catch(() => undefined);
  const done: string[] = [];
  for (const p of edited) {
    if (!p.applied || p.undone || (p.versionId == null && !p.wasEmpty)) continue;
    const version = p.wasEmpty ? { content: "" } : await call<{ title: string; content: string } | null>("getVersion", { id: p.versionId });
    const row = await call<{ title: string; icon: string } | null>("getPage", { id: p.pageId });
    if (!version || !row) continue;
    await call("snapshot", { pageId: p.pageId });
    await call("savePage", { id: p.pageId, title: row.title, icon: row.icon, content: version.content, plain: blocksToText(parse(version.content)) });
    done.push(p.pageId);
  }
  if (done.length) window.dispatchEvent(new CustomEvent("amphi:pages-edited", { detail: done }));
  return edited.map((p) => (done.includes(p.pageId) ? { ...p, undone: true } : p));
}
