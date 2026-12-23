import "./onenote.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, ChevronRight, ExternalLink, FolderTree, KeyRound, RotateCcw, X } from "lucide-react";
import { call, type PageMeta } from "./bridge";
import { blocksToText } from "./PageEditor";
import { onenoteToBlocks } from "./onenoteHtml";
import { courseIcon } from "./onboardingStore";

// Import des cours OneNote : la version en ligne (Microsoft Graph), structure et contenu, avec un bilan vérifiable.

type GPage = { id: string; title: string; level: number; created: string; modified: string };
type GSection = { id: string; name: string; pages: GPage[] };
type GGroup = { id: string; name: string; sections: GSection[]; groups: GGroup[] };
type GNotebook = GGroup;

type Job = { section: GSection; path: string[]; page: GPage; index: number };
type Result = {
  job: Job;
  status: "ok" | "error";
  images: number;
  failedImages: number;
  attachments: number;
  blocks: number;
  /** Part du texte OneNote retrouvée dans la page Amphi (1 = tout). */
  kept?: number;
  lost?: string[];
  error?: string;
  pageId?: string;
};

const GRAPH_EXPLORER = "https://developer.microsoft.com/graph/graph-explorer";
const MAP_KEY = "onenote.map";

const normalize = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

function allSections(node: GGroup, path: string[] = []): { section: GSection; path: string[] }[] {
  return [...node.sections.map((section) => ({ section, path })), ...node.groups.flatMap((g) => allSections(g, [...path, g.name]))];
}

export function OneNoteImport({ pages, onClose, onDone }: { pages: PageMeta[]; onClose(): void; onDone(openId?: string): void }) {
  const [token, setToken] = useState("");
  const [step, setStep] = useState<"connect" | "choose" | "import" | "report">("connect");
  const [tree, setTree] = useState<GNotebook[]>([]);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Result[]>([]);
  const [current, setCurrent] = useState<string>("");
  const cancelled = useRef(false);

  const sections = useMemo(() => tree.flatMap((nb) => allSections(nb, [nb.name])), [tree]);
  const jobs: Job[] = useMemo(
    () => sections.filter(({ section }) => chosen.has(section.id)).flatMap(({ section, path }) => section.pages.map((page, index) => ({ section, path, page, index }))),
    [sections, chosen],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const connect = async () => {
    setBusy(true);
    setError("");
    try {
      const list = await call<GNotebook[]>("onenoteTree", { token: token.trim() });
      setTree(list ?? []);
      // Présélection : les groupes qui désignent une année ou un semestre (« M1 », « L3 », « S1 », « Semestre 1 »…), sinon tout.
      const flat = (list ?? []).flatMap((nb) => allSections(nb, [nb.name]));
      const term = flat.filter(({ path }) => path.slice(1).some((p) => /\b(?:[lm][1-5]|s[1-9]|semestre\s*\d|\d(?:e|er|ème)\s+ann[ée]e)\b/i.test(p)));
      setChosen(new Set((term.length ? term : flat).map(({ section }) => section.id)));
      setStep("choose");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  /** Dossier d'arrivée : « Cours » › groupe (ex. « Semestre 1 ») › section, en réutilisant les pages qui existent déjà. */
  const ensureFolder = async (parentId: string | null, title: string, icon: string, known: PageMeta[], view: "doc" | "folder" = "doc") => {
    const found = known.find((p) => p.parentId === parentId && normalize(p.title) === normalize(title));
    if (found) return found.id;
    const page = await call<{ id: string }>("createPage", { parentId, title, icon, content: "", view });
    known.push({ id: page.id, parentId, title, icon, sort: 0, updatedAt: Date.now() / 1000, view } as PageMeta);
    return page.id;
  };

  const run = async (only?: Job[]) => {
    setStep("import");
    setBusy(true);
    cancelled.current = false;
    const todo = only ?? jobs;
    // Relu à chaque passage : « Réessayer les échecs » doit voir ce que le premier vient de créer.
    const known = [...((await call<PageMeta[] | null>("listPages").catch(() => null)) ?? pages)];
    let map: Record<string, string> = {};
    try {
      map = JSON.parse((await call<string | null>("getPref", { key: MAP_KEY })) ?? "{}") ?? {};
    } catch {
      map = {};
    }
    // Plusieurs pages « Cours » à la racine : on prend celle qui contient le plus de choses.
    const roots = known.filter((p) => !p.parentId && normalize(p.title) === "cours");
    const root = roots.length
      ? roots.sort((a, b) => known.filter((p) => p.parentId === b.id).length - known.filter((p) => p.parentId === a.id).length)[0].id
      : await ensureFolder(null, "Cours", "🎓", known, "folder");
    const containers = new Map<string, string>();
    const out: Result[] = only ? results.filter((r) => !only.some((j) => j.page.id === r.job.page.id)) : [];
    const saveMap = () => call("setPref", { key: MAP_KEY, value: JSON.stringify(map) });
    // Sous-pages OneNote (niveaux 1, 2) : rangées sous la page qui les précède, importée à l'instant ou auparavant.
    const parentOf = (job: Job) => {
      const above = job.section.pages.slice(0, job.index).reverse().find((p) => p.level < job.page.level);
      return above && known.some((p) => p.id === map[above.id]) ? map[above.id] : null;
    };

    for (const job of todo) {
      if (cancelled.current) break;
      setCurrent(`${job.section.name} › ${job.page.title || "Sans titre"}`);
      try {
        const key = [...job.path.slice(1), job.section.name].join("/");
        let sectionId = containers.get(key);
        // Section déjà importée : on la retrouve par ses pages, même si elle a été renommée ou déplacée.
        if (!sectionId) {
          const previous = todo.concat(jobs).find((j) => j.section.id === job.section.id && j.page.level === 0 && map[j.page.id] && known.some((p) => p.id === map[j.page.id]));
          const parent = previous && known.find((p) => p.id === map[previous.page.id])?.parentId;
          if (parent) {
            sectionId = parent;
            containers.set(key, parent);
          }
        }
        if (!sectionId) {
          let parent = root;
          for (const group of job.path.slice(1)) parent = await ensureFolder(parent, group, "📂", known, "folder");
          sectionId = await ensureFolder(parent, job.section.name, courseIcon(job.section.name), known);
          containers.set(key, sectionId);
        }
        const parentId = parentOf(job) ?? sectionId;

        // Déjà importée (et toujours là) : mise à jour au lieu d'un doublon.
        let pageId = map[job.page.id];
        if (!pageId || !known.some((p) => p.id === pageId)) {
          const created = await call<{ id: string }>("createPage", { parentId, title: job.page.title || "Sans titre", icon: "", content: "" });
          pageId = created.id;
          // Noté tout de suite : si la lecture échoue, un nouvel essai remplit cette page au lieu d'en créer une autre.
          map[job.page.id] = pageId;
          known.push({ id: pageId, parentId, title: job.page.title, icon: "", sort: 0, updatedAt: Date.now() / 1000, view: "doc" } as PageMeta);
        } else {
          await call("snapshot", { pageId });
        }

        const fetched = await call<{ html: string; images: number; failedImages: number; attachments: number }>("onenotePage", { token: token.trim(), id: job.page.id, pageId });
        const { blocks, kept, lost } = onenoteToBlocks(fetched.html);
        await call("savePage", { id: pageId, title: job.page.title || "Sans titre", icon: "", content: JSON.stringify(blocks), plain: blocksToText(blocks) });
        out.push({ job, status: "ok", images: fetched.images, failedImages: fetched.failedImages, attachments: fetched.attachments, blocks: blocks.length, kept, lost, pageId });
      } catch (e) {
        out.push({ job, status: "error", images: 0, failedImages: 0, attachments: 0, blocks: 0, error: e instanceof Error ? e.message : String(e) });
        // Jeton expiré : inutile de continuer, on le dit tout de suite.
        if (/expir|401/i.test(String(e))) {
          setResults([...out]);
          await saveMap();
          break;
        }
      }
      setResults([...out]);
      await saveMap();
    }
    // La liste des pages se met à jour même si on ferme ce bilan sans « Voir mes cours ».
    window.dispatchEvent(new CustomEvent("amphi-pages-changed"));
    setBusy(false);
    setCurrent("");
    setStep("report");
  };

  const ok = results.filter((r) => r.status === "ok");
  const failed = results.filter((r) => r.status === "error");
  // Pages où du texte ou un élément n'a pas suivi : à ouvrir pour vérifier.
  const doubtful = ok.filter((r) => (r.kept ?? 1) < 0.97 || r.failedImages > 0 || (r.lost?.length ?? 0) > 0);
  const totals = ok.reduce((t, r) => ({ images: t.images + r.images, failedImages: t.failedImages + r.failedImages, attachments: t.attachments + r.attachments }), { images: 0, failedImages: 0, attachments: 0 });
  const bySection = useMemo(() => {
    const map = new Map<string, { name: string; expected: number; ok: number }>();
    for (const job of jobs) {
      const entry = map.get(job.section.id) ?? { name: job.section.name, expected: 0, ok: 0 };
      entry.expected++;
      if (results.some((r) => r.job.page.id === job.page.id && r.status === "ok")) entry.ok++;
      map.set(job.section.id, entry);
    }
    return [...map.values()];
  }, [jobs, results]);

  return (
    <div className="overlay" onMouseDown={() => !busy && onClose()}>
      <div className="on-dialog" role="dialog" aria-label="Importer depuis OneNote" onMouseDown={(e) => e.stopPropagation()}>
        <header className="on-head">
          <span className="on-logo" aria-hidden>
            N
          </span>
          <h2>Importer depuis OneNote</h2>
          {!busy && (
            <button className="on-icon" onClick={onClose} aria-label="Fermer">
              <X size={16} />
            </button>
          )}
        </header>

        {step === "connect" && (
          <div className="on-body">
            <p className="on-lead">Amphi lit tes blocs-notes en ligne, dans leur dernière version : pages, sous-pages, mise en forme, tableaux, images et pièces jointes.</p>
            <ol className="on-steps">
              <li>
                Ouvre{" "}
                <button className="on-link" onClick={() => call("openURL", { url: GRAPH_EXPLORER })}>
                  Graph Explorer <ExternalLink size={12} />
                </button>{" "}
                (l'outil officiel de Microsoft), clique sur <b>Sign in</b> en haut à droite et connecte-toi avec le compte de ton OneNote.
              </li>
              <li>
                Sous la barre de requête, onglet <b>Modify permissions</b> : trouve <code>Notes.Read</code>, clique sur <b>Consent</b> et accepte.
              </li>
              <li>
                Onglet <b>Access token</b> : copie le jeton et colle-le ici. Il ne sert que pendant l'import et n'est jamais enregistré.
              </li>
            </ol>
            <label className="on-token">
              <KeyRound size={15} />
              <input type="password" autoFocus value={token} placeholder="Jeton d'accès Microsoft" onChange={(e) => setToken(e.target.value)} onKeyDown={(e) => e.key === "Enter" && token.trim() && void connect()} />
            </label>
            {error && <p className="on-error">{error}</p>}
            <footer className="on-foot">
              <button className="on-primary" disabled={!token.trim() || busy} onClick={() => void connect()}>
                {busy ? <span className="mini-ring" /> : null} {busy ? "Lecture des blocs-notes…" : "Se connecter"}
              </button>
            </footer>
          </div>
        )}

        {step === "choose" && (
          <div className="on-body">
            <p className="on-lead">Choisis ce qu'il faut importer. Tout arrive dans « Cours », rangé comme dans OneNote.</p>
            <div className="on-tree">
              {tree.map((nb) => (
                <Tree key={nb.id} node={nb} depth={0} chosen={chosen} setChosen={setChosen} />
              ))}
            </div>
            <footer className="on-foot">
              <span className="on-count">
                {jobs.length} page{jobs.length > 1 ? "s" : ""} · {chosen.size} section{chosen.size > 1 ? "s" : ""}
              </span>
              <button className="on-primary" disabled={!jobs.length} onClick={() => void run()}>
                Importer
              </button>
            </footer>
          </div>
        )}

        {step === "import" && (
          <div className="on-body">
            <div className="on-progress">
              <div className="on-bar">
                <span style={{ width: `${(results.length / Math.max(1, jobs.length)) * 100}%` }} />
              </div>
              <div className="on-now">
                <span className="mini-ring" /> <span className="ellipsis">{current || "Préparation…"}</span>
                <span className="on-count">
                  {results.length}/{jobs.length}
                </span>
              </div>
            </div>
            <div className="on-log">
              {results
                .slice()
                .reverse()
                .slice(0, 8)
                .map((r) => (
                  <div key={r.job.page.id} className={`on-log-row ${r.status}`}>
                    {r.status === "ok" ? <Check size={13} /> : <AlertTriangle size={13} />}
                    <span className="ellipsis">{r.job.page.title || "Sans titre"}</span>
                    <small>{r.status === "ok" ? `${r.blocks} blocs${r.images ? ` · ${r.images} img` : ""}` : "échec"}</small>
                  </div>
                ))}
            </div>
            <footer className="on-foot">
              <button className="on-ghost" onClick={() => (cancelled.current = true)}>
                Arrêter
              </button>
            </footer>
          </div>
        )}

        {step === "report" && (
          <div className="on-body">
            <div className={`on-verdict${failed.length || doubtful.length ? " warn" : ""}`}>
              {failed.length || doubtful.length ? <AlertTriangle size={18} /> : <Check size={18} />}
              <div>
                <strong>
                  {ok.length} page{ok.length > 1 ? "s" : ""} importée{ok.length > 1 ? "s" : ""} sur {jobs.length}
                </strong>
                <span>
                  {doubtful.length ? "" : "Tout le texte est là · "}
                  {totals.images} image{totals.images > 1 ? "s" : ""}
                  {totals.attachments ? ` · ${totals.attachments} pièce${totals.attachments > 1 ? "s" : ""} jointe${totals.attachments > 1 ? "s" : ""}` : ""}
                  {totals.failedImages ? ` · ${totals.failedImages} image${totals.failedImages > 1 ? "s" : ""} manquante${totals.failedImages > 1 ? "s" : ""}` : ""}
                </span>
              </div>
            </div>
            <table className="on-table">
              <thead>
                <tr>
                  <th>Section</th>
                  <th>OneNote</th>
                  <th>Amphi</th>
                </tr>
              </thead>
              <tbody>
                {bySection.map((s) => (
                  <tr key={s.name} className={s.ok < s.expected ? "short" : ""}>
                    <td>{s.name}</td>
                    <td>{s.expected}</td>
                    <td>
                      {s.ok} {s.ok === s.expected ? <Check size={12} /> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {doubtful.length > 0 && (
              <div className="on-failed">
                <div className="on-subtitle">À vérifier</div>
                {doubtful.map((r) => (
                  <button key={r.job.page.id} className="on-log-row warn" onClick={() => onDone(r.pageId)}>
                    <AlertTriangle size={13} />
                    <span className="ellipsis">
                      {r.job.section.name} › {r.job.page.title || "Sans titre"}
                    </span>
                    <small className="ellipsis">
                      {[
                        (r.kept ?? 1) < 0.97 ? `${Math.round((r.kept ?? 1) * 100)} % du texte` : "",
                        r.failedImages ? `${r.failedImages} image${r.failedImages > 1 ? "s" : ""} manquante${r.failedImages > 1 ? "s" : ""}` : "",
                        ...(r.lost ?? []),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </button>
                ))}
              </div>
            )}
            {failed.length > 0 && (
              <div className="on-failed">
                {failed.map((r) => (
                  <div key={r.job.page.id} className="on-log-row error">
                    <AlertTriangle size={13} />
                    <span className="ellipsis">
                      {r.job.section.name} › {r.job.page.title || "Sans titre"}
                    </span>
                    <small className="ellipsis">{r.error}</small>
                  </div>
                ))}
              </div>
            )}
            <footer className="on-foot">
              {failed.length > 0 && (
                <button className="on-ghost" onClick={() => void run(failed.map((r) => r.job))}>
                  <RotateCcw size={14} /> Réessayer les échecs
                </button>
              )}
              <button className="on-primary" onClick={() => onDone(ok[0]?.pageId)}>
                <FolderTree size={15} /> Voir mes cours
              </button>
            </footer>
          </div>
        )}
      </div>
    </div>
  );
}

function Tree({ node, depth, chosen, setChosen }: { node: GGroup; depth: number; chosen: Set<string>; setChosen(fn: (s: Set<string>) => Set<string>): void }) {
  const [open, setOpen] = useState(true);
  const ids = allSections(node).map(({ section }) => section.id);
  const count = ids.filter((id) => chosen.has(id)).length;
  const toggleAll = () =>
    setChosen((prev) => {
      const next = new Set(prev);
      const on = count < ids.length;
      ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
      return next;
    });
  return (
    <div className="on-node">
      <div className="on-row group" style={{ paddingLeft: 8 + depth * 18 }}>
        <button className={`on-twisty${open ? " open" : ""}`} onClick={() => setOpen(!open)} aria-label={open ? "Replier" : "Déplier"}>
          <ChevronRight size={12} />
        </button>
        <button className={`on-box${count === ids.length && ids.length ? " on" : count ? " some" : ""}`} onClick={toggleAll} aria-label={node.name}>
          <Check size={10} strokeWidth={3.5} />
        </button>
        <span className="on-name">{node.name}</span>
      </div>
      {open && (
        <>
          {node.groups.map((g) => (
            <Tree key={g.id} node={g} depth={depth + 1} chosen={chosen} setChosen={setChosen} />
          ))}
          {node.sections.map((s) => (
            <div key={s.id} className="on-row" style={{ paddingLeft: 26 + (depth + 1) * 18 }}>
              <button
                className={`on-box${chosen.has(s.id) ? " on" : ""}`}
                onClick={() =>
                  setChosen((prev) => {
                    const next = new Set(prev);
                    if (next.has(s.id)) next.delete(s.id);
                    else next.add(s.id);
                    return next;
                  })
                }
                aria-label={s.name}
              >
                <Check size={10} strokeWidth={3.5} />
              </button>
              <span className="on-icon-emoji" aria-hidden>
                {courseIcon(s.name)}
              </span>
              <span className="on-name">{s.name}</span>
              <span className="on-count">
                {s.pages.length} page{s.pages.length > 1 ? "s" : ""}
              </span>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
