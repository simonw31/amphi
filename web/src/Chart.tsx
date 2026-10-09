import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

export type ChartKind = "bar" | "hbar" | "line" | "area" | "pie";

export type ChartData = { labels: string[]; series: { name: string; values: (number | null)[] }[] };

export const CHART_KINDS: { id: ChartKind; label: string }[] = [
  { id: "bar", label: "Colonnes" },
  { id: "hbar", label: "Barres" },
  { id: "line", label: "Courbes" },
  { id: "area", label: "Aires" },
  { id: "pie", label: "Anneau" },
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

type Tip = { x: number; y: number; title: string; rows: { name: string; value: string; slot: number }[] };

export function ChartView({ kind, title, unit, data }: { kind: ChartKind; title: string; unit: string; data: ChartData }) {
  const [ref, width] = useWidth();
  const [tip, setTip] = useState<Tip | null>(null);
  const [table, setTable] = useState(false);
  const height = 260;
  const series = data.series.slice(0, 8);
  const empty = !data.labels.length || !series.length;

  useEffect(() => setTip(null), [kind, data]);

  const legend =
    series.length > 1 || kind === "pie" ? (
      <div className="chart-legend">
        {(kind === "pie" ? data.labels.slice(0, 8).map((name) => ({ name })) : series).map((s, i) => (
          <span key={i}>
            <i className={`chart-key slot-${i + 1}${kind === "line" ? " line" : ""}`} />
            {s.name}
          </span>
        ))}
      </div>
    ) : null;

  let plot: React.ReactNode = null;
  if (!empty && kind === "pie") {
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
