// Charts hold their numbers and are drawn here, in the deck's own colors and fonts.
export const CHART_TYPES = ["bar", "hbar", "line", "area", "pie", "donut"] as const;
export type ChartType = (typeof CHART_TYPES)[number];
export interface ChartData { type: ChartType; labels: string[]; series: Array<{ name: string; values: number[] }>; unit?: string; highlight?: number }

export function parseChart(text: string | null): ChartData | null {
  try {
    const raw = JSON.parse(text ?? "") as Record<string, unknown>;
    const type = CHART_TYPES.find((t) => t === raw.type) ?? "bar";
    const labels = (raw.labels as unknown[]).slice(0, 60).map((l) => String(l ?? ""));
    const series = (raw.series as Array<{ name?: unknown; values?: unknown[] }>).slice(0, 8).map((s) => ({ name: String(s.name ?? ""), values: labels.map((_, i) => (Number.isFinite(Number(s.values?.[i])) && s.values?.[i] !== null ? Number(s.values?.[i]) : 0)) }));
    if (!labels.length || !series.length) return null;
    return { type, labels, series, ...(typeof raw.unit === "string" ? { unit: raw.unit.slice(0, 12) } : {}), ...(Number.isInteger(raw.highlight) ? { highlight: raw.highlight as number } : {}) };
  } catch {
    return null;
  }
}

const esc = (s: string) => s.replace(/[&<>"]/gu, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);
const COLORS = ["var(--accent)", "var(--accent-2)", "var(--muted)", "color-mix(in srgb, var(--accent) 55%, var(--bg))", "color-mix(in srgb, var(--accent-2) 55%, var(--bg))", "color-mix(in srgb, var(--ink) 70%, var(--bg))", "color-mix(in srgb, var(--muted) 55%, var(--bg))", "var(--ink)"];
const color = (i: number) => COLORS[i % COLORS.length] as string;
const FAINT = "color-mix(in srgb, var(--ink) 20%, var(--bg))";

export function formatValue(v: number, unit = ""): string {
  const n = Math.abs(v) >= 10_000 ? v.toLocaleString("en-US", { maximumFractionDigits: 0 }) : v.toLocaleString("en-US", { maximumFractionDigits: 2 });
  return /^[$€£]/u.test(unit) ? `${unit}${n}` : unit === "%" ? `${n}%` : unit ? `${n} ${unit}` : n;
}
function ticks(min: number, max: number): number[] {
  const span = max - min || 1;
  const raw = span / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * mag >= raw) ?? 10) * mag;
  const out: number[] = [];
  for (let v = Math.floor(min / step) * step; v <= max + step * 0.999 && out.length < 12; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}
/** Breaks a label into at most two lines that fit the width; the full label stays in the title. */
function wrap(text: string, width: number, size: number): string[] {
  const max = Math.max(3, Math.floor(width / (size * 0.52)));
  if (text.length <= max) return [text];
  const lines: string[] = [""];
  for (const word of text.split(/\s+/u)) {
    const last = lines.at(-1) as string;
    if (!last || last.length + word.length + 1 <= max) lines[lines.length - 1] = last ? `${last} ${word}` : word;
    else lines.push(word);
  }
  const kept = lines.slice(0, 2);
  return kept.map((l, i) => (l.length > max || (i === 1 && lines.length > 2) ? `${l.slice(0, Math.max(1, max - 1))}…` : l));
}

export function chartSvg(data: ChartData, w: number, h: number): string {
  const size = Math.max(16, Math.min(22, Math.round(w / 42)));
  const text = (x: number, y: number, lines: string[], anchor = "middle", extra = "") =>
    `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anchor}" font-size="${size}" ${extra || 'fill="var(--ink)"'}>${lines.map((l, i) => `<tspan x="${x.toFixed(1)}" dy="${i ? size * 1.15 : 0}">${esc(l)}</tspan>`).join("")}</text>`;
  const out: string[] = [];
  const { labels, series, unit = "", type } = data;
  const many = series.length > 1;
  let top = size * 0.8;
  const legend = type === "pie" || type === "donut" ? [] : many ? series.map((s) => s.name) : [];
  if (legend.length) {
    let x = 0;
    legend.forEach((name, i) => {
      const width = name.length * size * 0.56 + size * 2.4;
      if (x + width > w && x > 0) { x = 0; top += size * 1.6; }
      out.push(`<rect x="${x}" y="${top - size * 0.75}" width="${size * 0.8}" height="${size * 0.8}" fill="${color(i)}"/>`, text(x + size * 1.2, top, [name], "start"));
      x += width;
    });
    top += size * 1.5;
  }
  const all = series.flatMap((s) => s.values);
  const fillOf = (s: number, i: number) => (many ? color(s) : data.highlight !== undefined ? (i === data.highlight ? color(0) : FAINT.replace("20%", "35%")) : color(0));

  if (type === "pie" || type === "donut") {
    const values = (series[0]?.values ?? []).map((v) => Math.max(0, v));
    const total = values.reduce((a, b) => a + b, 0) || 1;
    const r = Math.min(h / 2 - 4, w * 0.27);
    const cx = r + 4;
    const cy = h / 2;
    let a = -Math.PI / 2;
    values.forEach((v, i) => {
      const b = a + (v / total) * Math.PI * 2 * 0.99999;
      const p = (t: number, rad: number) => `${(cx + Math.cos(t) * rad).toFixed(1)} ${(cy + Math.sin(t) * rad).toFixed(1)}`;
      const inner = type === "donut" ? r * 0.58 : 0;
      const big = b - a > Math.PI ? 1 : 0;
      out.push(`<path d="M${p(a, r)}A${r} ${r} 0 ${big} 1 ${p(b, r)}L${p(b, inner)}${inner ? `A${inner} ${inner} 0 ${big} 0 ${p(a, inner)}` : ""}Z" fill="${color(i)}" stroke="var(--bg)" stroke-width="2"/>`);
      a = b;
    });
    const line = Math.min(size * 2, h / Math.max(1, labels.length));
    const x = cx + r + size * 1.6;
    labels.forEach((label, i) => {
      const y = cy - (labels.length * line) / 2 + line * (i + 0.65);
      out.push(`<rect x="${x}" y="${y - size * 0.75}" width="${size * 0.8}" height="${size * 0.8}" fill="${color(i)}"/>`, text(x + size * 1.3, y, [`${wrap(label, w - x - size * 6, size)[0]}  ${formatValue(series[0]?.values[i] ?? 0, unit)}`], "start"));
    });
  } else if (type === "hbar") {
    const min = Math.min(0, ...all);
    const max = Math.max(0, ...all) || 1;
    const left = Math.min(w * 0.38, Math.max(...labels.map((l) => l.length)) * size * 0.54 + size);
    const right = Math.max(...all.map((v) => formatValue(v, unit).length)) * size * 0.6 + size * 0.6;
    const scale = (v: number) => left + ((v - min) / (max - min)) * (w - left - right);
    const band = (h - top) / labels.length;
    const bar = Math.min(48, (band * 0.72) / series.length);
    labels.forEach((label, i) => {
      const mid = top + band * (i + 0.5);
      const lines = wrap(label, left - size * 0.6, size);
      out.push(text(left - size * 0.6, mid + size * 0.35 - (lines.length - 1) * size * 0.57, lines, "end"));
      series.forEach((s, k) => {
        const v = s.values[i] ?? 0;
        const y = mid - (bar * series.length) / 2 + bar * k;
        out.push(`<rect x="${Math.min(scale(0), scale(v)).toFixed(1)}" y="${(y + 1).toFixed(1)}" width="${Math.max(1, Math.abs(scale(v) - scale(0))).toFixed(1)}" height="${(bar - 2).toFixed(1)}" fill="${fillOf(k, i)}"/>`);
        if (bar >= size * 0.9) out.push(text(Math.max(scale(v), scale(0)) + size * 0.4, y + bar / 2 + size * 0.35, [formatValue(v, unit)], "start"));
      });
    });
  } else {
    const t = ticks(Math.min(0, ...all), Math.max(0, ...all) || 1);
    const lo = t[0] as number;
    const hi = t.at(-1) as number;
    const direct = !many && labels.length <= 12 && type === "bar";
    const left = direct ? 0 : Math.max(...t.map((v) => formatValue(v, unit).length)) * size * 0.58 + size * 0.6;
    const bottom = h - size * 2.7;
    const peak = top + (direct ? size * 1.1 : 0);
    const y = (v: number) => bottom - ((v - lo) / (hi - lo || 1)) * (bottom - peak);
    const band = (w - left) / labels.length;
    if (!direct) for (const v of t) out.push(`<line x1="${left}" x2="${w}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="${FAINT}" stroke-width="1"/>`, text(left - size * 0.5, y(v) + size * 0.35, [formatValue(v, unit)], "end", 'fill="var(--ink)"'));
    out.push(`<line x1="${left}" x2="${w}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}" stroke="var(--ink)" stroke-width="1.5"/>`);
    const every = Math.max(1, Math.ceil((Math.min(12, Math.max(...labels.map((l) => l.length))) * size * 0.55) / band));
    labels.forEach((label, i) => {
      if (i % every === 0) out.push(text(left + band * (i + 0.5), bottom + size * 1.25, wrap(label, band * every - 6, size)));
    });
    if (type === "bar") {
      const bar = Math.min(110, (band * 0.7) / series.length);
      series.forEach((s, k) =>
        s.values.forEach((v, i) => {
          const x = left + band * (i + 0.5) - (bar * series.length) / 2 + bar * k;
          out.push(`<rect x="${(x + 1).toFixed(1)}" y="${Math.min(y(v), y(0)).toFixed(1)}" width="${(bar - 2).toFixed(1)}" height="${Math.max(1, Math.abs(y(v) - y(0))).toFixed(1)}" fill="${fillOf(k, i)}"/>`);
          if (direct) out.push(text(x + bar / 2, Math.min(y(v), y(0)) - size * 0.4, [formatValue(v, unit)]));
        }),
      );
    } else {
      series.forEach((s, k) => {
        const pts = s.values.map((v, i) => `${(left + band * (i + 0.5)).toFixed(1)} ${y(v).toFixed(1)}`);
        if (type === "area") out.push(`<path d="M${(left + band * 0.5).toFixed(1)} ${y(0).toFixed(1)}L${pts.join("L")}L${(left + band * (labels.length - 0.5)).toFixed(1)} ${y(0).toFixed(1)}Z" fill="${color(k)}" fill-opacity=".25"/>`);
        out.push(`<path d="M${pts.join("L")}" fill="none" stroke="${color(k)}" stroke-width="4" stroke-linejoin="round" stroke-linecap="round"/>`);
        if (labels.length <= 16) pts.forEach((p) => out.push(`<circle cx="${p.split(" ")[0]}" cy="${p.split(" ")[1]}" r="5" fill="${color(k)}"/>`));
      });
    }
  }
  const label = `${type === "hbar" ? "bar" : type} chart: ${series.map((s) => `${s.name ? `${s.name}: ` : ""}${labels.map((l, i) => `${l} ${formatValue(s.values[i] ?? 0, unit)}`).join(", ")}`).join("; ")}`;
  return `<svg viewBox="0 0 ${Math.round(w)} ${Math.round(h)}" width="100%" height="100%" role="img" aria-label="${esc(label)}" font-family="var(--font-body)" style="display:block;overflow:visible">${out.join("")}</svg>`;
}
