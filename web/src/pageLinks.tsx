import { useEffect, useState, useSyncExternalStore } from "react";
import { createReactInlineContentSpec } from "@blocknote/react";
import { CornerDownRight, FilePlus2 } from "lucide-react";
import { call, type PageMeta } from "./bridge";
import { PageGlyph } from "./icons";
import { markStep } from "./onboardingStore";

// ---------------------------------------------------------------------------
// Pages connues (pour afficher le titre à jour d'un lien, même après un renommage)

let known: PageMeta[] = [];
const listeners = new Set<() => void>();

export function setLinkPages(pages: PageMeta[]) {
  known = pages;
  listeners.forEach((l) => l());
}

function useKnownPages() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => known,
  );
}

/** Ouvre une page depuis n'importe où (App écoute cet événement). */
export const openPage = (id: string) => window.dispatchEvent(new CustomEvent("amphi-open-page", { detail: id }));

// ---------------------------------------------------------------------------
// Lien vers une page, inséré avec « @ »

function PageLinkChip({ pageId, title }: { pageId: string; title: string }) {
  const pages = useKnownPages();
  const page = pages.find((p) => p.id === pageId);
  const gone = pages.length > 0 && !page;
  return (
    <span
      className={`page-link${gone ? " gone" : ""}`}
      contentEditable={false}
      data-page-id={pageId}
      title={gone ? "Cette page a été supprimée" : "Ouvrir la page (clic)"}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => !gone && openPage(pageId)}
    >
      <PageGlyph page={page ?? { icon: "" }} folder={false} size={14} />
      <span className="page-link-title">{page?.title || title || "Sans titre"}</span>
    </span>
  );
}

export const PageLink = createReactInlineContentSpec(
  {
    type: "pageLink",
    propSchema: { pageId: { default: "" }, title: { default: "" } },
    content: "none",
  },
  {
    render: ({ inlineContent }) => <PageLinkChip pageId={inlineContent.props.pageId} title={inlineContent.props.title} />,
    // Exports (Word, PDF, Google Docs, Markdown) : le titre de la page, tout simplement.
    toExternalHTML: ({ inlineContent }) => <span>{known.find((p) => p.id === inlineContent.props.pageId)?.title || inlineContent.props.title}</span>,
  },
);

const normalize = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

/** Éléments du menu « @ » : pages correspondantes, puis « Créer la page … ». */
export function pageLinkItems(editor: any, query: string, currentPageId: string) {
  const q = normalize(query.trim());
  const path = (p: PageMeta) => known.find((x) => x.id === p.parentId)?.title ?? "";
  const matches = known
    .filter((p) => p.id !== currentPageId && normalize(p.title || "Sans titre").includes(q))
    .sort((a, b) => {
      const aStart = normalize(a.title).startsWith(q) ? 0 : 1;
      const bStart = normalize(b.title).startsWith(q) ? 0 : 1;
      return aStart - bStart || (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
    })
    .slice(0, 8);
  const insert = (pageId: string, title: string) => {
    editor.insertInlineContent([{ type: "pageLink", props: { pageId, title } }, " "]);
    markStep("link");
  };
  const items = matches.map((p) => ({
    title: p.title || "Sans titre",
    subtext: path(p) || undefined,
    group: "Pages",
    icon: <PageGlyph page={p} folder={false} size={18} />,
    onItemClick: () => insert(p.id, p.title),
  }));
  // Au-delà de six mots, on écrit une phrase qui commence par « @ », pas un titre : Entrée passe à la ligne.
  if (query.trim() && query.trim().split(/\s+/).length <= 6)
    items.push({
      title: `Créer « ${query.trim()} »`,
      subtext: "Nouvelle page à côté de celle-ci",
      group: "Nouvelle page",
      icon: <FilePlus2 size={18} />,
      onItemClick: () => {
        const title = query.trim();
        const parentId = known.find((p) => p.id === currentPageId)?.parentId ?? null;
        void call<{ id: string }>("createPage", { parentId, title, icon: "", content: "" }).then((page) => {
          insert(page.id, title);
          window.dispatchEvent(new CustomEvent("amphi-pages-changed"));
        });
      },
    });
  return items;
}

// ---------------------------------------------------------------------------
// Bas de page : les pages qui citent celle-ci

export function Backlinks({ pageId }: { pageId: string }) {
  const pages = useKnownPages();
  const [links, setLinks] = useState<{ id: string; title: string; icon: string }[]>([]);
  useEffect(() => {
    let alive = true;
    const t = window.setTimeout(
      () =>
        void call<{ id: string; title: string; icon: string }[]>("backlinks", { id: pageId })
          .then((list) => alive && setLinks(list ?? []))
          .catch(() => undefined),
      300,
    );
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
    // Les pages changent quand une autre page est enregistrée avec un nouveau lien.
  }, [pageId, pages]);
  if (!links.length) return null;
  return (
    <div className="backlinks" contentEditable={false}>
      <div className="backlinks-head">
        <CornerDownRight size={13} aria-hidden /> Citée dans {links.length} page{links.length > 1 ? "s" : ""}
      </div>
      <div className="backlinks-list">
        {links.map((l) => (
          <button key={l.id} className="backlink" onClick={() => openPage(l.id)}>
            <PageGlyph page={l} folder={false} size={14} />
            <span className="ellipsis">{pages.find((p) => p.id === l.id)?.title || l.title || "Sans titre"}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
