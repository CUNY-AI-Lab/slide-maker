// Faults a program can measure on a frozen slide. Each comes back in words that name the piece, so
// the model can fix it and a person can read it.
import { boxOf } from "./freeze";
import { H, W } from "./slide";

interface Ink { owner: string; what: string; l: number; t: number; r: number; b: number; piece: Element; order: number }
export const MIN_TEXT = 15;

const short = (s: string) => {
  const t = s.replace(/\s+/gu, " ").trim();
  return `"${t.length > 40 ? `${t.slice(0, 38)}…` : t}"`;
};
export function parseColor(value: string): [number, number, number, number] | null {
  const srgb = /^color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)(?: \/ ([\d.]+))?\)/u.exec(value);
  if (srgb) return [Number(srgb[1]) * 255, Number(srgb[2]) * 255, Number(srgb[3]) * 255, srgb[4] === undefined ? 1 : Number(srgb[4])];
  const m = /^rgba?\(([^)]+)\)/u.exec(value);
  if (!m) return null;
  const n = (m[1] as string).split(/[\s,/]+/u).filter(Boolean).map(Number);
  return [n[0] ?? 0, n[1] ?? 0, n[2] ?? 0, n[3] ?? 1];
}
export function contrast(a: number[], b: number[]): number {
  const lum = (c: number[]) => {
    const [r = 0, g = 0, bl = 0] = c.slice(0, 3).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** The solid color behind a point, from the pieces drawn before `piece`; null when it is a picture or gradient. */
function backdrop(section: HTMLElement, pieces: Element[], piece: Element, x: number, y: number): number[] | null {
  for (let i = pieces.indexOf(piece); i >= 0; i--) {
    const el = pieces[i] as Element;
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
    if (s.backgroundImage !== "none" || (el !== piece && /^(image|diagram|chart)$/u.test(el.getAttribute("data-piece") ?? ""))) return null;
    const c = parseColor(s.backgroundColor);
    if (c && c[3] > 0.95) return c;
    if (c && c[3] > 0.05) return null;
  }
  const s = getComputedStyle(section);
  return s.backgroundImage !== "none" ? null : parseColor(s.backgroundColor);
}

export function checkSlide(section: HTMLElement): string[] {
  const faults: string[] = [];
  const base = section.getBoundingClientRect();
  const k = base.width / W || 1;
  const pieces = [...section.querySelectorAll(":scope > [data-piece]")];
  const inks: Ink[] = [];
  const faint = new Set<string>();
  pieces.forEach((piece, order) => {
    const kind = piece.getAttribute("data-piece") as string;
    const id = piece.getAttribute("data-id") ?? "";
    if (kind !== "shape") {
      const b = boxOf(piece, section);
      if (b.left < -2 || b.top < -2 || b.left + b.width > W + 3 || b.top + b.height > H + 3) faults.push(`The ${kind} "${id}" runs off the slide.`);
    }
    const walker = document.createTreeWalker(piece, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      const parent = node.parentElement as Element;
      if (!node.data.trim() || parent.closest(".slot, title, desc")) continue;
      const s = getComputedStyle(parent);
      const label = parent.closest("text");
      const range = document.createRange();
      range.selectNodeContents(node);
      const scale = label instanceof SVGGraphicsElement ? Math.abs(label.getScreenCTM()?.a ?? 1) / k : 1;
      const size = parseFloat(s.fontSize) * scale;
      if (size < MIN_TEXT - 0.5) faults.push(`${short(node.data)} is ${Math.round(size)}px, too small to read (at least ${MIN_TEXT}px).`);
      const rects = label ? [label.getBoundingClientRect()] : [...range.getClientRects()];
      for (const r of rects) {
        if (r.width < 2) continue;
        // Line boxes include empty space above and below the letters.
        const trim = r.height * 0.18;
        inks.push({ owner: label ? `${id}/${label.getAttribute("data-tid") ?? label.textContent}` : id, what: short(label?.textContent ?? node.data), l: (r.left - base.left) / k, r: (r.right - base.left) / k, t: (r.top + trim - base.top) / k, b: (r.bottom - trim - base.top) / k, piece, order });
      }
      const first = rects[0];
      const fg = parseColor(label ? s.fill : s.color);
      if (first && fg && !faint.has(id) && kind !== "chart" && !(label && piece.querySelector("rect, circle, path, polygon, ellipse"))) {
        const bg = backdrop(section, pieces, piece, first.left + first.width / 2, first.top + first.height / 2);
        const big = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700);
        const ratio = bg ? contrast(fg, bg) : 21;
        if (ratio < (big ? 3 : 4.5)) {
          faint.add(id);
          faults.push(`${short(node.data)} is too faint against its background (contrast ${ratio.toFixed(1)}, needs ${big ? 3 : 4.5}).`);
        }
      }
    }
  });
  const said = new Set<string>();
  const say = (key: string, text: string) => {
    if (!said.has(key)) faults.push(text);
    said.add(key);
  };
  for (let i = 0; i < inks.length; i++) {
    const a = inks[i] as Ink;
    if (a.piece.getAttribute("data-piece") !== "text" && (a.l < -2 || a.r > W + 2 || a.t < -2 || a.b > H + 2)) say(`off${a.owner}`, `The label ${a.what} runs off the slide.`);
    for (let j = i + 1; j < inks.length; j++) {
      const b = inks[j] as Ink;
      if (a.owner === b.owner) continue;
      if (Math.min(a.r, b.r) - Math.max(a.l, b.l) > 4 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 3) say([a.owner, b.owner].sort().join("|"), `${a.what} overlaps ${b.what}.`);
    }
    for (const [order, other] of pieces.entries()) {
      // Text may sit on a photo or panel drawn before it. Anything drawn over text hides it.
      const kind = other.getAttribute("data-piece");
      if (other === a.piece || kind === "text" || (order < a.order && (kind === "shape" || kind === "image"))) continue;
      if (kind === "shape" && !/rgb/u.test(getComputedStyle(other).backgroundColor.replace(/rgba\([^)]*, 0\)/u, ""))) continue;
      const box = boxOf(other, section);
      if (Math.min(a.r, box.left + box.width) - Math.max(a.l, box.left) > 6 && Math.min(a.b, box.top + box.height) - Math.max(a.t, box.top) > 5) say(`${a.owner}|${other.getAttribute("data-id")}`, `${a.what} overlaps the ${kind} "${other.getAttribute("data-id")}".`);
    }
  }
  return faults.slice(0, 20);
}
