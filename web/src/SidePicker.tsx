import "./picker.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { Columns2, Search } from "lucide-react";
import type { FileMeta, PageMeta } from "./bridge";
import { FileGlyph, PageGlyph } from "./icons";
import { knownFiles, loadFiles } from "./fileRefs";
import { fold as normalize } from "./dates";
import { composing, useRealHover } from "./keys";

type Item = { key: string; kind: "file"; file: FileMeta; where: string } | { key: string; kind: "page"; page: PageMeta; where: string };

/**
 * « Ouvrir à côté » : les documents du cours en premier (le PDF du prof à côté de ses notes),
 * puis tous les documents, puis les pages. Une recherche filtre le tout.
 */
export function SidePicker({
  pages,
  currentId,
  onPickFile,
  onPickPage,
  onClose,
}: {
  pages: PageMeta[];
  currentId: string | null;
  onPickFile(file: FileMeta): void;
  onPickPage(page: PageMeta): void;
  onClose(): void;
}) {
  const [files, setFiles] = useState<FileMeta[]>(knownFiles());
  // Documents pas encore lus : on attend pour proposer, sinon les pages s'affichent d'abord et ↵ ouvre autre chose.
  const [ready, setReady] = useState(files.length > 0);
  const early = useRef(false);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const hovered = useRealHover();

  useEffect(() => {
    input.current?.focus();
    let alive = true;
    void loadFiles(true)
      .then((list) => alive && setFiles(list))
      .catch(() => undefined)
      .finally(() => alive && setReady(true));
    return () => {
      alive = false;
    };
  }, []);

  const titleOf = (id: string | null) => (id ? pages.find((p) => p.id === id)?.title || "Sans titre" : "Mes cours");

  const groups = useMemo(() => {
    // Le cours : la page ouverte, son dossier et le dossier au-dessus.
    const chain: string[] = [];
    let at = currentId;
    for (let i = 0; at && i < 3; i++) {
      chain.push(at);
      at = pages.find((p) => p.id === at)?.parentId ?? null;
    }
    const q = normalize(query.trim());
    const match = (s: string) => !q || normalize(s).includes(q);
    const docs = files.filter((f) => match(f.name)).sort((a, b) => Number(b.ext === "pdf") - Number(a.ext === "pdf"));
    const mine = docs.filter((f) => f.pageId && chain.includes(f.pageId));
    const others = docs.filter((f) => !mine.includes(f));
    const pageItems = pages.filter((p) => p.id !== currentId && p.view !== "folder" && match(p.title || "Sans titre")).slice(0, q ? 12 : 6);
    const out: { title: string; items: Item[] }[] = [];
    if (mine.length) out.push({ title: "Documents de ce cours", items: mine.map((f) => ({ key: f.id, kind: "file", file: f, where: titleOf(f.pageId) })) });
    if (others.length) out.push({ title: mine.length ? "Autres documents" : "Documents", items: others.slice(0, q ? 20 : 8).map((f) => ({ key: f.id, kind: "file", file: f, where: titleOf(f.pageId) })) });
    if (pageItems.length) out.push({ title: "Pages", items: pageItems.map((p) => ({ key: p.id, kind: "page", page: p, where: titleOf(p.parentId) })) });
    return out;
  }, [files, pages, currentId, query]);

  const shown = ready ? groups : [];
  const flat = shown.flatMap((g) => g.items);
  useEffect(() => setIndex(0), [query]);
  useEffect(() => {
    list.current?.querySelector(`[data-i="${index}"]`)?.scrollIntoView({ block: "nearest" });
  }, [index]);

  const pick = (item: Item | undefined) => {
    if (!item) return;
    if (item.kind === "file") onPickFile(item.file);
    else onPickPage(item.page);
  };
  // ↵ tapée avant l'arrivée des documents : elle compte dès qu'ils sont là.
  useEffect(() => {
    if (ready && early.current) pick(flat[index]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  let i = -1;
  return (
    <div className="np-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="np-panel sp-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Ouvrir à côté"
        onKeyDown={(e) => {
          if (composing(e)) return;
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            setIndex((n) => Math.max(0, Math.min(n + 1, flat.length - 1)));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setIndex((n) => Math.max(n - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (ready) pick(flat[index]);
            else early.current = true;
          }
        }}
      >
        <header className="np-head">
          <h2>
            <Columns2 size={17} aria-hidden /> Ouvrir à côté
          </h2>
          <p>Un PDF du cours ou une page, à droite de tes notes.</p>
        </header>
        <label className="sp-search">
          <Search size={15} aria-hidden />
          <input ref={input} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Chercher un document ou une page…" aria-label="Chercher" />
        </label>
        <div className="sp-list" ref={list}>
          {ready && flat.length === 0 && (
            <p className="sp-empty">{files.length ? "Aucun résultat." : "Aucun document rangé pour l'instant. Glisse un PDF dans un dossier de cours pour l'ajouter."}</p>
          )}
          {shown.map((g) => (
            <div key={g.title}>
              <div className="np-label">{g.title}</div>
              {g.items.map((item) => {
                i += 1;
                const n = i;
                return (
                  <button key={item.key} data-i={n} className={`np-row sp-row${index === n ? " on" : ""}`} onMouseMove={(e) => hovered(e) && setIndex(n)} onClick={() => pick(item)}>
                    <span className="np-row-icon">{item.kind === "file" ? <FileGlyph ext={item.file.ext} size={17} /> : <PageGlyph page={item.page} folder={false} size={17} />}</span>
                    <span className="np-row-text">
                      <span className="np-title">{item.kind === "file" ? item.file.name : item.page.title || "Sans titre"}</span>
                      <span className="np-hint">{item.where}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        <footer className="np-foot">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> choisir
          </span>
          <span>
            <kbd>↵</kbd> ouvrir à côté
          </span>
          <span>
            <kbd>esc</kbd> annuler
          </span>
        </footer>
      </div>
    </div>
  );
}
