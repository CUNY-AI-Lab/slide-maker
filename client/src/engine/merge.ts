// Hand edits are protected here, in code. Whatever the model sends back, the pieces a person changed
// keep what the person changed, unless the request was about that very piece.
export type Hand = "text" | "pos" | "style";
const POS = ["left", "top", "width", "height", "rotate"];
const STYLE = ["font-size", "color", "font-weight", "font-style", "text-align", "font-family", "background-color", "line-height", "opacity", "border-radius", "object-fit"];

const esc = (id: string) => id.replace(/["\\]/gu, "\\$&");
export const findPiece = (root: ParentNode, id: string) => root.querySelector<HTMLElement>(`:scope > [data-id="${esc(id)}"]`);
export const hands = (el: Element): Set<Hand> => new Set((el.getAttribute("data-hand") ?? "").split(/\s+/u).filter(Boolean) as Hand[]);
export function markHand(el: Element, ...what: Hand[]): void {
  el.setAttribute("data-hand", [...new Set([...hands(el), ...what])].join(" "));
}

function keep(from: HTMLElement, to: HTMLElement, props: string[]): void {
  for (const p of props) {
    const v = from.style.getPropertyValue(p);
    if (v) to.style.setProperty(p, v);
    else to.style.removeProperty(p);
  }
}
function keepWords(from: HTMLElement, to: HTMLElement): void {
  const kind = from.getAttribute("data-piece");
  if (kind === "diagram") {
    // Labels are restored one by one; a diagram that lost a label the person wrote is not accepted.
    const mine = [...from.querySelectorAll("text[data-hand]")];
    const places = mine.map((t) => to.querySelector(`text[data-tid="${esc(t.getAttribute("data-tid") ?? "")}"]`));
    if (places.some((p) => !p)) to.replaceWith(from.cloneNode(true));
    else mine.forEach((t, i) => { const p = places[i] as Element; p.innerHTML = t.innerHTML; p.setAttribute("data-hand", "text"); });
    return;
  }
  for (const name of ["data-chart", "data-asset", "data-embed", "alt", "data-wanted"]) {
    if (from.hasAttribute(name)) to.setAttribute(name, from.getAttribute(name) as string);
    else to.removeAttribute(name);
  }
  if (from.localName !== to.localName && (from.localName === "img" || to.localName === "img")) {
    const copy = from.cloneNode(true) as HTMLElement;
    if (!hands(from).has("pos")) keep(to, copy, POS);
    to.replaceWith(copy);
  } else if (kind === "text") to.innerHTML = from.innerHTML;
}

export interface MergeOptions {
  /** The piece the person asked about: only this one may change, and it may change freely. */
  target?: string | undefined;
  /** Pieces the person deleted. */
  deleted: string[];
}

/** Changes `next` (the model's frozen slide) so that it keeps the person's edits in `old`. */
export function mergeSlide(old: HTMLElement, next: HTMLElement, { target, deleted }: MergeOptions): void {
  for (const id of deleted) findPiece(next, id)?.remove();
  if (target) {
    const changed = findPiece(next, target);
    const fresh = [...next.children].filter((el) => !findPiece(old, el.getAttribute("data-id") ?? ""));
    const was = findPiece(old, target);
    const out = [...old.children].flatMap((el) => (el === was ? [...(changed ? [changed] : []), ...fresh] : [el.cloneNode(true) as Element]));
    next.replaceChildren(...out);
    return;
  }
  for (const was of old.querySelectorAll<HTMLElement>(":scope > [data-piece]")) {
    const id = was.getAttribute("data-id") ?? "";
    const mine = hands(was);
    const now = findPiece(next, id);
    // Only a person adds embeds, so no model answer may drop one or point it elsewhere.
    const embed = was.getAttribute("data-piece") === "embed";
    if (!mine.size && !embed) continue;
    if (!now) {
      next.append(was.cloneNode(true));
      continue;
    }
    if (embed) now.setAttribute("data-embed", was.getAttribute("data-embed") ?? "");
    now.setAttribute("data-piece", was.getAttribute("data-piece") as string);
    now.setAttribute("data-hand", was.getAttribute("data-hand") ?? "");
    if (mine.has("pos")) keep(was, now, POS);
    if (mine.has("style")) keep(was, now, STYLE);
    if (mine.has("text")) keepWords(was, now);
  }
  next.querySelectorAll<HTMLElement>(':scope > [data-piece="embed"]').forEach((el) => findPiece(old, el.getAttribute("data-id") ?? "") || el.remove());
}
