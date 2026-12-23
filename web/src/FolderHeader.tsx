import { useEffect, useRef, useState } from "react";
import type { PageMeta } from "./bridge";
import { EmojiPicker } from "./EmojiPicker";
import { composing } from "./keys";

/** En-tête d'une page affichée en dossier : icône et titre modifiables. */
export function FolderHeader({ page, onChange }: { page: PageMeta; onChange(title: string, icon: string): void }) {
  const [title, setTitle] = useState(page.title);
  const [picking, setPicking] = useState(false);
  useEffect(() => setTitle(page.title), [page.title]);
  // Page quittée au clavier (⌘[, ⌘K) avec un titre en cours de frappe : il est gardé.
  const latest = useRef({ title, page, onChange });
  latest.current = { title, page, onChange };
  useEffect(
    () => () => {
      const { title, page, onChange } = latest.current;
      if (title !== page.title) onChange(title, page.icon);
    },
    [],
  );
  return (
    <div className="folder-header">
      <button className="folder-header-icon" onClick={() => setPicking(true)} title="Changer l'icône">
        {page.icon || "📁"}
      </button>
      {picking && (
        <EmojiPicker
          onPick={(emoji) => {
            onChange(title, emoji);
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      )}
      <input
        className="folder-title"
        value={title}
        placeholder="Sans titre"
        onChange={(e) => setTitle(e.target.value)}
        onBlur={() => title !== page.title && onChange(title, page.icon)}
        onKeyDown={(e) => {
          if (composing(e)) return;
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") setTitle(page.title);
        }}
      />
    </div>
  );
}
