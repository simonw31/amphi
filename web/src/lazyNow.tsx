import { createElement, lazy, useState, type ComponentType } from "react";

/**
 * Comme `lazy`, mais un écran déjà chargé s'affiche tout de suite. Avec `lazy` seul, la première ouverture attend
 * environ 300 ms même si le code est là (React retarde l'affichage), et ce qu'on tape pendant ce temps se perd.
 */
export function lazyNow<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  let ready: T | null = null;
  const get = () =>
    load().then((module) => {
      ready = module.default;
      return module;
    });
  const Later = lazy(get);
  function Now(props: any) {
    // Choisi une fois par affichage : changer de composant en route effacerait ce qui est tapé dedans.
    const [Screen] = useState<ComponentType<any>>(() => ready ?? Later);
    return createElement(Screen, props);
  }
  return Object.assign(Now as unknown as T, { preload: () => void get().catch(() => undefined) });
}
