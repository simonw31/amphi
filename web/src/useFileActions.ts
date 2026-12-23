import { useCallback, type Dispatch, type RefObject, type SetStateAction } from "react";
import { call, type FileMeta, type Page, type PageMeta } from "./bridge";
import { fileToBase64, type EditorHandle } from "./PageEditor";
import type { Item } from "./Explorer";
import type { ImportOptions } from "./ImportDialog";
import type { ImportResult } from "./importer";

// Fichiers rangés dans les pages : import, glisser-déposer, renommage, suppression, conversion en page.

export function useFileActions(deps: {
  currentRef: RefObject<Page | null>;
  editorRef: RefObject<EditorHandle | null>;
  refresh(): Promise<PageMeta[]>;
  refreshFiles(pageId?: string): Promise<void>;
  open(id: string): Promise<void>;
  renamePage(id: string, title: string, icon?: string): Promise<void>;
  setExpanded: Dispatch<SetStateAction<Set<string>>>;
  onFilesDeleted(ids: string[]): void;
  flash(message: string): void;
}) {
  const { currentRef, editorRef, refresh, refreshFiles, open, renamePage, setExpanded, onFilesDeleted, flash } = deps;

  const importFiles = useCallback(async () => {
    const page = currentRef.current;
    if (!page) return;
    const added = await call<FileMeta[]>("importFiles", { pageId: page.id });
    if (added?.length) {
      await refresh();
      await refreshFiles();
      flash(`${added.length} fichier${added.length > 1 ? "s" : ""} rangé${added.length > 1 ? "s" : ""}`);
    }
  }, [refresh, refreshFiles, flash, currentRef]);

  const dropFiles = useCallback(
    async (list: File[]) => {
      const page = currentRef.current;
      if (!page) return;
      for (const file of list) await call("importFileData", { pageId: page.id, name: file.name, data: await fileToBase64(file) });
      await refresh();
      await refreshFiles();
      flash(`${list.length} fichier${list.length > 1 ? "s" : ""} rangé${list.length > 1 ? "s" : ""}`);
    },
    [refresh, refreshFiles, flash, currentRef],
  );

  const deleteItems = useCallback(
    async (items: Item[]) => {
      const names = items.map((i) => (i.kind === "page" ? i.page.title || "Sans titre" : i.file.name));
      const ok = await call<boolean>("confirm", {
        title: items.length > 1 ? `Supprimer ${items.length} éléments ?` : `Supprimer « ${names[0]} » ?`,
        message: items.some((i) => i.kind === "page") ? "Le contenu des dossiers sera supprimé aussi." : "",
        action: "Supprimer",
      });
      if (!ok) return;
      for (const item of items) {
        if (item.kind === "page") await call("deletePage", { id: item.page.id });
        else await call("deleteFile", { id: item.file.id });
      }
      onFilesDeleted(items.flatMap((i) => (i.kind === "file" ? [i.file.id] : [])));
      await refresh();
      await refreshFiles();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [refresh, refreshFiles],
  );

  const renameItem = useCallback(
    async (item: Item, name: string) => {
      if (item.kind === "page") {
        if (name !== item.page.title) await renamePage(item.page.id, name);
      } else if (name !== item.file.name) {
        await call("renameFile", { id: item.file.id, name });
        await refreshFiles();
      }
    },
    [renamePage, refreshFiles],
  );

  /** Crée une page par document importé (sous la page ouverte) et ouvre la première. */
  const importResults = useCallback(
    async (results: ImportResult[], options: Pick<ImportOptions, "format">, parentId: string | null) => {
      let first: string | null = null;
      for (const result of results) {
        const { resultToBlocks } = await import("./importer");
        const blocks = resultToBlocks(result);
        const page = await call<Page>("createPage", {
          parentId,
          title: result.name,
          icon: result.kind === "pdf" ? "📑" : "📄",
          content: JSON.stringify(blocks),
        });
        if (result.kind === "pdf" && result.fileId) await call("moveFile", { id: result.fileId, pageId: page.id });
        first ??= page.id;
      }
      if (parentId) setExpanded((set) => new Set(set).add(parentId));
      await refresh();
      if (!first) return;
      await open(first);
      flash(`${results.length} document${results.length > 1 ? "s" : ""} importé${results.length > 1 ? "s" : ""}`);
      if (options.format) window.setTimeout(() => editorRef.current?.rework("format"), 900);
    },
    [refresh, open, flash, setExpanded, editorRef],
  );

  const convertFile = useCallback(
    async (file: FileMeta) => {
      flash(`Conversion de « ${file.name} »…`);
      const result = await call<ImportResult>("convertFile", { id: file.id, images: "auto", ocr: true });
      if (!result?.name) return flash("Ce fichier ne peut pas être converti.");
      await importResults([result], { format: false }, file.pageId ?? currentRef.current?.id ?? null);
    },
    [flash, importResults, currentRef],
  );

  return { importFiles, dropFiles, deleteItems, renameItem, importResults, convertFile };
}
