// What the editor does to one piece. Each function changes the piece in place; the canvas then saves it.
import { markHand } from "../engine/merge";
import { newId } from "../engine/freeze";
import { H, W } from "../engine/slide";
import type { Asset } from "../../../shared/types";
import type { Embed } from "../engine/embeds";

export type Piece = HTMLElement;
export const kindOf = (el: Element | null | undefined) => el?.getAttribute("data-piece") ?? "";
const esc = (s: string) => s.replace(/[&<>"]/gu, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);

/** Sets a style for the whole piece. Parts inside that set their own are brought along. */
export function setStyle(piece: Piece, prop: string, value: string): void {
  const inside = [...piece.querySelectorAll<HTMLElement>("*")].filter((el) => !el.closest("svg"));
  if (prop === "font-size") {
    const k = parseFloat(value) / (fontSize(piece) || 1);
    const sizes = inside.map((el) => parseFloat(el.style.fontSize) || 0);
    piece.style.fontSize = `${(parseFloat(getComputedStyle(piece).fontSize) || 24) * k}px`;
    inside.forEach((el, i) => sizes[i] && (el.style.fontSize = `${Math.round((sizes[i] as number) * k * 10) / 10}px`));
  } else {
    piece.style.setProperty(prop, value);
    if (!/^(opacity|background|border|object-fit|rotate|z-index)/u.test(prop)) inside.forEach((el) => el.style.getPropertyValue(prop) && el.style.removeProperty(prop));
  }
  // Heights follow the words, so nothing is cut off.
  if (kindOf(piece) === "text" && !piece.style.display.includes("flex") && prop.startsWith("font")) piece.style.height = "auto";
  markHand(piece, prop === "rotate" ? "pos" : "style");
}
/** The size most of a piece's words have. */
export function fontSize(piece: Piece): number {
  const counts = new Map<number, number>();
  const walk = document.createTreeWalker(piece, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const n = walk.currentNode as Text;
    const size = Math.round(parseFloat(getComputedStyle(n.parentElement as Element).fontSize) * 10) / 10;
    counts.set(size, (counts.get(size) ?? 0) + n.data.trim().length);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? (parseFloat(getComputedStyle(piece).fontSize) || 24);
}
/** The element whose style speaks for the piece: where most words are. */
export const voice = (piece: Piece): Element => {
  const walk = document.createTreeWalker(piece, NodeFilter.SHOW_TEXT);
  let best: [number, Element] = [0, piece];
  while (walk.nextNode()) {
    const n = walk.currentNode as Text;
    if (n.data.trim().length > best[0]) best = [n.data.trim().length, n.parentElement as Element];
  }
  return best[1];
};
export function place(piece: Piece, box: Partial<Record<"left" | "top" | "width" | "height", number>>): void {
  for (const [k, v] of Object.entries(box)) piece.style.setProperty(k, `${Math.round(v * 10) / 10}px`);
  markHand(piece, "pos");
}

const at = (left: number, top: number, width: number, height: number | "auto", more = "") => `position:absolute;left:${Math.round(left)}px;top:${Math.round(top)}px;width:${Math.round(width)}px;height:${height === "auto" ? height : `${Math.round(height)}px`};margin:0;${more}`;
export const newText = () => `<div data-piece="text" data-id="${newId()}" data-hand="text pos style" style="${at(340, 300, 600, "auto", "font-size:32px;line-height:1.35")}">Write here</div>`;
export const newShape = (round: boolean) => `<div data-piece="shape" data-id="${newId()}" data-hand="pos style" style="${at(440, 210, 400, round ? 400 : 260, `background-color:var(--accent);${round ? "border-radius:50%;" : ""}`)}"></div>`;
export const newLine = () => `<div data-piece="shape" data-id="${newId()}" data-hand="pos style" style="${at(340, 358, 600, 4, "background-color:var(--ink);")}"></div>`;
export const newChart = () => `<div data-piece="chart" data-id="${newId()}" data-hand="text pos" data-chart='{"type":"bar","labels":["First","Second","Third"],"series":[{"name":"","values":[3,5,4]}]}' style="${at(290, 160, 700, 400)}"></div>`;
export const newTable = () => `<div data-piece="text" data-id="${newId()}" data-hand="text pos style" style="${at(240, 200, 800, "auto", "font-size:24px")}"><table style="width:100%"><tbody><tr><th>Heading</th><th>Heading</th><th>Heading</th></tr>${"<tr><td>Text</td><td>Text</td><td>Text</td></tr>".repeat(3)}</tbody></table></div>`;
export const newEmbed = (e: Embed) => `<div data-piece="embed" data-id="${newId()}" data-hand="text pos" data-embed="${esc(JSON.stringify(e))}" style="${e.kind === "video" ? at(240, 135, 800, 450) : at(140, 90, 1000, 540)}"></div>`;
export function newImage(a: Asset): string {
  const k = Math.min(1, 800 / (a.width || 800), 480 / (a.height || 480));
  const [w, h] = [(a.width || 800) * k, (a.height || 480) * k];
  return `<img data-piece="image" data-id="${newId()}" data-hand="text pos style" data-asset="${a.id}" alt="${esc(a.alt)}" style="${at((W - w) / 2, (H - h) / 2, w, h, "object-fit:contain;")}">`;
}
/** Puts an image where a placeholder (or another image) was, in the same box. */
export function replaceImage(piece: Piece, a: Asset): string {
  const style = piece.getAttribute("style") ?? "";
  return `<img data-piece="image" data-id="${piece.dataset.id}" data-hand="text pos style" data-asset="${a.id}" alt="${esc(a.alt)}" style="${esc(style)}${/object-fit/u.test(style) ? "" : ";object-fit:cover"}">`;
}
