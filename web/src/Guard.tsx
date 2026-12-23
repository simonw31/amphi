import { Component, Suspense, type ReactNode } from "react";
import { call } from "./bridge";

/** Morceau d'interface introuvable : l'app a été mise à jour pendant qu'elle tournait. */
export const isChunkError = (error: unknown) =>
  /Importing a module script failed|Failed to fetch dynamically imported module|error loading dynamically imported module/i.test(
    String((error as Error)?.message ?? error),
  );

/** Enregistre tout, puis recharge l'interface (au plus une fois toutes les 30 s, pour ne jamais boucler). */
export async function reloadInterface() {
  try {
    const last = Number(sessionStorage.getItem("amphi-reload") || 0);
    if (Date.now() - last < 30_000) return false;
    sessionStorage.setItem("amphi-reload", String(Date.now()));
  } catch {
    // Pas de stockage de session : on recharge quand même.
  }
  await (window as any).amphiFlush?.().catch(() => undefined);
  location.reload();
  return true;
}

/** `onRetry` : relit les données avant de réafficher (sinon un éditeur repartirait du contenu lu à l'ouverture). */
type GuardProps = { children: ReactNode; label?: string; full?: boolean; onRetry?(): Promise<unknown> };

/**
 * Filet de sécurité : une erreur dans un écran ou un bloc n'emporte plus toute l'app.
 * L'erreur est notée dans ~/Library/Logs/Amphi.log ; on peut réessayer sur place.
 */
export class Guard extends Component<GuardProps, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    const where = info.componentStack?.split("\n").find((l) => l.trim())?.trim() ?? "";
    void call("log", { message: `Interface : ${error.message} ${where}`.slice(0, 600) }).catch(() => undefined);
    if (isChunkError(error)) void reloadInterface();
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const retry = async () => {
      try {
        await this.props.onRetry?.();
      } catch {
        return; // Relecture impossible : on ne réaffiche pas un contenu peut-être périmé.
      }
      this.setState({ error: null });
    };
    if (this.props.full)
      return (
        <div className="guard-full">
          <p className="guard-title">Un petit souci d'affichage.</p>
          <p className="guard-text">Tes notes sont enregistrées. Recharge l'interface pour continuer.</p>
          <button className="primary" onClick={() => void reloadInterface().then((done) => done || location.reload())}>
            Recharger
          </button>
        </div>
      );
    return (
      <div className="guard" contentEditable={false}>
        <span>{this.props.label ? `${this.props.label} n'a pas pu s'afficher.` : "Cet élément n'a pas pu s'afficher."}</span>
        <button onClick={() => void retry()}>Réessayer</button>
      </div>
    );
  }
}

/** Écran chargé à la demande, protégé. */
export function Safe({ children, ...guard }: GuardProps) {
  return (
    <Guard {...guard}>
      <Suspense fallback={null}>{children}</Suspense>
    </Guard>
  );
}
