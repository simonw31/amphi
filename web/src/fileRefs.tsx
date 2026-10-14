import { createReactInlineContentSpec } from "@blocknote/react";
import { call, type FileMeta } from "./bridge";
import { FileGlyph } from "./icons";

// Fichiers cités dans une note : « 📄 CM4.pdf · p. 12 ». Un clic ouvre le document à côté, à la bonne page.
// Les fichiers connus servent au menu « @ » et au sélecteur « Ouvrir à côté ».

let files: FileMeta[] = [];
let loading: Promise<FileMeta[]> | null = null;

export function loadFiles(force = false) {
  if (force) loading = null;
  loading ??= call<FileMeta[] | null>("allFiles")
    .then((list) => (files = list ?? []))
    .catch(() => files);
  return loading;
}

export const knownFiles = () => files;

/** Ouvre un fichier à côté (écran divisé), à une page si on la connaît. App écoute cet événement. */
export const openFileBeside = (fileId: string, page?: number) =>
  window.dispatchEvent(new CustomEvent("amphi-open-file", { detail: { fileId, page } }));

const pageLabel = (page: number) => (page > 0 ? ` · p. ${page}` : "");

function FileRefChip({ fileId, name, page }: { fileId: string; name: string; page: number }) {
  const file = files.find((f) => f.id === fileId);
  const ext = file?.ext ?? name.split(".").pop() ?? "";
  return (
    <span
      className="file-ref"
      contentEditable={false}
      data-file-id={fileId}
      title={page > 0 ? `Ouvrir à côté, page ${page}` : "Ouvrir à côté"}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => openFileBeside(fileId, page || undefined)}
    >
      <FileGlyph ext={ext} size={13} />
      <span className="file-ref-name">{file?.name ?? name}</span>
      {page > 0 && <span className="file-ref-page">p. {page}</span>}
    </span>
  );
}

export const FileRef = createReactInlineContentSpec(
  {
    type: "fileRef",
    propSchema: { fileId: { default: "" }, name: { default: "" }, page: { default: 0 } },
    content: "none",
  },
  {
    render: ({ inlineContent }) => <FileRefChip fileId={inlineContent.props.fileId} name={inlineContent.props.name} page={Number(inlineContent.props.page) || 0} />,
    // Exports : le nom du document et la page, en texte.
    toExternalHTML: ({ inlineContent }) => (
      <span>
        {inlineContent.props.name}
        {pageLabel(Number(inlineContent.props.page) || 0)}
      </span>
    ),
  },
);

const normalize = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");

/** Éléments du menu « @ » pour les documents rangés (PDF d'abord). */
export function fileRefItems(editor: any, query: string) {
  const q = normalize(query.trim());
  return files
    .filter((f) => normalize(f.name).includes(q))
    .sort((a, b) => Number(b.ext === "pdf") - Number(a.ext === "pdf") || (normalize(a.name).startsWith(q) ? 0 : 1) - (normalize(b.name).startsWith(q) ? 0 : 1))
    .slice(0, 6)
    .map((f) => ({
      title: f.name,
      subtext: "Citer ce document (s'ouvre à côté)",
      group: "Documents",
      icon: <FileGlyph ext={f.ext} size={18} />,
      onItemClick: () => editor.insertInlineContent([{ type: "fileRef", props: { fileId: f.id, name: f.name, page: 0 } }, " "]),
    }));
}
