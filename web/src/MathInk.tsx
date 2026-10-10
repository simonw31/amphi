import "./mathink.css";
import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { useDarkMode } from "./useDarkMode";

/** Un point du trait, en px CSS du canevas, avec son épaisseur. */
type Pt = { x: number; y: number; w: number };
type Stroke = Pt[];

const BASE_WIDTH = 3;
const EXPORT_INK = "#111";
const EXPORT_PAD = 24;
const EXPORT_MAX = 1600;
const EXPORT_MIN = 160;

const mid = (a: Pt, b: Pt) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Trace le morceau qui se termine au point i (courbe passant par les milieux). */
function drawSegment(ctx: CanvasRenderingContext2D, pts: Stroke, i: number) {
  const ctrl = pts[i - 1];
  const start = i === 1 ? pts[0] : mid(pts[i - 2], ctrl);
  const end = mid(ctrl, pts[i]);
  ctx.lineWidth = ctrl.w;
  ctx.beginPath();
  ctx.moveTo(start.x, start.y);
  ctx.quadraticCurveTo(ctrl.x, ctrl.y, end.x, end.y);
  ctx.stroke();
}

/** Ferme le trait : dernier bout droit, ou un point si on a juste tapé. */
function drawTail(ctx: CanvasRenderingContext2D, pts: Stroke) {
  const last = pts[pts.length - 1];
  if (pts.length === 1) {
    ctx.beginPath();
    ctx.arc(last.x, last.y, last.w / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  const from = mid(pts[pts.length - 2], last);
  ctx.lineWidth = last.w;
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
}

function drawStroke(ctx: CanvasRenderingContext2D, pts: Stroke) {
  for (let i = 1; i < pts.length; i++) drawSegment(ctx, pts, i);
  drawTail(ctx, pts);
}

function setInk(ctx: CanvasRenderingContext2D, color: string) {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
}

/** Rend les traits sur fond blanc, recadrés, et renvoie le PNG en base64. */
function exportPng(strokes: Stroke[]): string | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of strokes)
    for (const p of s) {
      const r = p.w / 2;
      minX = Math.min(minX, p.x - r);
      minY = Math.min(minY, p.y - r);
      maxX = Math.max(maxX, p.x + r);
      maxY = Math.max(maxY, p.y + r);
    }
  if (!isFinite(minX)) return null;
  const bw = Math.max(1, maxX - minX);
  const bh = Math.max(1, maxY - minY);

  // Échelle 2 par défaut, plafonnée à 1600 px sur le grand côté
  const room = EXPORT_MAX - EXPORT_PAD * 2;
  const capScale = room / Math.max(bw, bh);
  let scale = Math.min(2, capScale);
  // Petit dessin : on agrandit un peu (sans exagérer l'épaisseur)
  const short = Math.min(bw, bh) * scale + EXPORT_PAD * 2;
  if (short < EXPORT_MIN) {
    const wanted = (EXPORT_MIN - EXPORT_PAD * 2) / Math.min(bw, bh);
    scale = Math.max(scale, Math.min(wanted, 4, capScale));
  }

  const contentW = bw * scale;
  const contentH = bh * scale;
  // Si c'est encore trop petit, on complète avec du blanc autour
  const width = Math.ceil(Math.max(contentW + EXPORT_PAD * 2, EXPORT_MIN));
  const height = Math.ceil(Math.max(contentH + EXPORT_PAD * 2, EXPORT_MIN));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.translate((width - contentW) / 2, (height - contentH) / 2);
  ctx.scale(scale, scale);
  ctx.translate(-minX, -minY);
  setInk(ctx, EXPORT_INK);
  for (const s of strokes) drawStroke(ctx, s);

  const url = canvas.toDataURL("image/png");
  return url.slice(url.indexOf(",") + 1);
}

/** Fenêtre pour écrire une formule à la main avant de la convertir en LaTeX. */
export function MathInk({ onClose, onConvert }: { onClose(): void; onConvert(pngBase64: string): void }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const strokes = useRef<Stroke[]>([]);
  const current = useRef<{ id: number; rect: DOMRect; pts: Stroke } | null>(null);
  const penSeen = useRef(false);
  const ink = useRef("#111");
  const [count, setCount] = useState(0);
  const dark = useDarkMode();

  const context = () => canvasRef.current?.getContext("2d") ?? null;

  const readInk = () => {
    const c = canvasRef.current;
    if (c) ink.current = getComputedStyle(c).getPropertyValue("--text").trim() || ink.current;
  };

  // Redessin complet : annulation, effacement, taille ou thème
  const redraw = useCallback(() => {
    const c = canvasRef.current;
    const ctx = context();
    if (!c || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    setInk(ctx, ink.current);
    for (const s of strokes.current) drawStroke(ctx, s);
  }, []);

  // Canevas net sur Retina, recalé quand le panneau change de taille
  useEffect(() => {
    const box = boxRef.current;
    const c = canvasRef.current;
    if (!box || !c) return;
    const fit = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = Math.round(box.clientWidth * dpr);
      const h = Math.round(box.clientHeight * dpr);
      if (c.width !== w || c.height !== h) {
        c.width = w;
        c.height = h;
      }
      readInk();
      redraw();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    return () => ro.disconnect();
  }, [redraw]);

  useEffect(() => {
    readInk();
    redraw();
  }, [dark, redraw]);

  useEffect(() => {
    dialogRef.current?.focus({ preventScroll: true });
  }, []);

  const widthFor = (e: PointerEvent) => {
    if (e.pointerType !== "pen") return BASE_WIDTH;
    const p = e.pressure || 0.5;
    return BASE_WIDTH * (0.55 + p * 0.9);
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    dialogRef.current?.focus({ preventScroll: true });
    if (current.current) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (e.pointerType === "pen") penSeen.current = true;
    // Paume posée pendant qu'on écrit au stylet : on l'ignore
    if (e.pointerType === "touch" && penSeen.current) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    readInk();
    const rect = e.currentTarget.getBoundingClientRect();
    const pt = { x: e.clientX - rect.left, y: e.clientY - rect.top, w: widthFor(e.nativeEvent) };
    current.current = { id: e.pointerId, rect, pts: [pt] };
    strokes.current.push(current.current.pts);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const cur = current.current;
    if (!cur || cur.id !== e.pointerId) return;
    const ctx = context();
    if (!ctx) return;
    setInk(ctx, ink.current);
    const events = e.nativeEvent.getCoalescedEvents?.() ?? [];
    const list = events.length ? events : [e.nativeEvent];
    for (const ev of list) {
      const x = ev.clientX - cur.rect.left;
      const y = ev.clientY - cur.rect.top;
      const last = cur.pts[cur.pts.length - 1];
      // Points trop proches : inutile de les garder
      if (Math.hypot(x - last.x, y - last.y) < 0.75) continue;
      cur.pts.push({ x, y, w: widthFor(ev) });
      drawSegment(ctx, cur.pts, cur.pts.length - 1);
    }
  };

  const endStroke = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const cur = current.current;
    if (!cur || cur.id !== e.pointerId) return;
    current.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    const ctx = context();
    if (ctx) {
      setInk(ctx, ink.current);
      drawTail(ctx, cur.pts);
    }
    setCount(strokes.current.length);
  };

  const undo = () => {
    if (current.current || !strokes.current.length) return;
    strokes.current.pop();
    setCount(strokes.current.length);
    redraw();
  };

  const clear = () => {
    if (current.current) return;
    strokes.current = [];
    setCount(0);
    redraw();
  };

  const convert = () => {
    if (current.current || !strokes.current.length) return;
    const png = exportPng(strokes.current);
    if (png) onConvert(png);
  };

  const onKeyDown = (e: ReactKeyboardEvent) => {
    const mod = e.metaKey || e.ctrlKey;
    let handled = true;
    if (e.key === "Escape") onClose();
    else if (mod && e.key === "Enter") convert();
    else if (mod && !e.shiftKey && e.key.toLowerCase() === "z") undo();
    else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  return (
    <div className="mink-backdrop">
      <div
        ref={dialogRef}
        className="mink-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Écrire une formule à la main"
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <header className="mink-head">
          <h2>Écris ta formule</h2>
          <p>Dessine au trackpad (clic maintenu), à la souris ou à l'Apple Pencil.</p>
        </header>

        <div ref={boxRef} className="mink-board">
          <canvas
            ref={canvasRef}
            className="mink-canvas"
            aria-label="Zone de dessin"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endStroke}
            onPointerCancel={endStroke}
          />
          {count === 0 && <span className="mink-placeholder">Ta formule ici</span>}
        </div>

        <footer className="mink-foot">
          <div className="mink-group">
            <button type="button" className="mink-btn" onClick={undo} disabled={count === 0} title="⌘Z">
              Annuler le trait
            </button>
            <button type="button" className="mink-btn" onClick={clear} disabled={count === 0}>
              Effacer
            </button>
          </div>
          <div className="mink-group">
            <button type="button" className="mink-btn" onClick={onClose} title="Échap">
              Fermer
            </button>
            <button type="button" className="primary" onClick={convert} disabled={count === 0}>
              Convertir en LaTeX <kbd>⌘↵</kbd>
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
