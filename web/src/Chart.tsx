import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import "./chart.css";

export type ChartKind =
  | "bar"
  | "hbar"
  | "line"
  | "area"
  | "pie"
  | "stacked"
  | "stacked100"
  | "scatter"
  | "bubble"
  | "radar"
  | "waterfall"
  | "funnel"
  | "treemap";

export type ChartData = { labels: string[]; series: { name: string; values: (number | null)[] }[] };

/** `hint` : format attendu des données ; `sample` : jeu d'exemple au bon format ; `group` : rubrique du sélecteur. */
export type ChartKindInfo = { id: ChartKind; label: string; group: string; hint: string; sample: string };

const SERIES_HINT = "Catégorie ; Série 1 ; Série 2…";

export const CHART_KINDS: ChartKindInfo[] = [
  { id: "bar", label: "Colonnes", group: "Comparer", hint: SERIES_HINT, sample: "Année;Chiffre d'affaires;Résultat\n2022;120;14\n2023;138;17\n2024;151;21\n2025;167;19" },
  { id: "hbar", label: "Barres", group: "Comparer", hint: SERIES_HINT, sample: "Concurrent;Part de marché\nLeader;34\nChallenger;22\nNotre marque;15\nSuiveur;11\nAutres;18" },
  { id: "stacked", label: "Colonnes empilées", group: "Comparer", hint: `${SERIES_HINT} (les séries s'empilent)`, sample: "Année;France;Europe;Reste du monde\n2022;60;35;25\n2023;64;42;32\n2024;66;50;41\n2025;70;55;52" },
  { id: "radar", label: "Radar", group: "Comparer", hint: "Critère ; Série 1 ; Série 2… (3 à 10 critères, même échelle)", sample: "Critère;Notre offre;Concurrent A;Concurrent B\nPrix;4;3;5\nQualité;5;4;3\nService client;3;4;2\nInnovation;4;2;3\nNotoriété;2;5;3\nDistribution;3;4;4" },
  { id: "line", label: "Courbes", group: "Évolution", hint: SERIES_HINT, sample: "Trimestre;Airbnb;Booking\nT1;31;42\nT2;33;41\nT3;36;40\nT4;38;39" },
  { id: "area", label: "Aires", group: "Évolution", hint: SERIES_HINT, sample: "Mois;Visites\nJanv.;1200\nFévr.;1350\nMars;1600\nAvr.;1550\nMai;1900\nJuin;2300" },
  { id: "pie", label: "Anneau", group: "Répartition", hint: "Catégorie ; Valeur (8 parts au plus)", sample: "Poste;Coûts\nPersonnel;45\nLoyers;20\nMarketing;15\nR&D;12\nAutres;8" },
  { id: "stacked100", label: "Empilées 100 %", group: "Répartition", hint: `${SERIES_HINT} (part de chaque série par catégorie)`, sample: "Année;En ligne;Magasins;Grossistes\n2022;18;62;20\n2023;24;58;18\n2024;31;53;16\n2025;37;49;14" },
  { id: "treemap", label: "Treemap", group: "Répartition", hint: "Catégorie ; Valeur (positive)", sample: "Segment;CA\nGrandes entreprises;120\nPME;85\nAdministrations;40\nParticuliers;32\nStartups;14\nAssociations;8" },
  { id: "waterfall", label: "Cascade", group: "Étapes", hint: "Étape ; Variation (1re ligne = départ, dernière ligne « Total » facultative)", sample: "Étape;Montant\nRésultat 2024;150\nEffet volume;+18\nEffet prix;+9\nCoûts matières;-12\nMarketing;-6\nTotal;" },
  { id: "funnel", label: "Entonnoir", group: "Étapes", hint: "Étape ; Valeur (du premier au dernier étage)", sample: "Étape;Personnes\nVisiteurs;12000\nInscrits;4200\nEssai gratuit;1500\nClients;380\nClients fidèles;150" },
  { id: "scatter", label: "Nuage de points", group: "Relation entre deux mesures", hint: "Libellé ; X ; Y", sample: "Produit;Prix (€);Satisfaction (/10)\nAlpha;12;7,1\nBêta;18;7,8\nGamma;25;8,4\nDelta;9;6,2\nEpsilon;32;8,1\nZêta;15;6,9" },
  { id: "bubble", label: "Bulles", group: "Relation entre deux mesures", hint: "Libellé ; X ; Y ; Taille", sample: "Activité;Part de marché relative;Croissance du marché (%);CA (M€)\nBoissons;1,8;3;420\nSnacks;1,3;14;260\nPlats préparés;0,4;16;90\nSurgelés;0,3;2;60\nBio;0,7;11;130" },
];

/** Lit un tableau collé : virgules, points-virgules ou tabulations ; décimales « 1,5 » acceptées. */
export function parseChartData(text: string): ChartData {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return { labels: [], series: [] };
  const sep = lines[0].includes("\t") ? "\t" : lines[0].includes(";") ? ";" : ",";
  const rows = lines.map((l) => l.split(sep).map((c) => c.trim()));
  const header = rows[0];
  const number = (cell: string | undefined) => {
    if (cell === undefined || cell === "") return null;
    const cleaned = cell.replace(/[\s%€$]/g, "").replace(sep === "," ? /(?!)/ : ",", ".");
    const value = Number(cleaned);
    return Number.isFinite(value) ? value : null;
  };
  const series = header.slice(1).map((name, i) => ({ name: name || `Série ${i + 1}`, values: rows.slice(1).map((r) => number(r[i + 1])) }));
  return { labels: rows.slice(1).map((r) => r[0] ?? ""), series };
}

const format = (value: number, unit: string) =>
  `${value.toLocaleString("fr-FR", { maximumFractionDigits: 2 })}${unit ? (unit === "%" ? " %" : ` ${unit}`) : ""}`;

/** Graduations « propres » (0, 5, 10…). */
function niceTicks(min: number, max: number, count = 5) {
  if (min === max) max = min + 1;
  const span = max - min;
  const step0 = span / count;
  const magnitude = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => span / s <= count) ?? 10 * magnitude;
  const start = Math.floor(min / step) * step;
  const end = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= end + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return ticks;
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

type Tip = { x: number; y: number; key?: string; title: string; rows: { name: string; value: string; slot: number }[] };

type Series = ChartData["series"][number];

/** Ce dont les graphiques ajoutés ont besoin ; `hot` = clé de la marque survolée. */
type Ctx = {
  width: number;
  height: number;
  title: string;
  unit: string;
  labels: string[];
  series: Series[];
  hot: string | null;
  show: (e: React.MouseEvent, tip: Omit<Tip, "x" | "y">) => void;
  hide: () => void;
};

const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const textWidth = (s: string, size = 11.5) => s.length * size * 0.58;
const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
const signed = (v: number, unit: string) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${format(Math.abs(v), unit)}`;
const percent = (v: number) => `${v.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`;
const dim = (c: Ctx, key: string) => (c.hot && c.hot !== key ? "chart-dim" : undefined);

/** Rectangle aux coins arrondis à la demande (haut gauche, haut droit, bas droit, bas gauche). */
function rectPath(x: number, y: number, w: number, h: number, corners: [number, number, number, number]) {
  const [a, b, d, e] = corners.map((r) => Math.max(0, Math.min(r, w / 2, h / 2)));
  return `M ${x + a} ${y} H ${x + w - b} Q ${x + w} ${y} ${x + w} ${y + b} V ${y + h - d} Q ${x + w} ${y + h} ${x + w - d} ${y + h} H ${x + e} Q ${x} ${y + h} ${x} ${y + h - e} V ${y + a} Q ${x} ${y} ${x + a} ${y} Z`;
}

/** Cadre commun aux colonnes empilées et à la cascade : axe des valeurs à gauche, catégories en bas. */
function columnFrame(c: Ctx, ticks: number[], tickText: (t: number) => string) {
  const left = Math.max(36, Math.max(...ticks.map((t) => textWidth(tickText(t)))) + 14);
  const pad = { top: 18, right: 16, bottom: 34, left };
  const plotW = c.width - pad.left - pad.right;
  const plotH = c.height - pad.top - pad.bottom;
  const n = c.labels.length;
  const band = plotW / n;
  const lo = ticks[0];
  const hi = ticks[ticks.length - 1];
  const xAt = (i: number) => pad.left + band * (i + 0.5);
  const yAt = (v: number) => pad.top + (1 - (v - lo) / (hi - lo)) * plotH;
  const every = Math.ceil((n * 64) / plotW);
  const axis = (
    <>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={pad.left} x2={c.width - pad.right} y1={yAt(t)} y2={yAt(t)} className={t === 0 ? "chart-base" : "chart-grid"} />
          <text x={pad.left - 8} y={yAt(t) + 4} textAnchor="end" className="chart-axis">
            {tickText(t)}
          </text>
        </g>
      ))}
      {c.labels.map((label, i) =>
        i % every ? null : (
          <text key={i} x={xAt(i)} y={c.height - 12} textAnchor="middle" className="chart-axis">
            {short(label, 14)}
          </text>
        ),
      )}
    </>
  );
  return { pad, plotW, plotH, band, xAt, yAt, axis };
}

/** Colonnes empilées (valeurs) ou empilées à 100 % (parts de chaque catégorie). */
function stackedPlot(c: Ctx, share: boolean) {
  const { labels, series, unit } = c;
  const up = labels.map((_, i) => series.reduce((sum, s) => sum + Math.max(0, s.values[i] ?? 0), 0));
  const down = labels.map((_, i) => series.reduce((sum, s) => sum + Math.min(0, s.values[i] ?? 0), 0));
  const ticks = share ? [0, 25, 50, 75, 100] : niceTicks(Math.min(0, ...down), Math.max(0, ...up));
  const f = columnFrame(c, ticks, (t) => (share ? `${t} %` : t.toLocaleString("fr-FR")));
  const thick = Math.min(24, f.band * 0.6);
  // À 100 %, seules les valeurs positives comptent.
  const part = (v: number, i: number) => (up[i] ? (Math.max(0, v) / up[i]) * 100 : 0);
  return (
    <svg width={c.width} height={c.height} role="img" aria-label={c.title}>
      {f.axis}
      {labels.map((label, i) => {
        let top = 0;
        let bottom = 0;
        const segs = series.flatMap((s, j) => {
          const raw = s.values[i];
          const v = raw === null ? 0 : share ? part(raw, i) : raw;
          if (!v) return [];
          const from = v > 0 ? top : bottom;
          if (v > 0) top += v;
          else bottom += v;
          return [{ j, from, to: from + v }];
        });
        const lastUp = segs.filter((s) => s.to > s.from).pop();
        const lastDown = segs.filter((s) => s.to < s.from).pop();
        const x = f.xAt(i) - thick / 2;
        const key = `c${i}`;
        const total = up[i] + down[i];
        const cap = !share && labels.length <= 12 && textWidth(format(total, "")) <= f.band - 4;
        return (
          <g
            key={i}
            className={dim(c, key)}
            onMouseMove={(e) =>
              c.show(e, {
                key,
                title: label,
                rows: [
                  ...series.map((s, k) => {
                    const raw = s.values[i];
                    const value = raw === null ? "—" : share ? `${percent(part(raw, i))} · ${format(raw, unit)}` : format(raw, unit);
                    return { name: s.name, value, slot: k + 1 };
                  }),
                  ...(share ? [] : [{ name: "Total", value: format(total, unit), slot: 0 }]),
                ],
              })
            }
            onMouseLeave={c.hide}
          >
            <rect x={f.xAt(i) - f.band / 2} y={f.pad.top} width={f.band} height={f.plotH} fill="transparent" />
            {segs.map((s) => {
              const positive = s.to > s.from;
              let y0 = f.yAt(Math.max(s.from, s.to));
              let y1 = f.yAt(Math.min(s.from, s.to));
              // 2 px de fond entre deux segments empilés.
              if (s.from !== 0) {
                if (positive) y1 -= 2;
                else y0 += 2;
              }
              if (y1 - y0 < 0.5) return null;
              const corners: [number, number, number, number] = positive
                ? s === lastUp ? [4, 4, 0, 0] : [0, 0, 0, 0]
                : s === lastDown ? [0, 0, 4, 4] : [0, 0, 0, 0];
              return <path key={s.j} d={rectPath(x, y0, thick, y1 - y0, corners)} className={`chart-solid slot-${s.j + 1}`} />;
            })}
            {cap && (
              <text x={f.xAt(i)} y={f.yAt(up[i]) - 6} textAnchor="middle" className="chart-value">
                {format(total, "")}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

/** Cascade : départ, variations successives, total éventuel (ligne « Total »). */
function waterfallPlot(c: Ctx) {
  const { labels, unit } = c;
  const values = c.series[0].values;
  let run = 0;
  const steps = labels.map((label, i) => {
    const raw = values[i] ?? 0;
    if (i === 0) run = raw;
    if (i === 0 || plain(label) === "total") return { type: "total" as const, from: 0, to: run, delta: run };
    const from = run;
    run += raw;
    return { type: raw >= 0 ? ("up" as const) : ("down" as const), from, to: run, delta: raw };
  });
  const ends = steps.flatMap((s) => [s.from, s.to]);
  const ticks = niceTicks(Math.min(0, ...ends), Math.max(0, ...ends));
  const f = columnFrame(c, ticks, (t) => t.toLocaleString("fr-FR"));
  const thick = Math.min(24, f.band * 0.6);
  const slots = { up: 3, down: 8, total: 1 };
  return (
    <svg width={c.width} height={c.height} role="img" aria-label={c.title}>
      {f.axis}
      {steps.slice(0, -1).map((s, i) => (
        <line key={i} x1={f.xAt(i) + thick / 2} x2={f.xAt(i + 1) - thick / 2} y1={f.yAt(s.to)} y2={f.yAt(s.to)} className="chart-connector" />
      ))}
      {steps.map((s, i) => {
        const key = `w${i}`;
        const y0 = f.yAt(Math.max(s.from, s.to));
        const h = Math.max(1, f.yAt(Math.min(s.from, s.to)) - y0);
        const towardTop = s.type === "up" || (s.type === "total" && s.to >= 0);
        const label = format(s.to, "");
        const fits = s.type === "total" && textWidth(label) <= f.band - 4;
        return (
          <g
            key={i}
            className={dim(c, key)}
            onMouseMove={(e) =>
              c.show(e, {
                key,
                title: labels[i],
                rows:
                  s.type === "total"
                    ? [{ name: i === 0 ? "Départ" : "Total", value: format(s.to, unit), slot: 1 }]
                    : [
                        { name: s.type === "up" ? "Hausse" : "Baisse", value: signed(s.delta, unit), slot: slots[s.type] },
                        { name: "Cumul", value: format(s.to, unit), slot: 0 },
                      ],
              })
            }
            onMouseLeave={c.hide}
          >
            <rect x={f.xAt(i) - f.band / 2} y={f.pad.top} width={f.band} height={f.plotH} fill="transparent" />
            <path d={rectPath(f.xAt(i) - thick / 2, y0, thick, h, towardTop ? [4, 4, 0, 0] : [0, 0, 4, 4])} className={`chart-solid slot-${slots[s.type]}`} />
            {fits && (
              <text x={f.xAt(i)} y={towardTop ? y0 - 6 : y0 + h + 14} textAnchor="middle" className="chart-value">
                {label}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

/** Nuage de points (Libellé ; X ; Y) ou bulles (Libellé ; X ; Y ; Taille). L'unité s'applique à Y. */
function scatterPlot(c: Ctx, bubble: boolean) {
  const { width, height, series, unit } = c;
  const [sx, sy, ss] = series;
  const points = c.labels
    .map((label, i) => ({ label, i, x: sx.values[i], y: sy.values[i], s: bubble ? Math.max(0, ss.values[i] ?? 0) : 0 }))
    .filter((p): p is { label: string; i: number; x: number; y: number; s: number } => p.x !== null && p.y !== null);
  if (!points.length) return null;
  const xt = niceTicks(Math.min(...points.map((p) => p.x)), Math.max(...points.map((p) => p.x)));
  const yt = niceTicks(Math.min(...points.map((p) => p.y)), Math.max(...points.map((p) => p.y)));
  const tick = (t: number) => t.toLocaleString("fr-FR");
  const pad = { top: 26, right: 16, bottom: 42, left: Math.max(36, Math.max(...yt.map((t) => textWidth(tick(t)))) + 14) };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const sMax = Math.max(...points.map((p) => p.s)) || 1;
  const rMax = bubble ? Math.max(10, Math.min(30, plotH / 7)) : 5;
  const radius = (p: (typeof points)[number]) => (bubble ? Math.max(4, Math.sqrt(p.s / sMax) * rMax) : 5);
  // Marge intérieure pour que les bulles ne débordent pas du cadre.
  const inset = bubble ? rMax : 8;
  const xAt = (v: number) => pad.left + inset + ((v - xt[0]) / (xt[xt.length - 1] - xt[0])) * (plotW - 2 * inset);
  const yAt = (v: number) => pad.top + plotH - inset - ((v - yt[0]) / (yt[yt.length - 1] - yt[0])) * (plotH - 2 * inset);
  const every = Math.ceil((xt.length * 56) / plotW);

  // Libellés directs : tous jusqu'à 8 points, sinon seulement les extrêmes.
  let labelled = points;
  if (points.length > 8) {
    const pick = (cmp: (a: (typeof points)[number], b: (typeof points)[number]) => number) => [...points].sort(cmp)[0];
    labelled = [...new Set([pick((a, b) => b.y - a.y), pick((a, b) => a.y - b.y), pick((a, b) => b.x - a.x), pick((a, b) => a.x - b.x), ...(bubble ? [pick((a, b) => b.s - a.s)] : [])])];
  }
  const placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
  const tags = labelled.flatMap((p) => {
    const text = short(p.label, 20);
    const w = textWidth(text);
    const cx = xAt(p.x);
    const cy = yAt(p.y);
    const r = radius(p);
    const options = [
      { x: cx + r + 5, y: cy + 4, anchor: "start" as const, x0: cx + r + 5, x1: cx + r + 5 + w },
      { x: cx - r - 5, y: cy + 4, anchor: "end" as const, x0: cx - r - 5 - w, x1: cx - r - 5 },
      { x: cx, y: cy - r - 6, anchor: "middle" as const, x0: cx - w / 2, x1: cx + w / 2 },
    ];
    for (const o of options) {
      const box = { x0: o.x0, x1: o.x1, y0: o.y - 11, y1: o.y + 3 };
      const inside = box.x0 >= 0 && box.x1 <= width && box.y0 >= 0;
      const clear = placed.every((b) => box.x1 < b.x0 || box.x0 > b.x1 || box.y1 < b.y0 || box.y0 > b.y1);
      if (inside && clear) {
        placed.push(box);
        return [{ key: p.i, text, ...o }];
      }
    }
    return [];
  });

  const ordered = bubble ? [...points].sort((a, b) => b.s - a.s) : points;
  return (
    <svg width={width} height={height} role="img" aria-label={c.title}>
      {yt.map((t) => (
        <g key={`y${t}`}>
          <line x1={pad.left} x2={width - pad.right} y1={yAt(t)} y2={yAt(t)} className={t === 0 ? "chart-base" : "chart-grid"} />
          <text x={pad.left - 8} y={yAt(t) + 4} textAnchor="end" className="chart-axis">
            {tick(t)}
          </text>
        </g>
      ))}
      {xt.map((t, k) => (
        <g key={`x${t}`}>
          <line x1={xAt(t)} x2={xAt(t)} y1={pad.top} y2={pad.top + plotH} className={t === 0 ? "chart-base" : "chart-grid"} />
          {k % every ? null : (
            <text x={xAt(t)} y={pad.top + plotH + 16} textAnchor="middle" className="chart-axis">
              {tick(t)}
            </text>
          )}
        </g>
      ))}
      <text x={pad.left} y={12} className="chart-axis-title">
        {short(sy.name, 40)}
      </text>
      <text x={width - pad.right} y={height - 4} textAnchor="end" className="chart-axis-title">
        {short(sx.name, 40)}
      </text>
      {ordered.map((p) => {
        const key = `p${p.i}`;
        const r = radius(p);
        return (
          <g
            key={p.i}
            className={dim(c, key)}
            onMouseMove={(e) =>
              c.show(e, {
                key,
                title: p.label,
                rows: [
                  { name: sx.name, value: format(p.x, ""), slot: 0 },
                  { name: sy.name, value: format(p.y, unit), slot: 0 },
                  ...(bubble ? [{ name: ss.name, value: format(p.s, ""), slot: 0 }] : []),
                ],
              })
            }
            onMouseLeave={c.hide}
          >
            <circle cx={xAt(p.x)} cy={yAt(p.y)} r={r} className={`${bubble ? "chart-bubble" : "chart-dot"} slot-1`} />
            <circle cx={xAt(p.x)} cy={yAt(p.y)} r={Math.max(12, r + 4)} fill="transparent" />
          </g>
        );
      })}
      {tags.map((t) => (
        <text key={t.key} x={t.x} y={t.y} textAnchor={t.anchor} className="chart-label">
          {t.text}
        </text>
      ))}
    </svg>
  );
}

/** Radar : une ou plusieurs séries sur 3 à 10 critères, échelle commune partant du centre. */
function radarPlot(c: Ctx) {
  const { width, height, series, unit } = c;
  const labels = c.labels.slice(0, 10);
  const n = labels.length;
  const all = series.flatMap((s) => s.values.slice(0, n).filter((v): v is number => v !== null));
  const ticks = niceTicks(Math.min(0, ...all), Math.max(0, ...all), 4);
  const lo = ticks[0];
  const hi = ticks[ticks.length - 1];
  const R = Math.max(50, Math.min(height / 2 - 26, width / 2 - 96));
  const cx = width / 2;
  const cy = height / 2;
  const angle = (k: number) => -Math.PI / 2 + (k * 2 * Math.PI) / n;
  const at = (k: number, v: number) => {
    const rad = ((v - lo) / (hi - lo)) * R;
    return [cx + rad * Math.cos(angle(k)), cy + rad * Math.sin(angle(k))] as const;
  };
  const ring = (v: number) => labels.map((_, k) => at(k, v).join(" ")).join(" L ");
  const hover = c.hot?.startsWith("r") ? Number(c.hot.slice(1)) : -1;
  return (
    <svg
      width={width}
      height={height}
      role="img"
      aria-label={c.title}
      onMouseMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const a = Math.atan2(e.clientY - r.top - cy, e.clientX - r.left - cx) + Math.PI / 2;
        const k = ((Math.round((a / (2 * Math.PI)) * n) % n) + n) % n;
        c.show(e, {
          key: `r${k}`,
          title: labels[k],
          rows: series.map((s, j) => ({ name: s.name, value: s.values[k] === null ? "—" : format(s.values[k]!, unit), slot: j + 1 })),
        });
      }}
      onMouseLeave={c.hide}
    >
      {ticks.slice(1).map((t) => (
        <g key={t}>
          <path d={`M ${ring(t)} Z`} className="chart-grid chart-ring" />
          <text x={cx + 5} y={at(0, t)[1] + 12} className="chart-axis">
            {t.toLocaleString("fr-FR")}
          </text>
        </g>
      ))}
      {labels.map((label, k) => {
        const [x, y] = at(k, hi);
        const cos = Math.cos(angle(k));
        const sin = Math.sin(angle(k));
        return (
          <g key={k}>
            <line x1={cx} y1={cy} x2={x} y2={y} className={k === hover ? "chart-cross" : "chart-grid"} />
            <text
              x={cx + (R + 10) * cos}
              y={cy + (R + 10) * sin + (sin > 0.3 ? 10 : sin < -0.3 ? -2 : 4)}
              textAnchor={cos > 0.3 ? "start" : cos < -0.3 ? "end" : "middle"}
              className="chart-label"
            >
              {short(label, 18)}
            </text>
          </g>
        );
      })}
      {series.map((s, j) => {
        const d = `M ${labels.map((_, k) => at(k, s.values[k] ?? lo).join(" ")).join(" L ")} Z`;
        return (
          <g key={j}>
            <path d={d} className={`chart-area slot-${j + 1}`} />
            <path d={d} className={`chart-line slot-${j + 1}`} />
            {hover >= 0 && s.values[hover] !== null && <circle cx={at(hover, s.values[hover]!)[0]} cy={at(hover, s.values[hover]!)[1]} r={4.5} className={`chart-dot slot-${j + 1}`} />}
          </g>
        );
      })}
    </svg>
  );
}

/** Entonnoir : une série, barres centrées, part du premier étage à droite. */
function funnelPlot(c: Ctx) {
  const { width, labels, unit } = c;
  const values = labels.map((_, i) => Math.max(0, c.series[0].values[i] ?? 0));
  const first = values[0] || 1;
  const max = Math.max(...values) || 1;
  const row = 34;
  const thick = 24;
  const top = 6;
  const height = top + labels.length * row;
  const labelW = Math.min(150, width * 0.3, Math.max(...labels.map((l) => textWidth(short(l, 22)))) + 12);
  const valueW = Math.min(130, width * 0.28);
  const area = width - labelW - valueW - 16;
  const cx = labelW + 8 + area / 2;
  const w = (v: number) => Math.max(2, (v / max) * area);
  const y = (i: number) => top + i * row;
  return (
    <svg width={width} height={height} role="img" aria-label={c.title}>
      {values.slice(0, -1).map((v, i) => (
        <path
          key={`t${i}`}
          d={`M ${cx - w(v) / 2} ${y(i) + thick} L ${cx + w(v) / 2} ${y(i) + thick} L ${cx + w(values[i + 1]) / 2} ${y(i + 1)} L ${cx - w(values[i + 1]) / 2} ${y(i + 1)} Z`}
          className="chart-area slot-1"
        />
      ))}
      {labels.map((label, i) => {
        const key = `f${i}`;
        const v = values[i];
        return (
          <g
            key={i}
            className={dim(c, key)}
            onMouseMove={(e) =>
              c.show(e, {
                key,
                title: label,
                rows: [
                  { name: c.series[0].name, value: format(v, unit), slot: 1 },
                  { name: "Part du 1er étage", value: percent((v / first) * 100), slot: 0 },
                  ...(i > 0 ? [{ name: "Depuis l'étape précédente", value: values[i - 1] ? percent((v / values[i - 1]) * 100) : "—", slot: 0 }] : []),
                ],
              })
            }
            onMouseLeave={c.hide}
          >
            <rect x={0} y={y(i) - 4} width={width} height={row} fill="transparent" />
            <text x={labelW} y={y(i) + thick / 2 + 4} textAnchor="end" className="chart-label">
              {short(label, 22)}
            </text>
            <path d={rectPath(cx - w(v) / 2, y(i), w(v), thick, [4, 4, 4, 4])} className="chart-solid slot-1" />
            <text x={width - valueW} y={y(i) + thick / 2 + 4} className="chart-value">
              <tspan className="chart-value-strong">{format(v, "")}</tspan>
              <tspan dx={6}>{percent((v / first) * 100)}</tspan>
            </text>
          </g>
        );
      })}
    </svg>
  );
}

type Cell = { label: string; i: number; v: number; a: number; x: number; y: number; w: number; h: number };

/** Disposition « squarified » (Bruls et al.) : des rangées qui gardent les rectangles proches du carré. */
function squarify(items: { label: string; i: number; v: number }[], x: number, y: number, w: number, h: number): Cell[] {
  const total = items.reduce((s, it) => s + it.v, 0);
  let rest = items.map((it) => ({ ...it, a: (it.v / total) * w * h }));
  const cells: Cell[] = [];
  const worst = (row: { a: number }[], side: number) => {
    const s = row.reduce((t, r) => t + r.a, 0);
    const big = Math.max(...row.map((r) => r.a));
    const small = Math.min(...row.map((r) => r.a));
    return Math.max((side * side * big) / (s * s), (s * s) / (side * side * small));
  };
  while (rest.length) {
    const side = Math.min(w, h);
    let k = 1;
    while (k < rest.length && worst(rest.slice(0, k + 1), side) <= worst(rest.slice(0, k), side)) k++;
    const row = rest.slice(0, k);
    rest = rest.slice(k);
    const s = row.reduce((t, r) => t + r.a, 0);
    if (w >= h) {
      const cw = s / h;
      let cy = y;
      for (const r of row) {
        cells.push({ ...r, x, y: cy, w: cw, h: r.a / cw });
        cy += r.a / cw;
      }
      x += cw;
      w -= cw;
    } else {
      const ch = s / w;
      let cx = x;
      for (const r of row) {
        cells.push({ ...r, x: cx, y, w: r.a / ch, h: ch });
        cx += r.a / ch;
      }
      y += ch;
      h -= ch;
    }
  }
  return cells;
}

/** Treemap : une série de valeurs positives, aire proportionnelle. */
function treemapPlot(c: Ctx) {
  const { width, height, unit } = c;
  const items = c.labels
    .map((label, i) => ({ label, i, v: c.series[0].values[i] ?? 0 }))
    .filter((it) => it.v > 0)
    .sort((a, b) => b.v - a.v);
  if (!items.length) return null;
  const total = items.reduce((s, it) => s + it.v, 0);
  const cells = squarify(items, 0, 0, width, height);
  return (
    <svg width={width} height={height} role="img" aria-label={c.title}>
      {cells.map((cell) => {
        const key = `t${cell.i}`;
        // 1 px de chaque côté : 2 px de fond entre deux rectangles voisins.
        const w = cell.w - 2;
        const h = cell.h - 2;
        if (w <= 0 || h <= 0) return null;
        const value = `${format(cell.v, unit)} · ${percent((cell.v / total) * 100)}`;
        const fits = h >= 42 && w >= Math.max(textWidth(cell.label, 12.5), textWidth(value)) + 18;
        return (
          <g
            key={cell.i}
            className={dim(c, key)}
            onMouseMove={(e) => c.show(e, { key, title: cell.label, rows: [{ name: c.series[0].name, value, slot: 1 }] })}
            onMouseLeave={c.hide}
          >
            <rect x={cell.x + 1} y={cell.y + 1} width={w} height={h} rx={Math.min(4, w / 2, h / 2)} className="chart-tile slot-1" />
            {fits && (
              <>
                <text x={cell.x + 10} y={cell.y + 21} className="chart-tile-label">
                  {cell.label}
                </text>
                <text x={cell.x + 10} y={cell.y + 37} className="chart-tile-value">
                  {value}
                </text>
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export function ChartView({ kind, title, unit, data }: { kind: ChartKind; title: string; unit: string; data: ChartData }) {
  const [ref, width] = useWidth();
  const [tip, setTip] = useState<Tip | null>(null);
  const [table, setTable] = useState(false);
  const height = kind === "scatter" || kind === "bubble" || kind === "radar" || kind === "treemap" ? 300 : 260;
  const series = data.series.slice(0, 8);
  const empty = !data.labels.length || !series.length;

  useEffect(() => setTip(null), [kind, data]);

  // Types à une seule série (ou dont les colonnes sont des axes) : pas de légende.
  const single = kind === "scatter" || kind === "bubble" || kind === "funnel" || kind === "treemap";
  const legendItems =
    kind === "pie"
      ? data.labels.slice(0, 8).map((name, i) => ({ name, slot: i + 1 }))
      : kind === "waterfall"
        ? [{ name: "Hausse", slot: 3 }, { name: "Baisse", slot: 8 }, { name: "Total", slot: 1 }]
        : !single && series.length > 1
          ? series.map((s, i) => ({ name: s.name, slot: i + 1 }))
          : [];
  const legend = legendItems.length ? (
    <div className="chart-legend">
      {legendItems.map((s, i) => (
        <span key={i}>
          <i className={`chart-key slot-${s.slot}${kind === "line" || kind === "radar" ? " line" : ""}`} />
          {s.name}
        </span>
      ))}
    </div>
  ) : null;

  const problem = empty
    ? null
    : kind === "scatter" && series.length < 2
      ? "Le nuage de points attend trois colonnes : Libellé ; X ; Y."
      : kind === "bubble" && series.length < 3
        ? "Les bulles attendent quatre colonnes : Libellé ; X ; Y ; Taille."
        : kind === "radar" && data.labels.length < 3
          ? "Le radar attend au moins 3 critères (une ligne par critère)."
          : null;

  const ctx: Ctx = {
    width,
    height,
    title,
    unit,
    labels: data.labels,
    series,
    hot: tip?.key ?? null,
    show: (e, t) => {
      const box = (e.currentTarget as Element).closest("svg")?.getBoundingClientRect();
      setTip({ ...t, x: box ? e.clientX - box.left : e.nativeEvent.offsetX, y: box ? e.clientY - box.top : e.nativeEvent.offsetY });
    },
    hide: () => setTip(null),
  };

  let plot: React.ReactNode = null;
  if (empty || problem) {
    plot = null;
  } else if (kind === "stacked" || kind === "stacked100") {
    plot = stackedPlot(ctx, kind === "stacked100");
  } else if (kind === "waterfall") {
    plot = waterfallPlot(ctx);
  } else if (kind === "scatter" || kind === "bubble") {
    plot = scatterPlot(ctx, kind === "bubble");
  } else if (kind === "radar") {
    plot = radarPlot(ctx);
  } else if (kind === "funnel") {
    plot = funnelPlot(ctx);
  } else if (kind === "treemap") {
    plot = treemapPlot(ctx);
  } else if (kind === "pie") {
    const values = data.labels.map((_, i) => Math.max(0, series[0].values[i] ?? 0)).slice(0, 8);
    const total = values.reduce((a, b) => a + b, 0) || 1;
    const r = Math.min(110, height / 2 - 10);
    const cx = width / 2;
    const cy = height / 2;
    let angle = -Math.PI / 2;
    plot = (
      <svg width={width} height={height} role="img" aria-label={title}>
        {values.map((v, i) => {
          const sweep = (v / total) * Math.PI * 2;
          const a0 = angle;
          const a1 = angle + sweep;
          angle = a1;
          const large = sweep > Math.PI ? 1 : 0;
          const inner = r * 0.62;
          const p = (a: number, rad: number) => `${cx + rad * Math.cos(a)} ${cy + rad * Math.sin(a)}`;
          const d = `M ${p(a0, r)} A ${r} ${r} 0 ${large} 1 ${p(a1, r)} L ${p(a1, inner)} A ${inner} ${inner} 0 ${large} 0 ${p(a0, inner)} Z`;
          return (
            <path
              key={i}
              d={d}
              className={`chart-fill slot-${i + 1}`}
              onMouseMove={(e) =>
                setTip({ x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY, title: data.labels[i], rows: [{ name: series[0].name, value: `${format(v, unit)} · ${Math.round((v / total) * 100)} %`, slot: i + 1 }] })
              }
              onMouseLeave={() => setTip(null)}
            />
          );
        })}
        <text x={cx} y={cy - 2} textAnchor="middle" className="chart-total">
          {format(total, unit)}
        </text>
        <text x={cx} y={cy + 16} textAnchor="middle" className="chart-axis">
          total
        </text>
      </svg>
    );
  } else if (!empty) {
    const horizontal = kind === "hbar";
    const all = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
    const ticks = niceTicks(Math.min(0, ...all), Math.max(0, ...all));
    const lo = ticks[0];
    const hi = ticks[ticks.length - 1];
    const labelWidth = horizontal ? Math.min(160, Math.max(...data.labels.map((l) => l.length)) * 7 + 12) : 0;
    const pad = { top: 12, right: 16, bottom: horizontal ? 24 : 34, left: horizontal ? labelWidth : 44 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;
    const n = data.labels.length;
    const scale = (v: number) => (v - lo) / (hi - lo);

    if (horizontal) {
      const band = plotH / n;
      const thick = Math.min(24, (band * 0.7) / series.length);
      plot = (
        <svg width={width} height={height} role="img" aria-label={title}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.left + scale(t) * plotW} x2={pad.left + scale(t) * plotW} y1={pad.top} y2={pad.top + plotH} className="chart-grid" />
              <text x={pad.left + scale(t) * plotW} y={height - 6} textAnchor="middle" className="chart-axis">
                {t.toLocaleString("fr-FR")}
              </text>
            </g>
          ))}
          {data.labels.map((label, i) => (
            <g key={i}>
              <text x={pad.left - 8} y={pad.top + band * (i + 0.5) + 4} textAnchor="end" className="chart-axis">
                {label.length > 22 ? `${label.slice(0, 21)}…` : label}
              </text>
              {series.map((s, j) => {
                const v = s.values[i];
                if (v === null) return null;
                const x0 = pad.left + scale(Math.max(0, lo)) * plotW;
                const x1 = pad.left + scale(v) * plotW;
                const y = pad.top + band * i + (band - thick * series.length - 2 * (series.length - 1)) / 2 + j * (thick + 2);
                const w = Math.abs(x1 - x0);
                const left = Math.min(x0, x1);
                const r = Math.min(4, w / 2, thick / 2);
                const d = v >= 0
                  ? `M ${left} ${y} H ${left + w - r} Q ${left + w} ${y} ${left + w} ${y + r} V ${y + thick - r} Q ${left + w} ${y + thick} ${left + w - r} ${y + thick} H ${left} Z`
                  : `M ${left + w} ${y} H ${left + r} Q ${left} ${y} ${left} ${y + r} V ${y + thick - r} Q ${left} ${y + thick} ${left + r} ${y + thick} H ${left + w} Z`;
                return (
                  <g key={j} onMouseMove={(e) => setTip({ x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY, title: label, rows: series.map((s2, k) => ({ name: s2.name, value: s2.values[i] === null ? "—" : format(s2.values[i]!, unit), slot: k + 1 })) })} onMouseLeave={() => setTip(null)}>
                    <rect x={pad.left} y={y - 1} width={plotW} height={thick + 2} fill="transparent" />
                    <path d={d} className={`chart-fill slot-${j + 1}`} />
                  </g>
                );
              })}
            </g>
          ))}
        </svg>
      );
    } else {
      const band = plotW / n;
      const xAt = (i: number) => pad.left + band * (i + 0.5);
      const yAt = (v: number) => pad.top + (1 - scale(v)) * plotH;
      const baseline = yAt(Math.max(0, lo));
      const every = Math.ceil((n * 64) / plotW);
      const axis = (
        <>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.left} x2={width - pad.right} y1={yAt(t)} y2={yAt(t)} className={t === 0 ? "chart-base" : "chart-grid"} />
              <text x={pad.left - 8} y={yAt(t) + 4} textAnchor="end" className="chart-axis">
                {t.toLocaleString("fr-FR")}
              </text>
            </g>
          ))}
          {data.labels.map((label, i) =>
            i % every ? null : (
              <text key={i} x={xAt(i)} y={height - 12} textAnchor="middle" className="chart-axis">
                {label.length > 14 ? `${label.slice(0, 13)}…` : label}
              </text>
            ),
          )}
        </>
      );
      const tipAt = (i: number, e: React.MouseEvent) =>
        setTip({
          x: e.nativeEvent.offsetX,
          y: e.nativeEvent.offsetY,
          title: data.labels[i],
          rows: series.map((s, k) => ({ name: s.name, value: s.values[i] === null ? "—" : format(s.values[i]!, unit), slot: k + 1 })),
        });

      if (kind === "bar") {
        const thick = Math.min(24, (band * 0.7 - 2 * (series.length - 1)) / series.length);
        plot = (
          <svg width={width} height={height} role="img" aria-label={title}>
            {axis}
            {data.labels.map((_, i) => (
              <g key={i} onMouseMove={(e) => tipAt(i, e)} onMouseLeave={() => setTip(null)}>
                <rect x={pad.left + band * i} y={pad.top} width={band} height={plotH} fill="transparent" />
                {series.map((s, j) => {
                  const v = s.values[i];
                  if (v === null) return null;
                  const x = xAt(i) - (thick * series.length + 2 * (series.length - 1)) / 2 + j * (thick + 2);
                  const top = Math.min(yAt(v), baseline);
                  const h = Math.abs(yAt(v) - baseline);
                  const r = Math.min(4, h, thick / 2);
                  const d = v >= 0
                    ? `M ${x} ${baseline} V ${top + r} Q ${x} ${top} ${x + r} ${top} H ${x + thick - r} Q ${x + thick} ${top} ${x + thick} ${top + r} V ${baseline} Z`
                    : `M ${x} ${baseline} V ${baseline + h - r} Q ${x} ${baseline + h} ${x + r} ${baseline + h} H ${x + thick - r} Q ${x + thick} ${baseline + h} ${x + thick} ${baseline + h - r} V ${baseline} Z`;
                  return <path key={j} d={d} className={`chart-fill slot-${j + 1}`} />;
                })}
              </g>
            ))}
          </svg>
        );
      } else {
        const hover = tip ? data.labels.indexOf(tip.title) : -1;
        plot = (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={title}
            onMouseMove={(e) => {
              const i = Math.max(0, Math.min(n - 1, Math.floor((e.nativeEvent.offsetX - pad.left) / band)));
              tipAt(i, e);
            }}
            onMouseLeave={() => setTip(null)}
          >
            {axis}
            {hover >= 0 && <line x1={xAt(hover)} x2={xAt(hover)} y1={pad.top} y2={pad.top + plotH} className="chart-cross" />}
            {series.map((s, j) => {
              const points = s.values.map((v, i) => (v === null ? null : [xAt(i), yAt(v)] as const)).filter(Boolean) as (readonly [number, number])[];
              const path = points.map(([x, y], i) => `${i ? "L" : "M"} ${x} ${y}`).join(" ");
              return (
                <g key={j}>
                  {kind === "area" && points.length > 1 && (
                    <path d={`${path} L ${points[points.length - 1][0]} ${baseline} L ${points[0][0]} ${baseline} Z`} className={`chart-area slot-${j + 1}`} />
                  )}
                  <path d={path} className={`chart-line slot-${j + 1}`} />
                  {points.length > 0 && (
                    <circle cx={points[points.length - 1][0]} cy={points[points.length - 1][1]} r={4} className={`chart-dot slot-${j + 1}`} />
                  )}
                  {hover >= 0 && s.values[hover] !== null && <circle cx={xAt(hover)} cy={yAt(s.values[hover]!)} r={4.5} className={`chart-dot slot-${j + 1}`} />}
                </g>
              );
            })}
          </svg>
        );
      }
    }
  }

  return (
    <div className="chart" ref={ref}>
      <div className="chart-head">
        <span className="chart-title">{title || "Graphique"}</span>
        {!empty && (
          <button className="chart-table-toggle" onClick={() => setTable((t) => !t)} contentEditable={false}>
            {table ? "Graphique" : "Données"}
          </button>
        )}
      </div>
      {legend}
      {empty ? (
        <div className="chart-empty">Ajoute des données avec « Modifier ».</div>
      ) : problem && !table ? (
        <div className="chart-empty">{problem}</div>
      ) : table ? (
        <table className="chart-table">
          <thead>
            <tr>
              <th />
              {series.map((s, i) => (
                <th key={i}>{s.name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.labels.map((label, i) => (
              <tr key={i}>
                <th>{label}</th>
                {series.map((s, j) => (
                  <td key={j}>{s.values[i] === null ? "—" : format(s.values[i]!, unit)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="chart-plot">
          {plot}
          {tip && (
            <div className="chart-tip" style={{ left: Math.min(tip.x + 14, width - 190), top: Math.max(0, tip.y - 10) }}>
              <div className="chart-tip-title">{tip.title}</div>
              {tip.rows.map((row, i) => (
                <div key={i} className="chart-tip-row">
                  <i className={`chart-key slot-${row.slot}`} />
                  <span>{row.name}</span>
                  <b>{row.value}</b>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
