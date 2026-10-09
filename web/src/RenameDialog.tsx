/** Petite fenêtre pour renommer une page ou un dossier (null : annulé). */
export function RenameDialog({ title, onDone }: { title: string; onDone(value: string | null): void }) {
  return (
    <div className="overlay" onMouseDown={() => onDone(null)}>
      <form
        className="rename-dialog"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          onDone(String(new FormData(e.currentTarget).get("name") ?? "").trim());
        }}
      >
        <label>
          Renommer
          <input name="name" autoFocus defaultValue={title} onFocus={(e) => e.target.select()} onKeyDown={(e) => e.key === "Escape" && onDone(null)} />
        </label>
        <div className="rename-actions">
          <button type="button" onClick={() => onDone(null)}>
            Annuler
          </button>
          <button type="submit" className="primary">
            Renommer
          </button>
        </div>
      </form>
    </div>
  );
}
