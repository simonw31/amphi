import { useEffect, useMemo, useRef, useState } from "react";
import { call, type PageMeta, type SearchHit } from "./bridge";

export type PaletteAction = { id: string; label: string; hint?: string; run(): void };

type Item =
  | { kind: "action"; key: string; action: PaletteAction }
  | { kind: "page"; key: string; page: PageMeta; snippet?: string };

const normalize = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

/** Affiche un extrait où les mots trouvés sont encadrés par \u0001 et \u0002. */
function Snippet({ text }: { text: string }) {
  const parts = text.split(/(\u0001[^\u0002]*\u0002)/);
  return (
    <>
      {parts.map((part, i) =>
        part.startsWith("\u0001") ? <mark key={i}>{part.slice(1, -1)}</mark> : <span key={i}>{part}</span>,
      )}
    </>
  );
}

export function Palette({
  pages,
  actions,
  pathOf,
  onOpen,
  onClose,
}: {
  pages: PageMeta[];
  actions: PaletteAction[];
  pathOf(id: string): string;
  onOpen(id: string): void;
  onClose(): void;
}) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [index, setIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  // Recherche plein texte (notes + texte lu sur les diapos), légèrement différée.
  useEffect(() => {
    if (query.trim().length < 2) return setHits([]);
    const t = window.setTimeout(() => {
      call<SearchHit[]>("search", { query }).then(setHits).catch(() => setHits([]));
    }, 120);
    return () => window.clearTimeout(t);
  }, [query]);

  const items = useMemo<Item[]>(() => {
    const q = normalize(query.trim());
    if (!q) {
      const recent = [...pages].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6);
      return [
        ...recent.map((page) => ({ kind: "page" as const, key: page.id, page })),
        ...actions.map((action) => ({ kind: "action" as const, key: action.id, action })),
      ];
    }
    const titleMatches = pages.filter((p) => normalize(p.title || "Sans titre").includes(q));
    const seen = new Set(titleMatches.map((p) => p.id));
    const contentMatches = hits
      .filter((h) => !seen.has(h.id))
      .map((h) => ({ page: pages.find((p) => p.id === h.id), snippet: h.snippet }))
      .filter((h): h is { page: PageMeta; snippet: string } => Boolean(h.page));
    const snippets = new Map(hits.map((h) => [h.id, h.snippet]));
    return [
      ...actions.filter((a) => normalize(a.label).includes(q)).map((action) => ({ kind: "action" as const, key: action.id, action })),
      ...titleMatches.map((page) => ({ kind: "page" as const, key: page.id, page, snippet: snippets.get(page.id) })),
      ...contentMatches.map(({ page, snippet }) => ({ kind: "page" as const, key: page.id, page, snippet })),
    ];
  }, [query, pages, actions, hits]);

  useEffect(() => setIndex(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector(".palette-item.selected")?.scrollIntoView({ block: "nearest" });
  }, [index]);

  const choose = (item: Item | undefined) => {
    if (!item) return;
    onClose();
    if (item.kind === "action") item.action.run();
    else onOpen(item.page.id);
  };

  return (
    <div className="palette-backdrop" onMouseDown={onClose}>
      <div className="palette" onMouseDown={(e) => e.stopPropagation()}>
        <input
          autoFocus
          placeholder="Chercher une page, un mot de tes cours ou une commande…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || (e.ctrlKey && e.key === "n")) {
              e.preventDefault();
              setIndex((i) => Math.min(i + 1, items.length - 1));
            } else if (e.key === "ArrowUp" || (e.ctrlKey && e.key === "p")) {
              e.preventDefault();
              setIndex((i) => Math.max(i - 1, 0));
            } else if (e.key === "Enter") {
              e.preventDefault();
              choose(items[index]);
            } else if (e.key === "Escape") {
              e.preventDefault();
              onClose();
            }
          }}
        />
        <div className="palette-list" ref={listRef}>
          {!query.trim() && pages.length > 0 && <div className="palette-group">Récentes</div>}
          {items.map((item, i) => (
            <div
              key={`${item.kind}-${item.key}`}
              className={`palette-item${i === index ? " selected" : ""}`}
              onMouseMove={() => setIndex(i)}
              onClick={() => choose(item)}
            >
              {item.kind === "action" ? (
                <>
                  <span className="palette-icon">↳</span>
                  <span className="palette-label">{item.action.label}</span>
                  {item.action.hint && <kbd>{item.action.hint}</kbd>}
                </>
              ) : (
                <>
                  <span className="palette-icon">{item.page.icon || "📄"}</span>
                  <span className="palette-label">
                    <span>{item.page.title || "Sans titre"}</span>
                    {pathOf(item.page.id) && <span className="palette-path">{pathOf(item.page.id)}</span>}
                    {item.snippet && (
                      <span className="palette-snippet">
                        <Snippet text={item.snippet} />
                      </span>
                    )}
                  </span>
                </>
              )}
            </div>
          ))}
          {items.length === 0 && <div className="palette-empty">Rien trouvé.</div>}
        </div>
      </div>
    </div>
  );
}
