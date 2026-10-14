import { BlockNoteSchema, createCodeBlockSpec, createPageBreakBlockSpec, defaultBlockSpecs, defaultInlineContentSpecs } from "@blocknote/core";
import { codeBlockOptions } from "@blocknote/code-block";
import { CalloutBlock, ChartBlock } from "./blocks";
import { DiagramBlock, MathBlock } from "./extraBlocks";
import { PageLink } from "./pageLinks";
import { FileRef } from "./fileRefs";

/** Schéma de l'éditeur : blocs de base + code coloré (Python, R, SQL…) + graphiques, encadrés, schémas, formules. */
export const schema = BlockNoteSchema.create({
  blockSpecs: {
    ...defaultBlockSpecs,
    codeBlock: createCodeBlockSpec({ ...codeBlockOptions, defaultLanguage: "python", indentLineWithTab: true }),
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
