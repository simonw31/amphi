// Menus « / » et « @ » : quand ils s'ouvrent, comment ils cherchent, et comment ils s'effacent.
import { SuggestionMenu } from "@blocknote/core/extensions";

/** Avant « / » ou « @ » : début de ligne, espace, retour à la ligne ou élément cité (\ufffc), ouverture de parenthèse ou de guillemets. */
const BEFORE = /[\s\ufffc([{«"“'’‘—–]$/;

/** Le menu ne s'ouvre qu'en début de mot : pas dans « 12/05 », « et/ou », « km/h », une adresse web ou un e-mail. */
export function atWordStart(tr: any): boolean {
  const { $from } = tr.selection;
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc");
  return !before || BEFORE.test(before);
}

const normalize = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "");

/** Une espace juste après « / » ou « @ » (« entrées / sorties ») : ce n'est pas une recherche, le menu se ferme. */
export function closesMenu(editor: any, query: string): boolean {
  if (!/^\s/.test(query)) return false;
  editor.getExtension(SuggestionMenu)?.closeMenu();
  return true;
}

/** Recherche du menu « / », avec ou sans accents (« /équation » trouve « equation »). */
export function filterMenu<T extends { title: string; aliases?: readonly string[] }>(editor: any, items: T[], query: string): T[] {
  if (closesMenu(editor, query)) return [];
  const q = normalize(query.trim());
  return items.filter((item) => [item.title, ...(item.aliases ?? [])].some((name) => normalize(name).includes(q)));
}

/**
 * Menu ouvert sur « Aucun élément trouvé » : BlockNote avale Entrée et les flèches, la touche semble cassée.
 * On ferme le menu et on rend la touche à l'éditeur. Renvoie la fonction qui débranche l'écoute.
 */
export function passEmptyMenuKeys(editor: any, container: HTMLElement) {
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || !["Enter", "ArrowUp", "ArrowDown"].includes(e.key)) return;
    const menu = editor.getExtension(SuggestionMenu);
    // La ligne « Aucun élément trouvé » est affichée, sans aucune vraie entrée (elles seules sont numérotées).
    if (!menu?.shown() || !document.querySelector(".bn-suggestion-menu-item") || document.getElementById("bn-suggestion-menu-item-0")) return;
    e.stopPropagation();
    menu.closeMenu();
    const view = editor.prosemirrorView;
    if (view.someProp("handleKeyDown", (handle: any) => handle(view, e))) e.preventDefault();
  };
  // Phase de capture sur un parent : avant l'écoute que le menu pose sur l'éditeur.
  container.addEventListener("keydown", onKey, true);
  return () => container.removeEventListener("keydown", onKey, true);
}

/** Hauteur voulue pour un menu, en pixels : environ six entrées. */
const MENU_HEIGHT = 320;

/**
 * Place du menu : sous le curseur s'il y a la hauteur, sinon au-dessus. D'origine, le côté est choisi pendant que
 * le menu est encore vide : dans le bas de l'écran, il restait tassé sur une ou deux entrées.
 */
export const MENU_PLACE = {
  useFloatingOptions: {
    middleware: [
      {
        name: "place",
        fn({ x, y, rects, elements }: any) {
          const menu: HTMLElement = elements.floating;
          const line: DOMRect = elements.reference.getBoundingClientRect();
          const area = menu.closest(".scroll")?.getBoundingClientRect();
          // Mise en page réduite : l'écran se mesure en vrais pixels, le menu dans ceux de la feuille.
          const zoom = menu.getBoundingClientRect().width / menu.offsetWidth || 1;
          const below = (Math.min(window.innerHeight, area?.bottom ?? Infinity) - line.bottom) / zoom - 20;
          const above = (line.top - Math.max(0, area?.top ?? 0)) / zoom - 20;
          const up = below < Math.min(MENU_HEIGHT, above);
          menu.style.maxHeight = `${Math.max(0, up ? above : below)}px`;
          const tooWide = (line.left - Math.min(window.innerWidth, area?.right ?? Infinity)) / zoom + menu.offsetWidth + 10;
          // Au-dessus, le menu tient par le bas : il reste collé à la ligne quand la liste raccourcit.
          menu.style.translate = up ? "0 -100%" : "";
          return { x: x - Math.max(0, tooWide), y: up ? y - rects.reference.height - 10 : y + 10 };
        },
      },
    ],
  },
};
