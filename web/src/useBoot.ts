import { useEffect, useRef } from "react";
import { call, type PageMeta } from "./bridge";
import { playSound } from "./sounds";
import { setAgentStatus, type AgentStatus } from "./ai";
import { loadOnboarding } from "./onboardingStore";
import { applySettings, loadSettings, type UiSettings } from "./settingsCore";

// Démarrage de l'interface et mémorisation de son état (page ouverte, dossiers dépliés, barre latérale).

type UiState = { currentId: string | null; expanded: string[]; sidebar: boolean };

/** Fin de l'écran de lancement (index.html), avec le petit son d'ouverture une fois par session. */
function reveal() {
  const ready = (window as any).amphiReady as ((after?: () => void) => void) | undefined;
  let first = false;
  try {
    first = !sessionStorage.getItem("amphi-opened");
    sessionStorage.setItem("amphi-opened", "1");
  } catch {
    first = true;
  }
  const chime = () => first && playSound("ready");
  if (ready) ready(chime);
  else chime();
}

export function useBoot(deps: {
  ready: boolean;
  currentId: string | null;
  expanded: Set<string>;
  sidebar: boolean;
  refresh(): Promise<PageMeta[]>;
  open(id: string, fromHistory?: boolean): Promise<void>;
  refreshCounts(): Promise<void>;
  setSettings(settings: UiSettings): void;
  setExpanded(expanded: Set<string>): void;
  setSidebar(open: boolean): void;
  onHome(): void;
  setReady(ready: boolean): void;
}) {
  const { ready, currentId, expanded, sidebar, refresh, open, refreshCounts, setSettings, setExpanded, setSidebar, onHome, setReady } = deps;

  // Premier chargement : état de l'interface, et pages d'exemple au tout premier lancement.
  const booted = useRef(false);
  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    (async () => {
      const loaded = await loadSettings();
      setSettings(loaded);
      applySettings(loaded);
      const list = await refresh();
      // Tout premier lancement : l'accueil crée les pages (cours du semestre et prise en main).
      await loadOnboarding(list.length === 0);
      let state: UiState | null = null;
      try {
        state = JSON.parse((await call<string | null>("getState")) ?? "null");
      } catch {
        state = null;
      }
      if (state) {
        setExpanded(new Set(state.expanded));
        setSidebar(state.sidebar);
      }
      const start = list.find((p) => p.id === state?.currentId) ?? list[0];
      if (start) await open(start.id, true);
      // L'état des agents (Claude, Codex) se vérifie en arrière-plan : il ne retarde plus l'ouverture.
      void call<AgentStatus>("agentStatus")
        .then((status) => status?.claude && setAgentStatus(status))
        .catch(() => undefined);
      await refreshCounts();
      if (loaded.openHome) onHome();
      setReady(true);
      reveal();
    })();
  }, [refresh, open, refreshCounts, setSettings, setExpanded, setSidebar, onHome, setReady]);

  useEffect(() => {
    if (!ready) return;
    const state: UiState = { currentId, expanded: [...expanded], sidebar };
    call("setState", { state: JSON.stringify(state) });
  }, [ready, currentId, expanded, sidebar]);
}
