// Lueur douce sur des blocs qui viennent de changer (résultat d'IA appliqué), puis plus rien.
// On ne touche pas aux nœuds de l'éditeur (ProseMirror les surveille) : une feuille de style éphémère les cible par identifiant.

let sheet: HTMLStyleElement | null = null;
const live = new Map<string, number>();

function render() {
  sheet ??= Object.assign(document.createElement("style"), { id: "amphi-glow" });
  if (!sheet.isConnected) document.head.appendChild(sheet);
  sheet.textContent = [...live.keys()]
    .map((id) => `.bn-block-outer[data-id="${CSS.escape(id)}"] > .bn-block > .bn-block-content{animation:block-glow 1.5s cubic-bezier(0.2,0.8,0.2,1) both}`)
    .join("\n");
}

export function glowBlocks(ids: string[]) {
  if (!ids.length) return;
  for (const id of ids) {
    window.clearTimeout(live.get(id));
    live.set(
      id,
      window.setTimeout(() => {
        live.delete(id);
        render();
      }, 1600),
    );
  }
  render();
}
