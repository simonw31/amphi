import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { composing, useRealHover } from "./keys";

export type MenuItem =
  | { label: string; icon?: ReactNode; hint?: string; danger?: boolean; disabled?: boolean; run(): void }
  | "separator"
  | { section: string };

// Menus ouverts : l'aperçu natif d'un document (posé au-dessus de l'interface) se masque pendant ce temps.
let openMenus = 0;
const listeners = new Set<() => void>();
const count = (delta: number) => {
  openMenus += delta;
  listeners.forEach((l) => l());
};
export const useMenuOpen = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => openMenus > 0,
  );

/** Menu contextuel (clic droit ou bouton ⋯), navigable au clavier. */
export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  const actionable = items.filter((i): i is Extract<MenuItem, { run(): void }> => typeof i === "object" && "run" in i && !i.disabled);
  const [index, setIndex] = useState(-1);
  const hovered = useRealHover();

  useEffect(() => {
    count(1);
    return () => count(-1);
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Taille finale (offset…) : le rectangle à l'écran est encore réduit par l'animation d'ouverture.
    const [w, h] = [el.offsetWidth, el.offsetHeight];
    setPos({ x: Math.max(8, Math.min(x, window.innerWidth - w - 8)), y: Math.max(8, Math.min(y, window.innerHeight - h - 8)) });
  }, [x, y]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const onKey = (e: KeyboardEvent) => {
      if (composing(e)) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setIndex((i) => (e.key === "ArrowDown" ? (i + 1) % actionable.length : i <= 0 ? actionable.length - 1 : i - 1));
      } else if (e.key === "Enter" && index >= 0) {
        e.preventDefault();
        onClose();
        actionable[index].run();
      }
    };
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", onClose);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose, actionable, index]);

  return (
    <div className="context-menu" ref={ref} style={{ left: pos.x, top: pos.y }} role="menu">
      {items.map((item, i) => {
        if (item === "separator") return <div key={i} className="menu-sep" />;
        if ("section" in item) return <div key={i} className="menu-section">{item.section}</div>;
        const active = actionable[index] === item;
        return (
          <button
            key={i}
            role="menuitem"
            className={`menu-item${item.danger ? " danger" : ""}${active ? " active" : ""}`}
            disabled={item.disabled}
            onMouseMove={(e) => hovered(e) && setIndex(actionable.indexOf(item))}
            onClick={() => {
              onClose();
              item.run();
            }}
          >
            <span className="menu-icon">{item.icon}</span>
            <span className="menu-label">{item.label}</span>
            {item.hint && <kbd>{item.hint}</kbd>}
          </button>
        );
      })}
    </div>
  );
}
