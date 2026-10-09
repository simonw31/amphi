import { useEffect, useState } from "react";
import type { PageMeta } from "./bridge";
import { EmojiPicker } from "./EmojiPicker";

/** En-tête d'une page affichée en dossier : icône et titre modifiables. */
export function FolderHeader({ page, onChange }: { page: PageMeta; onChange(title: string, icon: string): void }) {
  const [title, setTitle] = useState(page.title);
  const [picking, setPicking] = useState(false);
  useEffect(() => setTitle(page.title), [page.id, page.title]);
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
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      />
    </div>
  );
}
