// Clavier de l'éditeur, là où BlockNote laisse la frappe se perdre : ⇥ et Échap qui font sortir de la page,
// séparateur « --- », dernier bloc dont on ne sort pas, retrait dans le code.
import { createExtension } from "@blocknote/core";
import { SuggestionMenu } from "@blocknote/core/extensions";

/** Le menu « / » ou « @ » est-il ouvert ? */
const menuOpen = (editor: any) => Boolean(editor.getExtension(SuggestionMenu)?.shown());

/** Le curseur est-il dans un tableau (⇥ y change de case) ? */
const inTable = (editor: any) => editor.prosemirrorState.selection.$from.parent.type.name === "tableParagraph";

/** Dernier bloc de la page, curseur sur sa dernière ligne : ↓ ouvre une ligne dessous (sinon, impossible d'en sortir). */
function leaveLastBlock(editor: any): boolean {
  const { selection, doc } = editor.prosemirrorState;
  if (!selection.empty || menuOpen(editor)) return false;
  const last = editor.document[editor.document.length - 1];
  const block = editor.getTextCursorPosition().block;
  if (block.id !== last?.id || !["table", "codeBlock"].includes(block.type)) return false;
  if (block.type === "table") {
    // Seulement depuis la dernière rangée.
    const row = selection.$from.node(-2);
    const table = selection.$from.node(-3);
    if (table?.type.name !== "table" || table.lastChild !== row) return false;
  } else if (doc.resolve(selection.from).parentOffset !== selection.$from.parent.content.size) return false;
  if (!editor.prosemirrorView.endOfTextblock("down")) return false;
  const [line] = editor.insertBlocks([{ type: "paragraph" }], block, "after");
  editor.setTextCursorPosition(line, "start");
  return true;
}

const INDENT = "  ";

/** ⇥ et ⇧⇥ dans un bloc de code : décale toutes les lignes sélectionnées, sans remplacer ce qui est sélectionné. */
function indentCode(editor: any, back: boolean): boolean {
  return editor.transact((tr: any) => {
    const { $from, from, to, empty } = tr.selection;
    if (empty && !back) {
      tr.insertText(INDENT);
      return true;
    }
    const start = $from.start();
    const text: string = $from.parent.textContent;
    // Début de chaque ligne touchée ; une ligne où la sélection s'arrête tout au début n'en fait pas partie.
    const lines = [text.lastIndexOf("\n", from - start - 1) + 1];
    for (let i = text.indexOf("\n", lines[0]); i >= 0 && i + 1 < to - start; i = text.indexOf("\n", i + 1)) lines.push(i + 1);
    let changed = false;
    // De bas en haut : les positions du dessus restent justes.
    for (const line of lines.reverse()) {
      const spaces = Math.min(INDENT.length, text.slice(line).match(/^ */)![0].length);
      if (!back) tr.insertText(INDENT, start + line);
      else if (spaces) tr.delete(start + line, start + line + spaces);
      changed ||= !back || spaces > 0;
    }
    return changed;
  });
}

const inCode = (editor: any) => Boolean(editor.prosemirrorState.selection.$from.parent.type.spec.code);

/**
 * ⌘A : toute la page. Le navigateur oublie une image, un graphique ou un tableau au début ou à la fin,
 * et ne sélectionne parfois rien du tout (page avec des graphiques, un tableau, du code).
 */
function selectWholePage(editor: any): boolean {
  const { commands } = editor._tiptapEditor;
  const { doc } = editor.prosemirrorState;
  const first = editor.document[0];
  let last = editor.document[editor.document.length - 1];
  while (last?.children.length) last = last.children[last.children.length - 1];
  const isText = (block: any) => editor.schema.blockSchema[block?.type]?.content === "inline";
  if (!isText(first) || !isText(last)) return commands.selectAll();
  // Du premier au dernier caractère, comme une sélection à la souris.
  let from = -1;
  let to = -1;
  doc.descendants((node: any, at: number) => {
    if (!node.isTextblock) return true;
    if (from < 0) from = at + 1;
    to = at + 1 + node.content.size;
    return false;
  });
  return commands.setTextSelection({ from, to });
}

export const blockKeys = createExtension({
  key: "amphi-block-keys",
  keyboardShortcuts: {
    // Rien à décaler (premier bloc, puce déjà au bord) : la touche ne fait rien, mais le curseur reste dans la page.
    // Sinon le navigateur passe au bouton ou au champ suivant, et ce qu'on tape ensuite est perdu.
    Tab: ({ editor }) => (inCode(editor) ? indentCode(editor, false) : !inTable(editor) && !editor.canNestBlock()),
    "Shift-Tab": ({ editor }) => (inCode(editor) && indentCode(editor, true)) || (!inTable(editor) && !editor.canUnnestBlock()),
    // Échap ferme les menus ; il ne doit pas faire perdre le curseur.
    Escape: ({ editor }) => !menuOpen(editor),
    ArrowDown: ({ editor }) => leaveLastBlock(editor),
    "Mod-a": ({ editor }) => selectWholePage(editor),
    // Toute la page sélectionnée : on l'efface, comme avec du texte (l'éditeur ne sait pas couper une page en deux).
    Enter: ({ editor }) => editor.prosemirrorState.selection.from === 0 && editor._tiptapEditor.commands.deleteSelection(),
  },
});

/** Toute la page copiée : ses blocs, sans la page qui les contient (collée, elle se rangeait sous la ligne du curseur). */
export function copiedBlocks(slice: any): any {
  const page = slice.content.firstChild;
  return page?.type.name === "blockGroup" && !slice.openStart ? new slice.constructor(page.content, 0, 0) : slice;
}

/** Raccourcis du bloc de code : « ``` » sans langage prend celui par défaut, et ⇥ est géré par blockKeys. */
export function codeKeys(extension: any, language: (typed: string) => string) {
  return (ctx: any) => {
    const base = typeof extension === "function" ? extension(ctx) : extension;
    const { Tab: _tab, ...keyboardShortcuts } = base.keyboardShortcuts;
    return {
      ...base,
      keyboardShortcuts,
      inputRules: [
        {
          find: /^```(.*?)\s$/,
          replace: ({ match }: { match: RegExpMatchArray }) => ({ type: "codeBlock", props: { language: language(match[1].trim()) }, content: [] }),
        },
      ],
    };
  };
}

/** « --- » devient un séparateur, et l'on continue à écrire sur la ligne d'après. ⌘Z rend les tirets. */
export const dividerKeys = createExtension({
  key: "divider-block-shortcuts",
  inputRules: [
    {
      find: /^(---|—-)$/,
      replace: ({ editor }) => {
        // On laisse d'abord le troisième tiret s'écrire (une étape d'annulation), puis on pose le séparateur.
        const { id } = editor.getTextCursorPosition().block;
        queueMicrotask(() => {
          const block = editor.getBlock(id) as any;
          if (block?.type !== "paragraph" || !/^(---|—-)$/.test(block.content?.map((c: any) => c.text ?? "").join(""))) return;
          editor.transact(() => continueAfter(editor, replaceLine(editor, block, [{ type: "divider" }])));
        });
        return undefined;
      },
    },
  ],
});

/** Remplace une ligne par des blocs, en gardant ce qui est rangé dessous. */
export function replaceLine(editor: any, line: any, blocks: any[]): any[] {
  const [first, ...rest] = blocks;
  const children = [...(first.children ?? []), ...(line.children ?? [])];
  return editor.replaceBlocks([line], [children.length ? { ...first, children } : first, ...rest]).insertedBlocks;
}

const isBlankLine = (block: any) => block?.type === "paragraph" && !block.content?.length && !block.children?.length;

/**
 * Place le curseur là où l'on continue à écrire après une insertion : dans le bloc s'il contient du texte
 * (encadré, code), dans la première case vide d'un tableau, sinon sur la ligne d'après (créée au besoin).
 * Un graphique ou une image sélectionnés avaleraient la frappe.
 */
export function continueAfter(editor: any, inserted: any[]) {
  const last = inserted[inserted.length - 1];
  if (!last) return;
  const kind = editor.schema.blockSchema[last.type]?.content;
  if (kind !== "none") {
    editor.setTextCursorPosition(last, "end");
    if (kind === "table") toFirstEmptyCell(editor, last.id);
    return;
  }
  editor.setTextCursorPosition(last, "start");
  const after = editor.getTextCursorPosition().nextBlock;
  const line = isBlankLine(after) ? after : editor.insertBlocks([{ type: "paragraph" }], last, "after")[0];
  editor.setTextCursorPosition(line, "start");
}

/** Première case vide d'un tableau (matrice SWOT, PESTEL) ; sans case vide, le curseur ne bouge pas. */
function toFirstEmptyCell(editor: any, id: string) {
  editor.transact((tr: any) => {
    let target = -1;
    tr.doc.descendants((block: any, at: number) => {
      if (block.type.name !== "blockContainer" || block.attrs.id !== id) return target < 0;
      block.firstChild.descendants((node: any, pos: number) => {
        // at + 2 : début du contenu du tableau ; + 1 : dans la case.
        if (target < 0 && node.type.name === "tableParagraph" && !node.childCount) target = at + 2 + pos + 1;
      });
      return false;
    });
    // La sélection est déjà une sélection de texte (setTextCursorPosition) : on en crée une du même type.
    if (target >= 0) tr.setSelection(tr.selection.constructor.create(tr.doc, target));
  });
}
