import "@excalidraw/excalidraw/index.css";
import "./board.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Excalidraw, MainMenu, TTDDialog, TTDDialogTrigger, WelcomeScreen, serializeAsJSON, getSceneVersion } from "@excalidraw/excalidraw";
import { call, saveText, saveUnsaved, type Page } from "./bridge";
import { boardText, parseBoard } from "./boardData";
import { registerFlusher } from "./PageEditor";
import { currentEngine, removeJob, startJob, cleanMarkdown } from "./ai";
import { markActive } from "./streak";

// Les polices d'Excalidraw sont livrées avec l'app (public/excalidraw/fonts) : tout marche hors ligne.
(window as any).EXCALIDRAW_ASSET_PATH = "/excalidraw/";

const LIBRARY_KEY = "board.library";

/**
 * Page « Tableau blanc » : Excalidraw complet (formes, flèches, texte, dessin libre, gomme, laser, cadres,
 * images, bibliothèque, export PNG/SVG, styles « à main levée »…), enregistré dans la page comme le reste.
 * Le texte du tableau est indexé : la recherche, les agents et l'export le voient.
 */
export function BoardView({ page, dark, onSaving, onMetaChange }: { page: Page; dark: boolean; onSaving(state: "saving" | "saved" | "error"): void; onMetaChange?(id: string, title: string, icon: string): void }) {
  const [api, setApi] = useState<any>(null);
  const [title, setTitle] = useState(page.title);
  const [library, setLibrary] = useState<any[] | null>(null);
  const lastView = useRef("");
  const pending = useRef<{ elements: readonly any[]; appState: any; files: any } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const titleRef = useRef(title);

  const initial = useMemo(() => {
    const scene = parseBoard(page.content);
    return {
      elements: scene?.elements ?? [],
      appState: { ...(scene?.appState ?? {}), collaborators: new Map() },
      files: scene?.files ?? {},
      scrollToContent: !scene?.appState?.scrollX,
    };
  }, [page.id]);

  useEffect(() => {
    void call<string | null>("getPref", { key: LIBRARY_KEY }).then((raw) => {
      try {
        setLibrary(JSON.parse(raw ?? "[]"));
      } catch {
        setLibrary([]);
      }
    });
  }, []);

  const save = useCallback(async () => {
    window.clearTimeout(timer.current);
    const next = pending.current;
    if (!next) return void (await saveUnsaved(page.id));
    pending.current = null;
    const content = serializeAsJSON(next.elements, next.appState, next.files, "local");
    const plain = boardText(parseBoard(content));
    // Disque plein, base occupée… : le dessin est gardé et réessayé tout seul, comme les notes (bridge.ts).
    if (!(await saveText({ id: page.id, title: titleRef.current, icon: page.icon, content, plain }))) return onSaving("error");
    // Un trait plus récent peut attendre son tour.
    if (!pending.current) onSaving("saved");
    void markActive();
  }, [page.id, page.icon]);

  useEffect(() => {
    const unregister = registerFlusher(save);
    return () => {
      unregister();
      void save();
    };
  }, [save]);

  const onChange = (elements: readonly any[], appState: any, files: any) => {
    // On n'enregistre que si le dessin change (ou la vue : position, zoom, fond), pas à chaque mouvement de souris.
    const signature = `${getSceneVersion(elements)}|${Math.round(appState.scrollX)}:${Math.round(appState.scrollY)}:${appState.zoom?.value}|${appState.viewBackgroundColor}|${appState.gridModeEnabled}|${Object.keys(files ?? {}).length}`;
    if (signature === lastView.current) return;
    const firstCall = lastView.current === "";
    lastView.current = signature;
    if (firstCall) return; // l'ouverture du tableau n'est pas une modification
    pending.current = { elements, appState, files };
    onSaving("saving");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(), 700);
  };

  const rename = (value: string) => {
    setTitle(value);
    titleRef.current = value;
    onMetaChange?.(page.id, value, page.icon);
    pending.current ??= api ? { elements: api.getSceneElementsIncludingDeleted(), appState: api.getAppState(), files: api.getFiles() } : null;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(), 500);
  };

  // « Texte vers diagramme » d'Excalidraw : l'agent choisi (Claude ou Codex) écrit le diagramme Mermaid.
  const onTextSubmit = async (input: string) => {
    const job = startJob({
      pageId: page.id,
      kind: "page",
      blockIds: [],
      mode: "insert",
      action: { id: "custom", label: "Diagramme", icon: "◇", instruction: "" },
      custom: input,
      label: "Diagramme du tableau",
      engine: currentEngine(),
      request: {
        system:
          "Tu transformes une description en diagramme Mermaid pour un tableau blanc d'étudiant. " +
          "Réponds UNIQUEMENT avec le code Mermaid valide (flowchart, sequenceDiagram ou classDiagram), sans bloc de code ni texte autour. " +
          "Libellés courts, en français, entre guillemets s'ils contiennent des espaces ou de la ponctuation.",
        prompt: input,
        images: [],
        attachImages: false,
        effort: "low",
      },
    });
    try {
      const text = cleanMarkdown(await job.done).replace(/^```(?:mermaid)?\s*|```\s*$/g, "").trim();
      return { generatedResponse: text };
    } catch (error) {
      return { error: new Error(error instanceof Error ? error.message : "L'agent n'a pas répondu.") };
    } finally {
      removeJob(job.id);
    }
  };

  if (!library) return <div className="board" />;
  return (
    <div className="board">
      <div className="board-head">
        <input className="board-title" value={title} placeholder="Tableau sans titre" onChange={(e) => rename(e.target.value)} aria-label="Titre du tableau" />
      </div>
      <div className="board-canvas">
        <Excalidraw
          excalidrawAPI={setApi}
          initialData={{ ...initial, libraryItems: library } as any}
          theme={dark ? "dark" : "light"}
          langCode="fr-FR"
          name={title || "Tableau"}
          onChange={onChange}
          onLibraryChange={(items) => void call("setPref", { key: LIBRARY_KEY, value: JSON.stringify(items) })}
          UIOptions={{ canvasActions: { toggleTheme: false, loadScene: true, export: { saveFileToDisk: true } } }}
          aiEnabled
        >
          <MainMenu>
            <MainMenu.DefaultItems.LoadScene />
            <MainMenu.DefaultItems.Export />
            <MainMenu.DefaultItems.SaveAsImage />
            <MainMenu.DefaultItems.SearchMenu />
            <MainMenu.DefaultItems.Help />
            <MainMenu.DefaultItems.ClearCanvas />
            <MainMenu.Separator />
            <MainMenu.DefaultItems.ToggleTheme />
            <MainMenu.DefaultItems.ChangeCanvasBackground />
          </MainMenu>
          <WelcomeScreen>
            <WelcomeScreen.Hints.ToolbarHint>Choisis un outil et commence à dessiner</WelcomeScreen.Hints.ToolbarHint>
            <WelcomeScreen.Hints.MenuHint>Exporter, image, fond…</WelcomeScreen.Hints.MenuHint>
            <WelcomeScreen.Hints.HelpHint>Raccourcis : ?</WelcomeScreen.Hints.HelpHint>
            <WelcomeScreen.Center>
              <WelcomeScreen.Center.Heading>Ton tableau blanc</WelcomeScreen.Center.Heading>
              <WelcomeScreen.Center.Menu>
                <WelcomeScreen.Center.MenuItemLoadScene />
                <WelcomeScreen.Center.MenuItemHelp />
              </WelcomeScreen.Center.Menu>
            </WelcomeScreen.Center>
          </WelcomeScreen>
          <TTDDialogTrigger />
          <TTDDialog onTextSubmit={onTextSubmit} />
        </Excalidraw>
      </div>
    </div>
  );
}
