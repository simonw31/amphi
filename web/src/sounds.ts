import { call } from "./bridge";

/** Sons de l'interface, joués par l'app Mac (UISounds.swift) : prêt, agent terminé, appliqué. */
export type SoundName = "ready" | "done" | "apply";

export function playSound(name: SoundName) {
  void call("playSound", { name }).catch(() => undefined);
}
