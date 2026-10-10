import { call, type PageMeta } from "./bridge";
import { blocksToText } from "./PageEditor";
import { officeWebToBlocks } from "./onenoteHtml";
import { courseIcon } from "./onboardingStore";

// Import par lot : un dossier préparé (manifest.json + une page HTML par fichier, copiée depuis OneNote pour le web),
// lu une seule fois au lancement. Les pages déjà importées sont mises à jour, jamais dupliquées ; rien n'est supprimé.

type Manifest = {
  /** Dossier d'arrivée à la racine, et les autres noms qu'il peut porter dans Amphi. */
  group: string;
  groupMatch?: string[];
  sections: { name: string; match?: string[]; pages: { title: string; file: string | null }[] }[];
};

const MAP_KEY = "onenote.web.map";
const normalize = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export async function runBundleImport(opts: { refresh(): Promise<unknown>; open(id: string): Promise<void>; flash(message: string): void }) {
  const raw = await call<string | null>("bundleManifest");
  if (!raw) return;
  const manifest = JSON.parse(raw) as Manifest;
  opts.flash("Import de tes cours OneNote…");
  const known = [...((await call<PageMeta[]>("listPages")) ?? [])];
  let map: Record<string, string> = {};
  try {
    map = JSON.parse((await call<string | null>("getPref", { key: MAP_KEY })) ?? "{}") ?? {};
  } catch {
    map = {};
  }

  const names = (main: string, more?: string[]) => new Set([normalize(main), ...(more ?? []).map(normalize)]);
  const ensure = async (parentId: string | null, title: string, accepted: Set<string>, icon: string) => {
    const found = known.find((p) => (p.parentId ?? null) === parentId && accepted.has(normalize(p.title)));
    if (found) return found.id;
    const page = await call<{ id: string }>("createPage", { parentId, title, icon, content: "", view: "folder" });
    known.push({ id: page.id, parentId, title, icon, sort: 0, updatedAt: Date.now() / 1000, view: "folder" } as PageMeta);
    return page.id;
  };

  const groupId = await ensure(null, manifest.group, names(manifest.group, manifest.groupMatch), "🎓");
  const results: { section: string; title: string; status: "créée" | "mise à jour" | "erreur"; blocks: number; chars: number; kept: number; lost: string[]; empty: boolean; error?: string }[] = [];
  let firstId: string | null = null;

  for (const section of manifest.sections) {
    const sectionId = await ensure(groupId, section.name, names(section.name, section.match), courseIcon(section.name));
    for (const page of section.pages) {
      const key = `${section.name}/${page.title}`;
      try {
        const html = page.file ? await call<string | null>("bundleFile", { name: page.file }) : null;
        if (page.file && !html) throw new Error(`fichier introuvable : ${page.file}`);
        const converted = html ? officeWebToBlocks(html) : { blocks: [], kept: 1, lost: [] as string[] };
        let id = map[key] && known.some((p) => p.id === map[key]) ? map[key] : null;
        const status = id ? "mise à jour" : "créée";
        if (id) await call("snapshot", { pageId: id });
        else {
          id = (await call<{ id: string }>("createPage", { parentId: sectionId, title: page.title, icon: "", content: "" })).id;
          known.push({ id, parentId: sectionId, title: page.title, icon: "", sort: 0, updatedAt: Date.now() / 1000, view: "doc" } as PageMeta);
        }
        const plain = blocksToText(converted.blocks);
        await call("savePage", { id, title: page.title, icon: "", content: JSON.stringify(converted.blocks), plain });
        map[key] = id;
        if (!firstId && html) firstId = id;
        results.push({ section: section.name, title: page.title, status, blocks: converted.blocks.length, chars: plain.length, kept: converted.kept, lost: converted.lost, empty: !html });
      } catch (error) {
        results.push({ section: section.name, title: page.title, status: "erreur", blocks: 0, chars: 0, kept: 0, lost: [], empty: false, error: error instanceof Error ? error.message : String(error) });
      }
    }
  }

  await call("setPref", { key: MAP_KEY, value: JSON.stringify(map) });
  await call("bundleDone", { report: JSON.stringify({ at: new Date().toISOString(), group: manifest.group, results }, null, 2) });
  await opts.refresh();
  const ok = results.filter((r) => r.status !== "erreur").length;
  opts.flash(`OneNote importé : ${ok} page${ok > 1 ? "s" : ""} sur ${results.length} dans « ${manifest.group} ».`);
  if (firstId) await opts.open(firstId);
}
