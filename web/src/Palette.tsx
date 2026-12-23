import { useEffect, useMemo, useRef, useState } from "react";
import { fold as normalize } from "./dates";
import { composing, useRealHover } from "./keys";
import { CheckSquare, Columns2, CornerDownLeft, FilePlus2, Globe, Search, Zap } from "lucide-react";
import { call, type PageMeta, type SearchHit } from "./bridge";
import { FileGlyph, PageGlyph } from "./icons";
import { markStep } from "./onboardingStore";

export type PaletteAction = { id: string; label: string; hint?: string; run(): void };

type Item =
  | { kind: "action"; key: string; action: PaletteAction }
  | { kind: "create"; key: string; label: string; icon: React.ReactNode; run(): void }
  | { kind: "page"; key: string; page: PageMeta; snippet?: string }
  | { kind: "file"; key: string; hit: SearchHit };

const keyOf = (item: Item) => `${item.kind}-${item.key}`;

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
  onOpenFile,
  onClose,
  mode = "open",
  onCreatePage,
  onCreateTask,
  onAsk,
}: {
  pages: PageMeta[];
  actions: PaletteAction[];
  pathOf(id: string): string;
  onOpen(id: string): void;
  onOpenFile(id: string): void;
  onClose(): void;
  mode?: "open" | "side";
  onCreatePage?(title: string): void;
  onCreateTask?(text: string): void;
  onAsk?(text: string): void;
}) {
  const [query, setQuery] = useState("");
  // Résultats, avec la recherche à laquelle ils répondent : les anciens restent affichés en attendant les nouveaux.
  const [found, setFound] = useState<{ query: string; hits: SearchHit[] }>({ query: "", hits: [] });
  const hits = found.hits;
  // Élément choisi aux flèches ou à la souris (null : le premier). On retient l'élément, pas son rang :
  // des résultats qui arrivent au-dessus ne font pas sauter la sélection sur un autre.
  const [picked, setPicked] = useState<string | null>(null);
  // ↵ tapé avant la réponse de la recherche : on ouvre le premier résultat dès qu'elle arrive.
  const [eager, setEager] = useState(false);
  const hovered = useRealHover();
  const listRef = useRef<HTMLDivElement>(null);

  // Recherche plein texte (notes, texte des diapos, PDF et documents), légèrement différée.
  useEffect(() => {
    if (query.trim().length < 2) return setFound({ query, hits: [] });
    let alive = true;
    const t = window.setTimeout(() => {
      call<SearchHit[]>("search", { query })
        .catch((): SearchHit[] => [])
        .then((list) => alive && setFound({ query, hits: list ?? [] }));
    }, 120);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [query]);
  const pending = query.trim().length >= 2 && found.query !== query;

  const isFolder = (p: PageMeta) => p.view === "folder" || pages.some((c) => c.parentId === p.id);

  const groups = useMemo<{ title: string; items: Item[] }[]>(() => {
    const q = normalize(query.trim());
    const raw = query.trim();
    // Ce que tu tapes peut devenir une page, une tâche ou une question.
    const create: Item[] = raw
      ? [
          ...(onCreatePage ? [{ kind: "create" as const, key: "page", label: `Créer la page « ${raw} »`, icon: <FilePlus2 size={15} />, run: () => onCreatePage(raw) }] : []),
          ...(onCreateTask && mode === "open" ? [{ kind: "create" as const, key: "task", label: `Créer la tâche « ${raw} »`, icon: <CheckSquare size={15} />, run: () => onCreateTask(raw) }] : []),
          ...(onAsk && mode === "open" ? [{ kind: "create" as const, key: "ask", label: `Demander à l'IA (avec le web) : « ${raw} »`, icon: <Globe size={15} />, run: () => onAsk(raw) }] : []),
        ]
      : [];
    if (mode === "side" && !q) {
      const recent = [...pages].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 10);
      return [{ title: "Ouvrir à côté", items: recent.map((page) => ({ kind: "page" as const, key: page.id, page })) }];
    }
    if (!q) {
      const recent = [...pages].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6);
      return [
        { title: "Récentes", items: recent.map((page) => ({ kind: "page" as const, key: page.id, page })) },
        { title: "Commandes", items: actions.slice(0, 8).map((action) => ({ kind: "action" as const, key: action.id, action })) },
      ];
    }
    const titleMatches = pages.filter((p) => normalize(p.title || "Sans titre").includes(q));
    const seen = new Set(titleMatches.map((p) => p.id));
    const snippets = new Map(hits.filter((h) => h.kind !== "file").map((h) => [h.id, h.snippet]));
    const contentMatches = hits
      .filter((h) => h.kind !== "file" && !seen.has(h.id))
      .map((h) => ({ page: pages.find((p) => p.id === h.id), snippet: h.snippet }))
      .filter((h): h is { page: PageMeta; snippet: string } => Boolean(h.page));
    return [
      { title: "Pages", items: titleMatches.map((page) => ({ kind: "page" as const, key: page.id, page, snippet: snippets.get(page.id) })) },
      { title: "Dans tes notes", items: contentMatches.map(({ page, snippet }) => ({ kind: "page" as const, key: page.id, page, snippet })) },
      { title: "Documents", items: hits.filter((h) => h.kind === "file").map((hit) => ({ kind: "file" as const, key: hit.id, hit })) },
      ...(mode === "open"
        ? [{ title: "Commandes", items: actions.filter((a) => normalize(a.label).includes(q)).map((action) => ({ kind: "action" as const, key: action.id, action })) }]
        : []),
      { title: "Créer", items: create },
    ].filter((g) => g.items.length);
  }, [query, pages, actions, hits, mode, onCreatePage, onCreateTask, onAsk]);

  const items: Item[] = groups.flatMap((g) => g.items);

  const index = Math.max(0, picked ? items.findIndex((i) => keyOf(i) === picked) : 0);
  useEffect(() => markStep("palette"), []);
  useEffect(() => {
    listRef.current?.querySelector(".palette-item.selected")?.scrollIntoView({ block: "nearest" });
  }, [index, picked]);

  const choose = (item: Item | undefined) => {
    if (!item) return;
    onClose();
    if (item.kind === "action") item.action.run();
    else if (item.kind === "create") item.run();
    else if (item.kind === "file") onOpenFile(item.hit.id);
    else onOpen(item.page.id);
  };

  const enter = () => {
    const first = items[index];
    // Titre de page ou choix fait à la main : tout de suite. Sinon la note cherchée peut encore arriver.
    if (pending && !picked && !(first?.kind === "page" && groups[0].title === "Pages")) return setEager(true);
    choose(first);
  };
  useEffect(() => {
    if (!eager || pending) return;
    setEager(false);
    choose(items[index]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eager, pending]);

  const move = (delta: number) => {
    const next = items[Math.max(0, Math.min(items.length - 1, index + delta))];
    if (next) setPicked(keyOf(next));
  };

  let position = -1;

  return (
    <div className="palette-backdrop" onMouseDown={onClose}>
      <div className="palette" onMouseDown={(e) => e.stopPropagation()}>
        <div className="palette-input">
          {mode === "side" ? <Columns2 size={18} /> : <Search size={18} />}
          <input
            autoFocus
            placeholder={mode === "side" ? "Ouvrir à côté : une page ou un document…" : "Chercher une page, un mot, une commande… ou créer une page, une tâche"}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPicked(null);
              setEager(false);
            }}
            onKeyDown={(e) => {
              if (composing(e)) return;
              if (e.key === "ArrowDown" || (e.ctrlKey && e.key === "n")) {
                e.preventDefault();
                move(1);
              } else if (e.key === "ArrowUp" || (e.ctrlKey && e.key === "p")) {
                e.preventDefault();
                move(-1);
              } else if (e.key === "Enter") {
                e.preventDefault();
                enter();
              } else if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              }
            }}
          />
        </div>
        <div className="palette-list" ref={listRef}>
          {groups.map((group) => (
            <div key={group.title}>
              <div className="palette-group">{group.title}</div>
              {group.items.map((item) => {
                position += 1;
                const i = position;
                return (
                  <div
                    key={keyOf(item)}
                    className={`palette-item${i === index ? " selected" : ""}`}
                    onMouseMove={(e) => hovered(e) && setPicked(keyOf(item))}
                    onClick={() => choose(item)}
                  >
                    {item.kind === "create" ? (
                      <>
                        <span className="palette-icon">{item.icon}</span>
                        <span className="palette-label">{item.label}</span>
                      </>
                    ) : item.kind === "action" ? (
                      <>
                        <span className="palette-icon">
                          <Zap size={15} />
                        </span>
                        <span className="palette-label">{item.action.label}</span>
                        {item.action.hint && <kbd>{item.action.hint}</kbd>}
                      </>
                    ) : item.kind === "file" ? (
                      <>
                        <span className="palette-icon">
                          <FileGlyph ext={item.hit.ext ?? ""} size={16} />
                        </span>
                        <span className="palette-label">
                          <span>{item.hit.title}</span>
                          {item.hit.pageId && <span className="palette-path">{[pathOf(item.hit.pageId), pages.find((p) => p.id === item.hit.pageId)?.title].filter(Boolean).join(" / ")}</span>}
                          {item.hit.snippet && (
                            <span className="palette-snippet">
                              <Snippet text={item.hit.snippet} />
                            </span>
                          )}
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="palette-icon">
                          <PageGlyph page={item.page} folder={isFolder(item.page)} size={16} />
                        </span>
                        <span className="palette-label">
                          <span>{item.page.title || "Sans titre"}</span>
                          {pathOf(item.page.id) && <span className="palette-path">{pathOf(item.page.id)}</span>}
                          {"snippet" in item && item.snippet && (
                            <span className="palette-snippet">
                              <Snippet text={item.snippet} />
                            </span>
                          )}
                        </span>
                      </>
                    )}
                    {i === index && item.kind !== "action" && <CornerDownLeft size={14} className="palette-enter" />}
                  </div>
                );
              })}
            </div>
          ))}
          {items.length === 0 && <div className="palette-empty">Rien trouvé.</div>}
        </div>
      </div>
    </div>
  );
}
