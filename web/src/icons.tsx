import { File, FileArchive, FileImage, FileSpreadsheet, FileText, FileType2, Folder, Presentation, Shapes } from "lucide-react";
import type { PageMeta } from "./bridge";

const KINDS: Record<string, { label: string; color: string; Icon: typeof File }> = {
  pdf: { label: "PDF", color: "#e5484d", Icon: FileType2 },
  doc: { label: "Word", color: "#2f6feb", Icon: FileText },
  docx: { label: "Word", color: "#2f6feb", Icon: FileText },
  pages: { label: "Pages", color: "#f0883e", Icon: FileText },
  odt: { label: "Texte", color: "#2f6feb", Icon: FileText },
  rtf: { label: "Texte", color: "#2f6feb", Icon: FileText },
  txt: { label: "Texte", color: "#8b8b8b", Icon: FileText },
  md: { label: "Markdown", color: "#8b8b8b", Icon: FileText },
  ppt: { label: "PowerPoint", color: "#e5772f", Icon: Presentation },
  pptx: { label: "PowerPoint", color: "#e5772f", Icon: Presentation },
  key: { label: "Keynote", color: "#2f81f7", Icon: Presentation },
  xls: { label: "Excel", color: "#1f9d55", Icon: FileSpreadsheet },
  xlsx: { label: "Excel", color: "#1f9d55", Icon: FileSpreadsheet },
  csv: { label: "CSV", color: "#1f9d55", Icon: FileSpreadsheet },
  numbers: { label: "Numbers", color: "#1f9d55", Icon: FileSpreadsheet },
  png: { label: "Image", color: "#8e6cf0", Icon: FileImage },
  jpg: { label: "Image", color: "#8e6cf0", Icon: FileImage },
  jpeg: { label: "Image", color: "#8e6cf0", Icon: FileImage },
  heic: { label: "Image", color: "#8e6cf0", Icon: FileImage },
  gif: { label: "Image", color: "#8e6cf0", Icon: FileImage },
  zip: { label: "Archive", color: "#8b8b8b", Icon: FileArchive },
};

export const fileKind = (ext: string) => KINDS[ext.toLowerCase()] ?? { label: ext ? ext.toUpperCase() : "Fichier", color: "#8b8b8b", Icon: File };

export const isPreviewable = (ext: string) => ["pdf", "png", "jpg", "jpeg", "heic", "gif", "webp"].includes(ext.toLowerCase());

export const hasText = (ext: string) => ["pdf", "doc", "docx", "rtf", "odt", "txt", "md", "html"].includes(ext.toLowerCase());

export function FileGlyph({ ext, size = 18 }: { ext: string; size?: number }) {
  const { Icon, color } = fileKind(ext);
  return <Icon size={size} color={color} strokeWidth={1.75} aria-hidden />;
}

/** Icône d'une page : son émoji, sinon un dossier ou une feuille. */
export function PageGlyph({ page, folder, size = 18 }: { page: Pick<PageMeta, "icon"> & { view?: string }; folder: boolean; size?: number }) {
  if (page.icon) return <span className="emoji-glyph" style={{ fontSize: size * 0.95, width: size, height: size }}>{page.icon}</span>;
  if (page.view === "board") return <Shapes size={size} strokeWidth={1.75} className="page-glyph board-glyph" aria-hidden />;
  return folder ? (
    <Folder size={size} strokeWidth={1.75} className="folder-glyph" aria-hidden />
  ) : (
    <FileText size={size} strokeWidth={1.75} className="page-glyph" aria-hidden />
  );
}

export const formatSize = (bytes: number) =>
  bytes < 1024 ? `${bytes} o` : bytes < 1024 ** 2 ? `${Math.round(bytes / 1024)} Ko` : `${(bytes / 1024 ** 2).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} Mo`;

export const formatDate = (seconds?: number) =>
  seconds ? new Date(seconds * 1000).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" }) : "";
