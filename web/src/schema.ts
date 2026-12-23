import { BlockNoteSchema, createCodeBlockSpec, createPageBreakBlockSpec, defaultBlockSpecs, defaultInlineContentSpecs } from "@blocknote/core";
import { codeBlockOptions } from "@blocknote/code-block";
import { CalloutBlock, ChartBlock } from "./blocks";
import { codeKeys, dividerKeys } from "./blockKeys";
import { DiagramBlock, MathBlock } from "./extraBlocks";
import { PageLink } from "./pageLinks";
import { FileRef } from "./fileRefs";

const DEFAULT_LANGUAGE = "python";
const LANGUAGES: Record<string, { name: string; aliases?: string[] }> = codeBlockOptions.supportedLanguages;

/** Langage connu de l'éditeur, à partir de son nom ou d'un alias (« js » → javascript). */
function knownLanguage(language: string): string | undefined {
  const l = language.trim().toLowerCase();
  return Object.keys(LANGUAGES).find((id) => id === l || LANGUAGES[id].aliases?.includes(l));
}

/**
 * Bloc de code. BlockNote lève une erreur sur un langage qu'il ne connaît pas (« ``` » tapé sans langage, ```matlab
 * collé ou écrit par un agent) : la frappe se perdait, puis la page ne s'ouvrait plus. Ici, il s'affiche en texte
 * simple, et le nom du langage reste enregistré.
 */
function codeBlockSpec() {
  const spec = createCodeBlockSpec({ ...codeBlockOptions, defaultLanguage: DEFAULT_LANGUAGE, indentLineWithTab: true });
  const { implementation } = spec;
  const shown = (block: any) => ({ ...block, props: { ...block.props, language: knownLanguage(block.props.language ?? "") ?? "text" } });
  return {
    ...spec,
    implementation: {
      ...implementation,
      meta: { ...implementation.meta, highlight: (block: any) => shown(block).props.language },
      render(this: any, block: any, editor: any) {
        return implementation.render.call(this, shown(block), editor);
      },
    },
    extensions: spec.extensions?.map((extension) => codeKeys(extension, (l) => knownLanguage(l) ?? (l || DEFAULT_LANGUAGE))),
  } as typeof spec;
}

/** Schéma de l'éditeur : blocs de base + code coloré (Python, R, SQL…) + graphiques, encadrés, schémas, formules. */
export const schema = BlockNoteSchema.create({
  blockSpecs: {
    ...defaultBlockSpecs,
    codeBlock: codeBlockSpec(),
    divider: { ...defaultBlockSpecs.divider, extensions: [dividerKeys] },
    chart: ChartBlock(),
    callout: CalloutBlock(),
    diagram: DiagramBlock(),
    math: MathBlock(),
    // Saut de page : nouvelle feuille dans la vue « Mise en page », au PDF et dans Word.
    pageBreak: createPageBreakBlockSpec(),
  },
  // « @ » : lien vers une autre page.
  inlineContentSpecs: { ...defaultInlineContentSpecs, pageLink: PageLink, fileRef: FileRef },
});

export const CODE_LANGUAGES = Object.entries(codeBlockOptions.supportedLanguages).map(([id, l]) => ({ id, name: l.name }));

/** Langages qu'Amphi sait exécuter sur le Mac. */
export const RUNNABLE = new Set(["python", "py", "r"]);
