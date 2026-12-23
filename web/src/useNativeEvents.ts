import { useEffect, type RefObject } from "react";
import { call, isNative, onNative, type FileMeta, type Page, type PageMeta } from "./bridge";
import { setAgentStatus } from "./ai";
import { markStep } from "./onboardingStore";
import { storePhoto } from "./photoAside";
import type { EditorHandle } from "./PageEditor";
import type { View } from "./TopBar";

/** Position du curseur de texte, pour ouvrir le menu iPhone juste en dessous. */
(window as any).amphiCaretRect = () => {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  let rect = range.getBoundingClientRect();
  if (!rect.height) {
    const node = range.startContainer;
    const el = node instanceof Element ? node : node.parentElement;
    if (el) rect = el.getBoundingClientRect();
  }
  return { x: rect.left, bottom: rect.bottom };
};

/** Événements envoyés par l'app Mac (menus, photo reçue, état des agents). */
export function useNativeEvents(deps: {
  commands: Record<string, () => void>;
  view: View;
  currentRef: RefObject<Page | null>;
  editorRef: RefObject<EditorHandle | null>;
  goTo(view: View): Promise<void>;
  create(parentId: string | null): Promise<void>;
  open(id: string): Promise<void>;
  refresh(): Promise<unknown>;
  showFile(file: FileMeta | string): Promise<void>;
  setPageView(id: string, mode: "doc" | "folder"): Promise<void>;
  flash(message: string, action?: { label: string; run(): void }): void;
}) {
  const { commands, view, currentRef, editorRef, goTo, create, open, refresh, showFile, setPageView, flash } = deps;
  useEffect(
    () =>
      onNative(async (event: any) => {
        if (event.type === "command") commands[event.name]?.();
        if (event.type === "agentStatus") setAgentStatus(event.status);
        if (event.type === "openFile") void showFile(event.id);
        if (event.type === "selfTestExport") {
          const { selfTestExport } = await import("./exportSelfTest");
          await selfTestExport(event.folder);
        }
        if (event.type === "importBundle") {
          const { runBundleImport } = await import("./bundleImport");
          await runBundleImport({ refresh, open, flash });
        }
        if (event.type === "openPage") {
          await refresh();
          await open(event.id);
        }
        if (event.type === "photoIncoming") {
          markStep("photo");
          flash("Photo reçue, préparation…");
        }
        if (event.type === "insertImage") {
          const aside = async (pageId: string) => {
            const list = await call<PageMeta[]>("listPages");
            const kept = await storePhoto(pageId, event.url, list.some((p) => p.id === pageId));
            await refresh();
            flash(kept.created ? "Photo rangée dans une nouvelle page" : `Photo ajoutée à la fin de « ${kept.title} »`, { label: "Voir", run: () => void open(kept.id) });
          };
          // La page a changé pendant la préparation de la photo : elle va dans celle où elle a été prise.
          if (event.pageId && event.pageId !== currentRef.current?.id) {
            try {
              return await aside(event.pageId);
            } catch {
              // Rangement impossible : la photo va dans la page ouverte plutôt que de se perdre.
            }
          }
          // Un tableau blanc ne reçoit pas de photo : elle va dans une nouvelle page plutôt que de se perdre.
          const board = currentRef.current?.view === "board";
          if (!currentRef.current || board) await create(null);
          const target = currentRef.current?.id;
          if (view !== "page") await goTo("page");
          if (currentRef.current?.view === "folder") await setPageView(currentRef.current.id, "doc");
          // L'éditeur peut mettre un instant à s'afficher (retour d'un autre écran).
          for (let i = 0; i < 40 && !editorRef.current; i++) await new Promise((done) => window.setTimeout(done, 50));
          await new Promise((done) => window.setTimeout(done, 50));
          if (target && (!editorRef.current || currentRef.current?.id !== target)) return aside(target).catch(() => flash("La photo n'a pas pu être ajoutée. Elle reste dans le dossier des images d'Amphi."));
          if (!editorRef.current) return flash("Photo reçue, mais aucune page n'est ouverte pour l'insérer.");
          editorRef.current.insertImage(event.url);
          flash(board ? "Photo insérée dans une nouvelle page" : event.straightened ? "Diapo insérée et redressée" : "Photo insérée");
        }
      }),
    [commands, create, flash, view, showFile, setPageView, refresh, open, goTo, currentRef, editorRef],
  );
}

/** Dans un navigateur il n'y a pas de menus natifs : on reproduit les raccourcis. */
export function useBrowserShortcuts(commands: Record<string, () => void>, requestPhoto: () => unknown) {
  useEffect(() => {
    if (isNative) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey) return;
      const key = e.key.toLowerCase();
      const map: Record<string, string> = e.shiftKey
        ? { n: "newSubpage", f: "focusMode", m: "drawMath", j: "aiCustom", r: "review", t: "tasks", e: "transcribe", d: "toggleView", i: "importFiles", " ": "quickSearch", h: "home" }
        : e.altKey
          ? { n: "newFolder", e: "transcribeRaw", o: "openSide", w: "closeSide", t: "newTask", k: "fixPage", f: "formatPage", l: "toggleSheet" }
          : { n: "newPage", k: "palette", p: "palette", "[": "back", "]": "forward", j: "aiBlock" };
      if (e.shiftKey && key === "p") {
        e.preventDefault();
        void requestPhoto();
      } else if (e.ctrlKey && key === "s") {
        e.preventDefault();
        commands.toggleSidebar();
      } else if (map[key]) {
        e.preventDefault();
        commands[map[key]]();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [commands, requestPhoto]);
}
