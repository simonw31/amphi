import { useCallback, type Dispatch, type RefObject, type SetStateAction } from "react";
import { BlockNoteEditor } from "@blocknote/core";
import { call, type FileMeta, type Page, type PageMeta } from "./bridge";
import { cleanMarkdown, currentEngine, ENGINE_LABEL, PAGE_TASKS, pagePrompt, parseJsonReply, removeJob, startJob, type PageTask } from "./ai";
import type { EditorHandle } from "./PageEditor";
import type { QuizData, StoredQuiz } from "./Quiz";

// Production avec l'IA à partir d'une page ou d'un document : fiche, quiz, flashcards, notes de cours.

export type Task = PageTask | "notes";
type Toast = { label: string; run(): void };

/** Éditeur invisible, seulement pour convertir du Markdown en blocs. */
let parser: BlockNoteEditor | null = null;
function markdownToBlocks(markdown: string) {
  parser ??= BlockNoteEditor.create();
  return parser.tryParseMarkdownToBlocks(markdown);
}

const NOTES_TASK = {
  label: "Notes de cours",
  instruction:
    "Transforme ce support de cours en notes de cours claires et complètes, en Markdown : un titre ## par partie, des puces, " +
    "les définitions avec le terme en gras, les exemples, des tableaux quand c'est utile. Garde toutes les informations importantes, " +
    "chiffres et noms exacts ; n'invente rien et ne recopie pas les mentions inutiles (numéros de diapo, en-têtes répétés).",
};

function taskLabel(task: Task) {
  return task === "notes" ? NOTES_TASK.label : PAGE_TASKS[task].label;
}

export function useProduce(deps: {
  currentRef: RefObject<Page | null>;
  pagesRef: RefObject<PageMeta[]>;
  editorRef: RefObject<EditorHandle | null>;
  flash(message: string, action?: Toast): void;
  open(id: string): Promise<void>;
  refresh(): Promise<PageMeta[]>;
  refreshCounts(): Promise<void>;
  loadQuizzes(pageId: string): Promise<void>;
  setExpanded: Dispatch<SetStateAction<Set<string>>>;
  setPlaying(quiz: StoredQuiz): void;
  onReview(): void;
}) {
  const { currentRef, pagesRef, editorRef, flash, open, refresh, refreshCounts, loadQuizzes, setExpanded, setPlaying, onReview } = deps;

  /** Lance une production (fiche, quiz, flashcards, notes) sur un texte source et range le résultat. */
  const produce = useCallback(
    async (task: Task, source: { pageId: string; title: string; markdown: string; images: string[] }) => {
      const prompt =
        task === "notes"
          ? {
              system: pagePrompt("sheet", source.title, "").system,
              prompt: `Consigne : ${NOTES_TASK.instruction}\n\nDocument : « ${source.title} »\n\nContenu :\n<<<\n${source.markdown.slice(0, 60000)}\n>>>`,
            }
          : pagePrompt(task, source.title, source.markdown);
      const { id, done } = startJob({
        pageId: source.pageId,
        kind: "page",
        blockIds: [],
        mode: "insert",
        action: { id: "custom", label: taskLabel(task), icon: "✦", instruction: "" },
        custom: "",
        label: taskLabel(task),
        engine: currentEngine(),
        request: { ...prompt, images: source.images, attachImages: false },
      });
      try {
        const text = await done;
        removeJob(id);
        if (task === "sheet" || task === "notes") {
          const blocks = markdownToBlocks(cleanMarkdown(text));
          const page = await call<Page>("createPage", {
            parentId: source.pageId,
            title: `${task === "sheet" ? "Fiche" : "Notes"} — ${source.title || "Sans titre"}`,
            icon: task === "sheet" ? "📝" : "🗒️",
            content: JSON.stringify(blocks),
          });
          setExpanded((set) => new Set(set).add(source.pageId));
          await refresh();
          flash(`${taskLabel(task)} prête`, { label: "Ouvrir", run: () => void open(page.id) });
        } else if (task === "quiz") {
          const data = parseJsonReply<QuizData>(text);
          if (!data.questions?.length) throw new Error("Le quiz est vide.");
          const title = data.title || `Quiz — ${source.title}`;
          const quizId = await call<string>("saveQuiz", { pageId: source.pageId, title, data: JSON.stringify(data) });
          if (currentRef.current?.id === source.pageId) await loadQuizzes(source.pageId);
          const stored: StoredQuiz = { id: quizId, pageId: source.pageId, title, data: JSON.stringify(data), best: null, createdAt: Date.now() / 1000 };
          flash(`Quiz prêt : ${data.questions.length} questions`, { label: "Lancer", run: () => setPlaying(stored) });
        } else {
          const data = parseJsonReply<{ cards: { front: string; back: string }[] }>(text);
          const count = await call<number>("addCards", { pageId: source.pageId, cards: data.cards ?? [] });
          await refreshCounts();
          flash(`${count} flashcards ajoutées`, { label: "Réviser", run: onReview });
        }
      } catch (error) {
        removeJob(id);
        const message = error instanceof Error ? error.message : String(error);
        if (message !== "Annulé.") flash(`${taskLabel(task)} : ${message}`);
      }
    },
    [flash, open, refresh, refreshCounts, loadQuizzes, currentRef, setExpanded, setPlaying, onReview],
  );

  const runPageTask = useCallback(
    async (task: PageTask) => {
      const page = currentRef.current;
      const editor = editorRef.current;
      if (!page) return;
      if (!editor) return flash("Ouvre la page en mode document pour produire à partir de ses notes.");
      await editor.flush();
      const markdown = editor.markdown();
      const images = editor.imageUrls();
      if (!markdown.replace(/!\[[^\]]*\]\([^)]*\)/g, "").trim() && !images.length) return flash("La page est vide.");
      const title = pagesRef.current.find((p) => p.id === page.id)?.title || page.title;
      await produce(task, { pageId: page.id, title, markdown, images });
    },
    [flash, produce, currentRef, editorRef, pagesRef],
  );

  const runFileTask = useCallback(
    async (file: FileMeta, task: Task) => {
      const text = await call<string>("fileText", { id: file.id });
      if (!text.trim()) return flash("Ce document ne contient pas de texte lisible (scan ?).");
      await produce(task, { pageId: file.pageId ?? currentRef.current?.id ?? "", title: file.name.replace(/\.[^.]+$/, ""), markdown: text, images: [] });
    },
    [flash, produce, currentRef],
  );

  const slidesToNotes = useCallback(() => {
    const count = editorRef.current?.slidesToNotes() ?? 0;
    flash(count ? `${count} diapo${count > 1 ? "s" : ""} confiée${count > 1 ? "s" : ""} à ${ENGINE_LABEL[currentEngine()]}` : "Aucune photo dans cette page.");
  }, [flash, editorRef]);

  return { runPageTask, runFileTask, slidesToNotes };
}
