// The model lays a slide out with ordinary CSS. Freezing measures every piece where it landed and
// rewrites the slide as pieces placed directly on the canvas, looking the same. From then on a slide
// is a flat list of positioned pieces: that is what people drag, what edits are compared against,
// and what PowerPoint import and export read and write.
import { H, W } from "./slide";

const TEXT = ["color", "font-family", "font-size", "font-weight", "font-style", "font-stretch", "line-height", "letter-spacing", "word-spacing", "text-align", "text-transform", "text-decoration-line", "text-indent", "white-space-collapse", "text-wrap-mode", "text-wrap-style", "list-style-type", "font-variant-caps", "font-variant-numeric", "font-feature-settings"];
const BOX = ["display", "background-color", "background-image", "border-top-width", "border-top-style", "border-top-color", "border-right-width", "border-right-style", "border-right-color", "border-bottom-width", "border-bottom-style", "border-bottom-color", "border-left-width", "border-left-style", "border-left-color", "border-top-left-radius", "border-top-right-radius", "border-bottom-left-radius", "border-bottom-right-radius", "box-shadow", "opacity", "padding-top", "padding-right", "padding-bottom", "padding-left", "object-fit", "object-position", "vertical-align", "column-count", "column-gap", "row-gap", "align-items", "justify-content", "flex-direction"];
const INNER = ["margin-top", "margin-right", "margin-bottom", "margin-left"];
const PAINT = ["fill", "stroke", "stroke-width", "stroke-dasharray", "opacity", "text-anchor"];
const COLORS = new Set(["color", "background-color", "fill", "stroke", "border-top-color", "border-right-color", "border-bottom-color", "border-left-color"]);

const isSvg = (el: Element): el is SVGElement => el.namespaceURI === "http://www.w3.org/2000/svg";
const propsOf = (el: Element, root: boolean) => (isSvg(el) && el.localName !== "svg" ? [...TEXT.slice(0, 8), ...PAINT] : [...TEXT, ...BOX, ...(root ? [] : INNER)]);
const round = (n: number) => Math.round(n * 10) / 10;

export function newId(prefix = "p"): string {
  return `${prefix}${crypto.randomUUID().slice(0, 8)}`;
}

export function visibleBox(s: CSSStyleDeclaration): boolean {
  const clear = (c: string) => c === "transparent" || /,\s*0\)$|\/\s*0\)$/u.test(c);
  return !clear(s.backgroundColor) || s.backgroundImage !== "none" || s.boxShadow !== "none" || ["Top", "Right", "Bottom", "Left"].some((side) => parseFloat(s.getPropertyValue(`border-${side.toLowerCase()}-width`)) > 0 && s.getPropertyValue(`border-${side.toLowerCase()}-style`) !== "none" && !clear(s.getPropertyValue(`border-${side.toLowerCase()}-color`)));
}

/** Where a piece is, and how far it is turned. */
export function boxOf(el: Element, section: Element): { left: number; top: number; width: number; height: number; angle: number } {
  const base = section.getBoundingClientRect();
  const k = base.width / W || 1;
  const r = el.getBoundingClientRect();
  const s = getComputedStyle(el);
  const spin = s.rotate && s.rotate !== "none" ? parseFloat(s.rotate) : 0;
  const m = s.transform !== "none" && typeof DOMMatrixReadOnly !== "undefined" ? new DOMMatrixReadOnly(s.transform) : null;
  const angle = round(spin + (m ? (Math.atan2(m.b, m.a) * 180) / Math.PI : 0));
  const cx = (r.left + r.width / 2 - base.left) / k;
  const cy = (r.top + r.height / 2 - base.top) / k;
  const turned = Math.abs(angle) > 0.05;
  const width = turned && el instanceof HTMLElement ? el.offsetWidth : turned ? parseFloat(s.width) || r.width / k : r.width / k;
  const height = turned && el instanceof HTMLElement ? el.offsetHeight : turned ? parseFloat(s.height) || r.height / k : r.height / k;
  return { left: cx - width / 2, top: cy - height / 2, width, height, angle: turned ? angle : 0 };
}

/** Gives every visible thing a piece of its own before measuring. */
function tidyPieces(section: HTMLElement): void {
  // A piece that holds other pieces is only their background.
  for (const el of [...section.querySelectorAll<HTMLElement>("[data-piece]")]) if (el.querySelector("[data-piece]")) el.removeAttribute("data-piece");
  for (const svg of section.querySelectorAll("svg")) if (!svg.closest("[data-piece]") && !svg.parentElement?.closest("svg")) svg.setAttribute("data-piece", "diagram");
  for (const img of section.querySelectorAll("img, table")) if (!img.closest("[data-piece]")) img.setAttribute("data-piece", img.localName === "img" ? "image" : "text");
  const walker = document.createTreeWalker(section, NodeFilter.SHOW_TEXT);
  const loose: Text[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (node.data.trim() && !node.parentElement?.closest("[data-piece], .notes")) loose.push(node);
  }
  for (const node of loose) {
    if (node.parentElement?.closest("[data-piece]")) continue;
    let el = node.parentElement as HTMLElement;
    while (el !== section && getComputedStyle(el).display === "inline" && el.parentElement !== section) el = el.parentElement as HTMLElement;
    if (el === section || el.querySelector("[data-piece]")) {
      const span = document.createElement("span");
      node.replaceWith(span);
      span.append(node);
      el = span;
    }
    el.setAttribute("data-piece", "text");
  }
  const seen = new Set<string>();
  for (const el of section.querySelectorAll("[data-piece]")) {
    const id = el.getAttribute("data-id") ?? "";
    if (!/^[\w-]{1,60}$/u.test(id) || seen.has(id)) el.setAttribute("data-id", newId());
    seen.add(el.getAttribute("data-id") as string);
  }
  for (const svg of section.querySelectorAll('svg[data-piece], [data-piece="diagram"] svg')) {
    svg.querySelectorAll("[data-piece]").forEach((el) => el.removeAttribute("data-piece"));
    svg.querySelectorAll("text").forEach((t) => t.hasAttribute("data-tid") || t.setAttribute("data-tid", newId("t")));
  }
}

/** Rewrites a laid-out section in place, and returns its HTML. Charts, images and stills are left empty again. */
export function freeze(section: HTMLElement, varNames: string[]): string {
  tidyPieces(section);
  // Colors that came from the deck's variables are written back as variables, so restyling still works.
  const probe = document.createElement("i");
  section.append(probe);
  const byColor = new Map<string, string>();
  for (const name of varNames) {
    probe.style.color = "";
    probe.style.color = `var(${name})`;
    const value = getComputedStyle(probe).color;
    if (/color|accent|bg|ink|muted|panel/u.test(name) && !byColor.has(value)) byColor.set(value, `var(${name})`);
  }
  const fontOf = new Map<string, string>();
  for (const name of varNames.filter((n) => n.includes("font"))) {
    probe.style.fontFamily = `var(${name})`;
    fontOf.set(getComputedStyle(probe).fontFamily, `var(${name})`);
  }
  probe.remove();
  const named = (prop: string, value: string) => (COLORS.has(prop) ? (byColor.get(value) ?? value) : prop === "font-family" ? (fontOf.get(value) ?? value) : value);

  interface Found { el: HTMLElement | SVGElement; box: ReturnType<typeof boxOf>; z: number; inner: Array<[Element, string[], string[]]>; order: number; filled: boolean }
  const found: Found[] = [];
  const zOf = (el: Element) => {
    for (let at: Element | null = el; at && at !== section; at = at.parentElement) {
      const s = getComputedStyle(at);
      if (s.zIndex !== "auto") return Number(s.zIndex) || 0;
    }
    return 0;
  };
  for (const el of section.querySelectorAll<HTMLElement>("*")) {
    if (el.closest(".notes") || (isSvg(el) && !el.hasAttribute("data-piece"))) continue;
    const piece = el.closest("[data-piece]");
    if (piece && piece !== el) continue;
    const s = getComputedStyle(el);
    if (!piece) {
      // A layout wrapper with a visible box becomes a shape behind what it held.
      if (!visibleBox(s) || el.offsetWidth < 1) continue;
      const shape = document.createElement("div");
      shape.setAttribute("data-piece", "shape");
      shape.setAttribute("data-id", newId("bg"));
      for (const p of BOX.filter((p) => /^(background|border|box-shadow|opacity)/u.test(p))) shape.style.setProperty(p, named(p, s.getPropertyValue(p)));
      found.push({ el: shape, box: boxOf(el, section), z: zOf(el), inner: [], order: found.length, filled: true });
      continue;
    }
    if (s.display === "none" || s.visibility === "hidden") continue;
    const drawn = /^(chart|embed)$/u.test(el.getAttribute("data-piece") ?? "") || (el.hasAttribute("data-wanted") && el.localName !== "img");
    const within = drawn ? [el] : [el, ...el.querySelectorAll("*")];
    const inner = within.map((x): [Element, string[], string[]] => {
      const props = propsOf(x, x === el);
      const cs = getComputedStyle(x);
      return [x, props, props.map((p) => cs.getPropertyValue(p))];
    });
    found.push({ el, box: boxOf(el, section), z: zOf(el), inner, order: found.length, filled: el.getAttribute("data-piece") !== "text" || visibleBox(s) || /flex|grid/u.test(s.display) });
  }
  found.sort((a, b) => a.z - b.z || a.order - b.order);
  const notes = section.querySelector(".notes");
  section.replaceChildren(...found.map((f) => f.el));
  for (const { el, box, inner, filled } of found) {
    const st = el.style;
    for (const p of ["transform", "translate", "scale", "inset", "right", "bottom", "margin", "z-index", "float", "grid-area", "flex", "align-self", "justify-self", "max-width", "max-height", "min-width", "min-height"]) st.removeProperty(p);
    st.position = "absolute";
    for (const p of ["margin", "min-width", "min-height"]) st.setProperty(p, "0");
    for (const p of ["max-width", "max-height", "transform", "translate"]) st.setProperty(p, "none");
    for (const p of ["right", "bottom"]) st.setProperty(p, "auto");
    st.left = `${round(box.left)}px`;
    st.top = `${round(box.top)}px`;
    // A hair of room, so the same words do not wrap differently.
    st.width = `${Math.ceil(box.width) + (filled ? 0 : 1)}px`;
    st.height = filled ? `${round(box.height)}px` : "auto";
    if (box.angle) st.rotate = `${box.angle}deg`;
    else st.removeProperty("rotate");
    for (const [x, props, values] of inner) {
      const now = getComputedStyle(x);
      props.forEach((p, i) => {
        let value = values[i] as string;
        if (x === el && p === "display") value = value === "inline" || value === "inline-block" ? "block" : value.replace("inline-", "");
        if (now.getPropertyValue(p) !== value) (x as HTMLElement).style.setProperty(p, named(p, value));
      });
    }
  }
  if (notes) notes.remove();
  return storedHtml(section);
}

/** The HTML to keep: without drawn charts, image addresses, stills or editing marks. */
export function storedHtml(section: HTMLElement): string {
  const copy = section.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('[data-piece="chart"], [data-piece="embed"], [data-wanted]:not(img)').forEach((el) => el.replaceChildren());
  copy.querySelectorAll("img").forEach((img) => ["src", "draggable"].forEach((a) => img.removeAttribute(a)));
  copy.querySelectorAll("[contenteditable], [tabindex]").forEach((el) => ["contenteditable", "spellcheck", "role", "aria-label", "tabindex"].forEach((a) => el.removeAttribute(a)));
  return copy.innerHTML;
}

export const canvas = { W, H };
