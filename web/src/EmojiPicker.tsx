import { useEffect, useRef } from "react";

const EMOJIS = [
  "📚", "📓", "📝", "🎓", "🧠", "💡", "📌", "📎", "🗂️", "📁",
  "📊", "📈", "💶", "🏦", "🏛️", "⚖️", "🌍", "♟️", "📐", "🔎",
  "🧪", "🧮", "💻", "🐍", "🗓️", "✅", "⏰", "🎯", "🚀", "⭐️",
  "🔥", "❤️", "🟦", "🟩", "🟨", "🟥", "🟪", "⚫️", "✏️", "🎤",
];

export function EmojiPicker({ onPick, onClose }: { onPick(emoji: string): void; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return (
    <div className="emoji-picker" ref={ref}>
      <div className="emoji-grid">
        {EMOJIS.map((emoji) => (
          <button key={emoji} onClick={() => onPick(emoji)}>
            {emoji}
          </button>
        ))}
      </div>
      <button className="emoji-remove" onClick={() => onPick("")}>
        Retirer l'icône
      </button>
    </div>
  );
}
