// Brings a .pptx in as editable slides that look close to the original: text, lists, pictures,
// tables, charts with their numbers, notes, links, shapes, and the theme's colors and fonts. Whatever
// it changes or cannot carry over goes into `notes`, in words.
import JSZip from "jszip";
import type { Slide } from "../../../shared/types";
import { embedFrom } from "../engine/embeds";
import { newId } from "../engine/freeze";
import { H, offscreen, W } from "../engine/slide";
import { blankSlide } from "../store";

const FONTS = new Map(Object.entries({ calibri: "Source Sans 3", "calibri light": "Source Sans 3", aptos: "Instrument Sans", "aptos display": "Instrument Sans", arial: "Public Sans", helvetica: "Public Sans", "helvetica neue": "Public Sans", verdana: "Work Sans", tahoma: "Work Sans", "segoe ui": "Source Sans 3", "trebuchet ms": "Libre Franklin", "century gothic": "Outfit", "gill sans mt": "Libre Franklin", "franklin gothic book": "Libre Franklin", "times new roman": "Source Serif 4", cambria: "Source Serif 4", georgia: "Newsreader", garamond: "EB Garamond", "book antiqua": "EB Garamond", "palatino linotype": "EB Garamond", didot: "Playfair Display", "bodoni mt": "Playfair Display", impact: "Anton", "courier new": "IBM Plex Mono", consolas: "JetBrains Mono" }));
const OWN = ["Archivo", "Bricolage Grotesque", "Space Grotesk", "Libre Franklin", "Work Sans", "Public Sans", "DM Sans", "Source Sans 3", "Outfit", "Syne", "Oswald", "Anton", "Barlow Condensed", "IBM Plex Sans", "Fraunces", "Newsreader", "Source Serif 4", "EB Garamond", "Playfair Display", "Literata", "Spectral", "Alegreya", "IBM Plex Mono", "JetBrains Mono", "Caveat"];

const esc = (s: string) => s.replace(/[&<>"]/gu, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);
const kids = (el: Element | null | undefined, name?: string) => (el ? [...el.children].filter((c) => !name || c.localName === name) : []);
const kid = (el: Element | null | undefined, ...path: string[]): Element | undefined => path.reduce<Element | undefined>((at, name) => kids(at, name)[0], el ?? undefined);
const deep = (el: Element | Document | null | undefined, name: string) => (el ? [...el.getElementsByTagNameNS("*", name)] : []);
const attr = (el: Element | null | undefined, name: string) => el?.getAttribute(name) ?? null;
const rid = (el: Element | null | undefined, name = "embed") => (el ? ([...el.attributes].find((a) => a.localName === name && a.prefix)?.value ?? null) : null);
const r1 = (n: number) => Math.round(n * 10) / 10;

interface Rel { target: string; type: string; external: boolean }
class Part {
  constructor(readonly path: string, readonly xml: Document, readonly rels: Map<string, Rel>) {}
  byType(end: string): Rel | undefined { return [...this.rels.values()].find((r) => r.type.endsWith(end)); }
}
class Package {
  private parts = new Map<string, Promise<Part | null>>();
  constructor(readonly zip: JSZip) {}
  part(path: string): Promise<Part | null> {
    let held = this.parts.get(path);
    if (!held) this.parts.set(path, (held = this.read(path)));
    return held;
  }
  private async read(path: string): Promise<Part | null> {
    const file = this.zip.file(path);
    if (!file) return null;
    const xml = new DOMParser().parseFromString(await file.async("text"), "application/xml");
    const slash = path.lastIndexOf("/");
    const dir = path.slice(0, slash);
    const rels = new Map<string, Rel>();
    const relText = await this.zip.file(`${dir}/_rels/${path.slice(slash + 1)}.rels`)?.async("text");
    if (relText)
      for (const r of deep(new DOMParser().parseFromString(relText, "application/xml"), "Relationship")) {
        const external = attr(r, "TargetMode") === "External";
        const target = attr(r, "Target") ?? "";
        rels.set(attr(r, "Id") ?? "", { external, type: attr(r, "Type") ?? "", target: external ? target : new URL(target, `https://x/${dir}/`).pathname.slice(1) });
      }
    return new Part(path, xml, rels);
  }
}

async function open(data: ArrayBuffer) {
  const zip = await JSZip.loadAsync(data).catch(() => {
    throw new Error("This file could not be opened as a PowerPoint. If it is protected by a password, remove it first.");
  });
  const pkg = new Package(zip);
  const main = await pkg.part("ppt/presentation.xml");
  if (!main) throw new Error("This file could not be opened as a PowerPoint.");
  const slides = (await Promise.all(deep(main.xml, "sldId").map((s) => main.rels.get(rid(s, "id") ?? "")?.target).filter((t): t is string => Boolean(t)).map((t) => pkg.part(t)))).filter((p): p is Part => Boolean(p));
  return { pkg, main, slides };
}
const paragraphs = (el: Element | Document) => deep(el, "p").map((p) => deep(p, "t").map((t) => t.textContent).join("")).filter((t) => t.trim());
async function notesOf(pkg: Package, slide: Part): Promise<string> {
  const rel = slide.byType("/notesSlide");
  const part = rel ? await pkg.part(rel.target) : null;
  const body = deep(part?.xml, "sp").find((sp) => attr(deep(sp, "ph")[0], "type") === "body");
  return body ? paragraphs(body).join("\n") : "";
}
/** Just the words, for using a PowerPoint as material. */
export async function pptxText(data: ArrayBuffer): Promise<string> {
  const { pkg, slides } = await open(data);
  const out: string[] = [];
  for (const [i, s] of slides.entries()) {
    const notes = await notesOf(pkg, s);
    out.push(`[slide ${i + 1}]\n${paragraphs(s.xml).join("\n")}${notes ? `\n[notes] ${notes}` : ""}`);
  }
  return out.join("\n\n");
}

type Theme = { colors: Record<string, string>; major: string; minor: string };
const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;
const rgb = (c: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) as [number, number, number];
function hsl([r, g, b]: [number, number, number], change: (h: number, s: number, l: number) => [number, number, number]): string {
  const [x, y, z] = [r / 255, g / 255, b / 255];
  const max = Math.max(x, y, z);
  const min = Math.min(x, y, z);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
  const h = d ? (max === x ? ((y - z) / d + 6) % 6 : max === y ? (z - x) / d + 2 : (x - y) / d + 4) : 0;
  const [h2, s2, l2] = change(h, s, l).map((v, i) => (i ? Math.max(0, Math.min(1, v)) : v)) as [number, number, number];
  const c = (1 - Math.abs(2 * l2 - 1)) * s2;
  const m = l2 - c / 2;
  const f = (n: number) => { const k = (n + h2) % 6; return (m + c * Math.max(0, Math.min(1, Math.min(k, 4 - k)))) * 255; };
  return hex(f(2), f(0), f(4));
}
const PRESET: Record<string, string> = { white: "#ffffff", black: "#000000", red: "#ff0000", green: "#008000", blue: "#0000ff", yellow: "#ffff00", gray: "#808080", orange: "#ffa500" };
const SCHEME_VAR: Record<string, string> = { lt1: "--bg", dk1: "--ink", accent1: "--accent", accent2: "--accent-2", dk2: "--muted", lt2: "--panel" };

interface Run { size?: number; color?: string; bold?: boolean; italic?: boolean; font?: string; align?: string; bullet?: boolean | undefined; numbered?: boolean; indent?: number; caps?: boolean; line?: number }
interface Box { x: number; y: number; w: number; h: number; rot: number; flipH: boolean; flipV: boolean }
/** Maps a shape's own units (inside groups) onto the canvas. */
interface Frame { x: number; y: number; kx: number; ky: number }

export interface Imported { title: string; slides: Slide[]; vars: Record<string, string>; notes: string[] }
export interface ImportHost {
  /** Stores a picture in the deck's tray and returns its id, or null when it cannot be shown. */
  image(name: string, blob: Blob, crop: { l: number; t: number; r: number; b: number } | null, alt: string): Promise<string | null>;
  progress?(done: number, total: number): void;
}

export async function importPptx(data: ArrayBuffer, host: ImportHost): Promise<Imported> {
  const { pkg, main, slides } = await open(data);
  const size = deep(main.xml, "sldSz")[0];
  const sw = Number(attr(size, "cx")) || 12192000;
  const sh = Number(attr(size, "cy")) || 6858000;
  const k = Math.min(W / sw, H / sh);
  const page: Frame = { x: (W - sw * k) / 2, y: (H - sh * k) / 2, kx: k, ky: k };
  // Font sizes are in points on a page this many points wide.
  const pt = k * 12700;
  const notes: string[] = [];
  // What changed, and on which slides.
  const changed = new Map<string, Set<number>>();
  const out: Slide[] = [];
  let vars: Record<string, string> | null = null;
  const swapped = new Map<string, string>();

  for (const [index, part] of slides.entries()) {
    const say = (text: string) => void changed.set(text, (changed.get(text) ?? new Set()).add(index + 1));
    const layout = await pkg.part(part.byType("/slideLayout")?.target ?? "");
    const master = await pkg.part(layout?.byType("/slideMaster")?.target ?? "");
    const themePart = await pkg.part(master?.byType("/theme")?.target ?? "");
    const theme: Theme = { colors: {}, major: attr(kid(deep(themePart?.xml, "majorFont")[0], "latin"), "typeface") ?? "Calibri", minor: attr(kid(deep(themePart?.xml, "minorFont")[0], "latin"), "typeface") ?? "Calibri" };
    for (const c of kids(deep(themePart?.xml, "clrScheme")[0])) {
      const v = kids(c)[0];
      theme.colors[c.localName] = `#${(attr(v, "lastClr") ?? attr(v, "val") ?? "000000").toLowerCase()}`;
    }
    const clrMap = deep(master?.xml, "clrMap")[0];
    const scheme = (name: string) => attr(clrMap, name) ?? ({ tx1: "dk1", bg1: "lt1", tx2: "dk2", bg2: "lt2" } as Record<string, string>)[name] ?? name;
    const font = (face: string | null | undefined): string | undefined => {
      if (!face) return undefined;
      if (face.startsWith("+mj")) return "var(--font-head)";
      if (face.startsWith("+mn")) return "var(--font-body)";
      const ours = OWN.find((f) => f.toLowerCase() === face.toLowerCase()) ?? FONTS.get(face.toLowerCase()) ?? (/serif|roman|garamond|book|stix|times|minion|palatino|caslon|baskerville/iu.test(face) && !/sans/iu.test(face) ? "Source Serif 4" : "Source Sans 3");
      if (ours.toLowerCase() !== face.toLowerCase()) swapped.set(face, ours);
      return `"${ours}"`;
    };
    const color = (holder: Element | undefined, ph?: string): string | undefined => {
      const c = holder && kids(holder).find((e) => /Clr$/u.test(e.localName));
      if (!c) return undefined;
      let name: string | null = null;
      let value = "#000000";
      if (c.localName === "srgbClr") value = `#${(attr(c, "val") ?? "000000").toLowerCase()}`;
      else if (c.localName === "sysClr") value = `#${(attr(c, "lastClr") ?? "000000").toLowerCase()}`;
      else if (c.localName === "prstClr") value = PRESET[attr(c, "val") ?? ""] ?? "#808080";
      else if (c.localName === "schemeClr") {
        if (attr(c, "val") === "phClr" && ph) return ph;
        name = scheme(attr(c, "val") ?? "tx1");
        value = theme.colors[name] ?? "#000000";
      }
      let alpha = 1;
      let changed = false;
      for (const m of kids(c)) {
        const v = Number(attr(m, "val")) / 100000;
        if (m.localName === "alpha") alpha = v;
        else {
          changed = true;
          if (m.localName === "lumMod") value = hsl(rgb(value), (h, s, l) => [h, s, l * v]);
          else if (m.localName === "lumOff") value = hsl(rgb(value), (h, s, l) => [h, s, l + v]);
          else if (m.localName === "satMod") value = hsl(rgb(value), (h, s, l) => [h, s * v, l]);
          else if (m.localName === "shade") value = hex(...(rgb(value).map((x) => x * v) as [number, number, number]));
          else if (m.localName === "tint") value = hex(...(rgb(value).map((x) => 255 - (255 - x) * v) as [number, number, number]));
          else changed = changed && Boolean(name);
        }
      }
      if (alpha < 1) return `rgba(${rgb(value).join(",")},${alpha})`;
      const v = name && !changed ? SCHEME_VAR[name] : undefined;
      return v ? `var(${v})` : value;
    };
    const fill = (sp: Element | undefined, ph?: string): string | null | undefined => {
      if (!sp) return undefined;
      if (kid(sp, "noFill")) return null;
      if (kid(sp, "solidFill")) return color(kid(sp, "solidFill"), ph);
      const grad = kid(sp, "gradFill");
      if (grad) {
        const stops = deep(grad, "gs").map((g) => `${color(g, ph) ?? "transparent"} ${Number(attr(g, "pos")) / 1000}%`);
        const angle = Number(attr(kid(grad, "lin"), "ang") ?? 0) / 60000 + 90;
        return stops.length > 1 ? `linear-gradient(${angle}deg, ${stops.join(", ")})` : undefined;
      }
      if (kid(sp, "pattFill")) return color(kid(sp, "pattFill", "fgClr"), ph);
      return undefined;
    };
    vars ??= { "--bg": theme.colors[scheme("bg1")] ?? "#ffffff", "--ink": theme.colors[scheme("tx1")] ?? "#000000", "--accent": theme.colors.accent1 ?? "#1746a2", "--accent-2": theme.colors.accent2 ?? "#b4501e", "--muted": theme.colors.dk2 ?? "#555555", "--panel": theme.colors.lt2 ?? "#eeeeee", "--font-head": `${font(theme.major)}, sans-serif`, "--font-body": `${font(theme.minor)}, sans-serif` };

    const placeOf = (sp: Element) => kid(kids(sp).find((c) => /^nv/u.test(c.localName)), "nvPr", "ph");
    const findPh = (from: Part | null, ph: Element): Element | undefined => {
      const type = attr(ph, "type") ?? "body";
      const idx = attr(ph, "idx");
      const all = deep(from?.xml, "sp").filter((s) => placeOf(s));
      const same = (t: string) => (t === "ctrTitle" ? "title" : t === "subTitle" || t === "obj" ? "body" : t);
      return all.find((s) => idx !== null && attr(placeOf(s), "idx") === idx) ?? all.find((s) => same(attr(placeOf(s), "type") ?? "body") === same(type));
    };
    const runProps = (el: Element | undefined, into: Run): void => {
      if (!el) return;
      if (attr(el, "sz")) into.size = Number(attr(el, "sz")) / 100;
      if (attr(el, "b")) into.bold = /^(1|true)$/u.test(attr(el, "b") ?? "");
      if (attr(el, "i")) into.italic = /^(1|true)$/u.test(attr(el, "i") ?? "");
      if (attr(el, "cap")) into.caps = attr(el, "cap") === "all";
      const c = color(kid(el, "solidFill"));
      if (c) into.color = c;
      const f = font(attr(kid(el, "latin"), "typeface"));
      if (f) into.font = f;
    };
    const paraProps = (el: Element | undefined, into: Run): void => {
      if (!el) return;
      const align = attr(el, "algn");
      if (align) into.align = ({ ctr: "center", r: "right", just: "justify" } as Record<string, string>)[align] ?? "left";
      if (kid(el, "buNone")) into.bullet = false;
      if (kid(el, "buChar") || kid(el, "buBlip")) { into.bullet = true; into.numbered = false; }
      if (kid(el, "buAutoNum")) { into.bullet = true; into.numbered = true; }
      const line = kid(el, "lnSpc", "spcPct");
      if (line) into.line = (Number(attr(line, "val")) / 100000) * 1.2;
      runProps(kid(el, "defRPr"), into);
    };

    const pieces: string[] = [];
    const style = (b: Box, extra = "", auto = false) => `position:absolute;left:${r1(b.x)}px;top:${r1(b.y)}px;width:${r1(b.w)}px;height:${auto ? "auto" : `${r1(b.h)}px`};margin:0;${b.rot ? `rotate:${r1(b.rot)}deg;` : ""}${extra}`;
    const boxFrom = (xfrm: Element | undefined, f: Frame): Box | null => {
      const off = kid(xfrm, "off");
      const ext = kid(xfrm, "ext");
      if (!off || !ext) return null;
      return { x: f.x + Number(attr(off, "x")) * f.kx, y: f.y + Number(attr(off, "y")) * f.ky, w: Number(attr(ext, "cx")) * f.kx, h: Number(attr(ext, "cy")) * f.ky, rot: Number(attr(xfrm, "rot") ?? 0) / 60000, flipH: attr(xfrm, "flipH") === "1", flipV: attr(xfrm, "flipV") === "1" };
    };

    const textHtml = (body: Element, ph: Element | undefined, chain: Array<Element | undefined>, from: Part, base: Run): string => {
      const type = attr(ph, "type") ?? (ph ? "body" : "");
      const styles = deep(master?.xml, "txStyles")[0];
      const group = kid(styles, /title/iu.test(type) && type !== "subTitle" ? "titleStyle" : ph ? "bodyStyle" : "otherStyle");
      const shrink = Number(attr(kid(body, "bodyPr", "normAutofit"), "fontScale") ?? 100000) / 100000;
      let html = "";
      let list: "ul" | "ol" | null = null;
      for (const p of kids(body, "p")) {
        const pPr = kid(p, "pPr");
        const level = Number(attr(pPr, "lvl") ?? 0) + 1;
        const para: Run = { ...base };
        const defaults = deep(main.xml, "defaultTextStyle")[0];
        for (const from of [ph ? undefined : defaults, group, ...chain.map((c) => kid(c, "txBody", "lstStyle")), kid(body, "lstStyle")]) paraProps(kid(from, `lvl${level}pPr`), para);
        paraProps(pPr, para);
        let inner = "";
        let big = 0;
        for (const r of kids(p)) {
          if (r.localName === "br") { inner += "<br>"; continue; }
          if (r.localName !== "r" && r.localName !== "fld") continue;
          const t = kid(r, "t")?.textContent ?? "";
          if (!t) continue;
          const run = { ...para };
          const rPr = kid(r, "rPr");
          runProps(rPr, run);
          const px = (run.size ?? 18) * shrink * pt;
          big = Math.max(big, px);
          const link = from.rels.get(rid(kid(rPr, "hlinkClick"), "id") ?? "");
          const css = [`font-size:${r1(px)}px`, run.color && `color:${run.color}`, run.font && `font-family:${run.font.replace(/"/gu, "'")}`, `font-weight:${run.bold ? 700 : 400}`, run.italic && "font-style:italic", attr(rPr, "u") && attr(rPr, "u") !== "none" && "text-decoration:underline", run.caps && "text-transform:uppercase", Number(attr(rPr, "baseline")) > 0 && "vertical-align:super", Number(attr(rPr, "baseline")) < 0 && "vertical-align:sub"].filter(Boolean).join(";");
          const span = `<span style="${css}">${esc(t).replace(/ {2}/gu, " \u00a0")}</span>`;
          inner += link?.external && /^(https?|mailto):/iu.test(link.target) ? `<a href="${esc(link.target)}">${span}</a>` : span;
        }
        const kind = para.bullet && inner ? (para.numbered ? "ol" : "ul") : null;
        if (kind !== list) {
          if (list) html += `</${list}>`;
          if (kind) html += `<${kind} style="margin:0;padding-left:1.1em;font-size:${r1(big || 24)}px">`;
          list = kind;
        }
        const own = `text-align:${para.align ?? "left"};line-height:${r1((para.line ?? 1.2) * 10) / 10};margin:0 0 ${kind ? "0.25em" : "0"} ${level > 1 ? `${(level - 1) * 1.2}em` : "0"}`;
        html += kind ? `<li style="${own}">${inner}</li>` : `<p style="${own}">${inner || "<br>"}</p>`;
      }
      if (list) html += `</${list}>`;
      return /[^\s]/u.test(html.replace(/<[^>]*>/gu, "")) ? html : "";
    };

    const geometry = (spPr: Element | undefined, b: Box): { css: string; svg?: string } => {
      const prst = attr(kid(spPr, "prstGeom"), "prst") ?? "rect";
      const poly = (pts: number[][]) => ({ css: "", svg: `<polygon points="${pts.map(([x = 0, y = 0]) => `${r1(x * b.w)},${r1(y * b.h)}`).join(" ")}"/>` });
      if (kid(spPr, "custGeom")) {
        const paths = deep(spPr, "path").map((p) => {
          const kx = b.w / (Number(attr(p, "w")) || 1);
          const ky = b.h / (Number(attr(p, "h")) || 1);
          const pts = (e: Element) => deep(e, "pt").map((q) => `${r1(Number(attr(q, "x")) * kx)} ${r1(Number(attr(q, "y")) * ky)}`).join(" ");
          return kids(p).map((c) => ({ moveTo: `M${pts(c)}`, lnTo: `L${pts(c)}`, cubicBezTo: `C${pts(c)}`, quadBezTo: `Q${pts(c)}`, close: "Z" })[c.localName] ?? "").join("");
        });
        if (deep(spPr, "arcTo").length) say("a hand-drawn shape was simplified.");
        return { css: "", svg: paths.map((d) => `<path d="${d}"/>`).join("") };
      }
      if (prst === "ellipse") return { css: "border-radius:50%;" };
      if (/^(round|flowChartAlternate|flowChartTerminator)/u.test(prst)) {
        const adj = Number(/val (\d+)/u.exec(attr(deep(spPr, "gd")[0], "fmla") ?? "")?.[1] ?? 16667) / 100000;
        return { css: `border-radius:${r1(Math.min(0.5, prst.endsWith("Terminator") ? 0.5 : adj) * Math.min(b.w, b.h))}px;` };
      }
      if (prst === "triangle") return poly([[0.5, 0], [1, 1], [0, 1]]);
      if (prst === "rtTriangle") return poly([[0, 0], [1, 1], [0, 1]]);
      if (prst === "diamond" || prst === "flowChartDecision") return poly([[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]]);
      if (prst === "rightArrow") return poly([[0, 0.25], [0.65, 0.25], [0.65, 0], [1, 0.5], [0.65, 1], [0.65, 0.75], [0, 0.75]]);
      if (prst === "leftArrow") return poly([[1, 0.25], [0.35, 0.25], [0.35, 0], [0, 0.5], [0.35, 1], [0.35, 0.75], [1, 0.75]]);
      if (prst === "downArrow") return poly([[0.25, 0], [0.75, 0], [0.75, 0.65], [1, 0.65], [0.5, 1], [0, 0.65], [0.25, 0.65]]);
      if (prst === "upArrow") return poly([[0.25, 1], [0.75, 1], [0.75, 0.35], [1, 0.35], [0.5, 0], [0, 0.35], [0.25, 0.35]]);
      if (prst === "chevron") return poly([[0, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0, 1], [0.25, 0.5]]);
      if (prst === "homePlate") return poly([[0, 0], [0.8, 0], [1, 0.5], [0.8, 1], [0, 1]]);
      if (prst === "parallelogram") return poly([[0.2, 0], [1, 0], [0.8, 1], [0, 1]]);
      if (prst === "hexagon") return poly([[0.25, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0.25, 1], [0, 0.5]]);
      if (prst !== "rect" && !prst.startsWith("flowChartProcess")) say(`a "${prst}" shape became a rectangle.`);
      return { css: "" };
    };
    const lineOf = (spPr: Element | undefined, sp: Element): { color: string; width: number; dash: boolean } | null => {
      const ln = kid(spPr, "ln");
      if (kid(ln, "noFill")) return null;
      const ref = kid(sp, "style", "lnRef");
      const c = color(kid(ln, "solidFill")) ?? (Number(attr(ref, "idx")) > 0 ? color(ref) : undefined);
      return c ? { color: c, width: Math.max(1, (Number(attr(ln, "w")) || 9525) * k), dash: Boolean(kid(ln, "prstDash") && attr(kid(ln, "prstDash"), "val") !== "solid") } : null;
    };

    const picture = async (blip: Element | undefined, from: Part, src: Element | undefined, alt: string, what: string): Promise<string | null> => {
      const rel = from.rels.get(rid(blip) ?? "");
      if (!rel || rel.external) { say(`${what} is linked, not stored in the file, so it could not be brought in.`); return null; }
      const file = pkg.zip.file(rel.target);
      const n = (a: string) => Math.max(0, Number(attr(src, a) ?? 0) / 100000);
      const crop = src && ["l", "t", "r", "b"].some((a) => n(a) > 0) ? { l: n("l"), t: n("t"), r: n("r"), b: n("b") } : null;
      const id = file ? await host.image(rel.target.split("/").at(-1) ?? "image", await file.async("blob"), crop, alt) : null;
      if (!id) say(`${what} is in a format browsers can't show (${rel.target.split(".").at(-1)?.toUpperCase()}).`);
      return id;
    };

    const walk = async (tree: Element, from: Part, f: Frame, inherited: boolean): Promise<void> => {
      for (let el of kids(tree)) {
        if (el.localName === "AlternateContent") {
          const pick = kid(el, "Choice") && !/(am3d|p15|aink)/iu.test(attr(kid(el, "Choice"), "Requires") ?? "") ? kid(el, "Choice") : kid(el, "Fallback");
          if (pick) await walk(pick, from, f, inherited);
          continue;
        }
        const nv = kids(el).find((c) => /^nv/u.test(c.localName));
        const cNv = kid(nv, "cNvPr");
        if (attr(cNv, "hidden") === "1") { say("a hidden item was left out."); continue; }
        const spPr = kid(el, "spPr");
        if (el.localName === "grpSp") {
          const x = kid(el, "grpSpPr", "xfrm");
          const b = boxFrom(x, f);
          const co = kid(x, "chOff");
          const ce = kid(x, "chExt");
          if (b && co && ce) {
            if (b.rot) say("a turned group was straightened.");
            const kx = b.w / (Number(attr(ce, "cx")) || 1);
            const ky = b.h / (Number(attr(ce, "cy")) || 1);
            await walk(el, from, { x: b.x - Number(attr(co, "x")) * kx, y: b.y - Number(attr(co, "y")) * ky, kx, ky }, inherited);
          } else await walk(el, from, f, inherited);
          continue;
        }
        if (el.localName === "sp" || el.localName === "cxnSp") {
          const ph = placeOf(el);
          if (ph && inherited) continue;
          if (ph && /^(sldNum|dt|ftr|hdr)$/u.test(attr(ph, "type") ?? "")) {
            const words = paragraphs(el).join(" ");
            if (attr(ph, "type") === "sldNum" || !words) { say("the slide number was left out."); continue; }
          }
          const chain = ph ? [findPh(master, ph), findPh(layout, ph)] : [];
          const b = boxFrom(kid(spPr, "xfrm"), f) ?? boxFrom(kid(chain[1], "spPr", "xfrm"), page) ?? boxFrom(kid(chain[0], "spPr", "xfrm"), page) ?? (from.path.includes("diagrams") ? null : { x: 64, y: 64, w: W - 128, h: 100, rot: 0, flipH: false, flipV: false });
          if (!b) continue;
          const ref = kid(el, "style", "fillRef");
          const refColor = Number(attr(ref, "idx")) > 0 ? color(ref) : undefined;
          const filled = [spPr, kid(chain[1], "spPr"), kid(chain[0], "spPr")].map((p) => fill(p)).find((v) => v !== undefined) ?? (kid(spPr, "noFill") ? null : refColor);
          const ln = lineOf(spPr, el);
          const prst = attr(kid(spPr, "prstGeom"), "prst") ?? "";
          if (el.localName === "cxnSp" || /^(line|straightConnector|bentConnector|curvedConnector)/u.test(prst)) {
            if (!ln) continue;
            const pad = Math.max(8, ln.width * 3);
            const [x1, x2] = b.flipH ? [b.w, 0] : [0, b.w];
            const [y1, y2] = b.flipV ? [b.h, 0] : [0, b.h];
            const head = kid(spPr, "ln", "tailEnd") && attr(kid(spPr, "ln", "tailEnd"), "type") !== "none";
            const a = Math.atan2(y2 - y1, x2 - x1);
            const tip = (t: number) => `${r1(x2 - Math.cos(a + t) * pad * 1.3)},${r1(y2 - Math.sin(a + t) * pad * 1.3)}`;
            const d = prst.startsWith("bent") ? `M${r1(x1)} ${r1(y1)}H${r1((x1 + x2) / 2)}V${r1(y2)}H${r1(x2)}` : `M${r1(x1)} ${r1(y1)}L${r1(x2)} ${r1(y2)}`;
            pieces.push(`<div data-piece="shape" data-id="${newId("ln")}" style="${style({ ...b, x: b.x - pad, y: b.y - pad, w: b.w + pad * 2, h: b.h + pad * 2 })}"><svg viewBox="${-pad} ${-pad} ${r1(b.w + pad * 2)} ${r1(b.h + pad * 2)}" width="100%" height="100%"><path d="${d}" fill="none" stroke="${ln.color}" stroke-width="${r1(ln.width)}"${ln.dash ? ' stroke-dasharray="8 6"' : ""}/>${head ? `<polygon points="${r1(x2)},${r1(y2)} ${tip(0.4)} ${tip(-0.4)}" fill="${ln.color}"/>` : ""}</svg></div>`);
            continue;
          }
          const body = kid(el, "txBody");
          const base: Run = {};
          const fontRef = color(kid(el, "style", "fontRef"));
          if (fontRef && !ph) base.color = fontRef;
          const html = body ? textHtml(body, ph, chain, from, base) : "";
          const blip = kid(spPr, "blipFill", "blip");
          if (blip) {
            const id = await picture(blip, from, kid(spPr, "blipFill", "srcRect"), attr(cNv, "descr") ?? "", "a picture inside a shape");
            if (id) pieces.push(`<img data-piece="image" data-id="${newId("im")}" data-asset="${id}" alt="${esc(attr(cNv, "descr") ?? "")}" style="${style(b, "object-fit:cover;")}">`);
          }
          if (filled || ln) {
            const g = geometry(spPr, b);
            const edge = ln ? `${r1(ln.width)}px ${ln.dash ? "dashed" : "solid"} ${ln.color}` : "";
            pieces.push(
              g.svg
                ? `<div data-piece="shape" data-id="${newId("sh")}" style="${style(b)}"><svg viewBox="0 0 ${r1(b.w)} ${r1(b.h)}" width="100%" height="100%" style="overflow:visible;${b.flipH || b.flipV ? `transform:scale(${b.flipH ? -1 : 1},${b.flipV ? -1 : 1})` : ""}"><g fill="${filled && !filled.includes("gradient") ? filled : "none"}"${ln ? ` stroke="${ln.color}" stroke-width="${r1(ln.width)}"` : ""}>${g.svg}</g></svg></div>`
                : `<div data-piece="shape" data-id="${newId("sh")}" style="${style(b, `${g.css}${filled ? `background:${filled};` : ""}${edge ? `border:${edge};` : ""}`)}"></div>`,
            );
          }
          if (html) {
            const props = [kid(body, "bodyPr"), ...[...chain].reverse().map((c) => kid(c, "txBody", "bodyPr"))];
            const get = (name: string, d: string) => props.map((p) => attr(p, name)).find((v) => v !== null) ?? d;
            const inset = (name: string, d: number) => r1(Number(get(name, String(d))) * k);
            const anchor = { ctr: "center", b: "flex-end" }[get("anchor", "t")] ?? "flex-start";
            if (get("vert", "horz") !== "horz") say("sideways text was set straight.");
            pieces.push(`<div data-piece="text" data-id="${newId("tx")}" style="${style(b, `display:flex;flex-direction:column;justify-content:${anchor};padding:${inset("tIns", 45720)}px ${inset("rIns", 91440)}px ${inset("bIns", 45720)}px ${inset("lIns", 91440)}px;${attr(ph, "type")?.includes("itle") && attr(ph, "type") !== "subTitle" ? "font-family:var(--font-head);" : ""}`)}">${html}</div>`);
          }
          continue;
        }
        if (el.localName === "pic") {
          const b = boxFrom(kid(spPr, "xfrm"), f) ?? (placeOf(el) ? boxFrom(kid(findPh(layout, placeOf(el) as Element), "spPr", "xfrm"), page) : null);
          if (!b) { say("a picture with no place on the slide was left out."); continue; }
          const alt = attr(cNv, "descr") ?? "";
          const media = deep(nv, "videoFile")[0] ?? deep(nv, "audioFile")[0];
          if (media) {
            const link = from.rels.get(rid(media, "link") ?? "");
            const embed = link?.external ? embedFrom(link.target) : null;
            if (embed && "url" in embed) {
              pieces.push(`<div data-piece="embed" data-id="${newId("em")}" data-embed="${esc(JSON.stringify(embed))}" style="${style(b)}"></div>`);
              continue;
            }
            say("a video or sound stored in the file can't be brought in; its still picture was kept.");
          }
          const id = await picture(kid(el, "blipFill", "blip"), from, kid(el, "blipFill", "srcRect"), alt, "a picture");
          const round = attr(kid(spPr, "prstGeom"), "prst") === "ellipse" ? "border-radius:50%;" : "";
          pieces.push(id ? `<img data-piece="image" data-id="${newId("im")}" data-asset="${id}" alt="${esc(alt)}" style="${style(b, `object-fit:fill;${round}`)}">` : `<div data-piece="image" data-id="${newId("im")}" data-wanted="${esc(alt || "the picture from the original slide")}" style="${style(b)}"></div>`);
          continue;
        }
        if (el.localName === "graphicFrame") {
          const b = boxFrom(kid(el, "xfrm"), f);
          if (!b) continue;
          const table = deep(el, "tbl")[0];
          const chartRef = deep(el, "chart")[0];
          if (table) {
            const cols = deep(kid(table, "tblGrid"), "gridCol").map((c) => Number(attr(c, "w")) * f.kx);
            const rows = kids(table, "tr").map((tr, i) => {
              const cells = kids(tr, "tc").filter((tc) => attr(tc, "hMerge") !== "1" && attr(tc, "vMerge") !== "1").map((tc) => {
                const body = kid(tc, "txBody");
                const bg = fill(kid(tc, "tcPr")) ?? (i === 0 && attr(kid(table, "tblPr"), "firstRow") === "1" ? "var(--accent)" : undefined);
                const tag = i === 0 && attr(kid(table, "tblPr"), "firstRow") === "1" ? "th" : "td";
                const span = `${attr(tc, "gridSpan") ? ` colspan="${attr(tc, "gridSpan")}"` : ""}${attr(tc, "rowSpan") ? ` rowspan="${attr(tc, "rowSpan")}"` : ""}`;
                return `<${tag}${span} style="${bg ? `background:${bg};` : ""}padding:6px 10px">${body ? textHtml(body, undefined, [], from, tag === "th" ? { color: "var(--bg)", bold: true } : {}) : ""}</${tag}>`;
              });
              return `<tr style="height:${r1(Number(attr(tr, "h")) * f.ky)}px">${cells.join("")}</tr>`;
            });
            pieces.push(`<div data-piece="text" data-id="${newId("tb")}" style="${style(b)}"><table style="width:100%;table-layout:fixed"><tbody>${rows[0] && cols.length ? rows.join("") : rows.join("")}</tbody></table></div>`);
          } else if (chartRef) {
            const chart = await pkg.part(from.rels.get(rid(chartRef, "id") ?? "")?.target ?? "");
            const data = chart ? readChart(chart.xml, say) : null;
            if (data) pieces.push(`<div data-piece="chart" data-id="${newId("ch")}" data-chart="${esc(JSON.stringify(data.data))}" style="${style(b)}"></div>`);
            else say("a chart had no stored numbers, so it could not be rebuilt.");
            if (data?.title) pieces.push(`<div data-piece="text" data-id="${newId("tx")}" style="${style({ ...b, y: Math.max(0, b.y - 34), h: 30 }, "font-size:20px;font-weight:700;text-align:center;", true)}">${esc(data.title)}</div>`);
          } else {
            const drawing = part.byType("/diagramDrawing");
            const dgm = drawing ? await pkg.part(drawing.target) : null;
            const tree = deep(dgm?.xml, "spTree")[0];
            if (tree) await walk(tree, dgm as Part, { x: b.x, y: b.y, kx: f.kx, ky: f.ky }, false);
            else {
              const words = [...part.rels.values()].filter((r) => r.type.endsWith("/diagramData"));
              const text = (await Promise.all(words.map(async (r) => paragraphs((await pkg.part(r.target))?.xml ?? document)))).flat();
              if (text.length) pieces.push(`<div data-piece="text" data-id="${newId("tx")}" style="${style(b, "font-size:22px;")}"><ul>${text.map((t) => `<li>${esc(t)}</li>`).join("")}</ul></div>`);
              say(text.length ? "a SmartArt graphic became a list." : "an embedded object could not be brought in.");
            }
          }
          continue;
        }
        if (el.localName === "contentPart") say("ink drawing was left out.");
      }
    };

    // Background: the slide's own, or its layout's, or its master's.
    let bg = "";
    for (const from of [part, layout, master]) {
      const holder = deep(from?.xml, "bg")[0];
      if (!holder || !from) continue;
      const pr = kid(holder, "bgPr");
      const c = pr ? fill(pr) : color(kid(holder, "bgRef"));
      if (c) bg = `background:${c};`;
      const blip = kid(pr, "blipFill", "blip");
      if (blip) {
        const id = await picture(blip, from, undefined, "Background", "the background picture");
        if (id) pieces.push(`<img data-piece="image" data-id="${newId("bg")}" data-asset="${id}" alt="Background" style="${style({ x: 0, y: 0, w: W, h: H, rot: 0, flipH: false, flipV: false }, "object-fit:cover;")}">`);
      }
      break;
    }
    if (attr(part.xml.documentElement, "showMasterSp") !== "0") {
      const tree = (p: Part | null) => deep(p?.xml, "spTree")[0];
      if (master && attr(layout?.xml.documentElement, "showMasterSp") !== "0" && tree(master)) await walk(tree(master) as Element, master, page, true);
      if (layout && tree(layout)) await walk(tree(layout) as Element, layout, page, true);
    }
    const tree = deep(part.xml, "spTree")[0];
    if (tree) await walk(tree, part, page, false);
    if (deep(part.xml, "timing").some((t) => deep(t, "spTgt").length)) say("animations were dropped.");
    if (attr(part.xml.documentElement, "show") === "0") say("this slide was hidden in PowerPoint.");
    const title = deep(part.xml, "sp").find((sp) => /itle/u.test(attr(placeOf(sp), "type") ?? "") && attr(placeOf(sp), "type") !== "subTitle");
    out.push(blankSlide({ html: pieces.join(""), bg, title: (title ? paragraphs(title).join(" ") : (paragraphs(part.xml)[0] ?? "")).slice(0, 300), notes: await notesOf(pkg, part) }));
    host.progress?.(index + 1, slides.length);
  }
  for (const [i, slide] of out.entries()) out[i] = await fitText(slide, vars ?? {});
  for (const [text, on] of changed) notes.push(`${on.size > 1 ? "Slides" : "Slide"} ${ranges([...on])}: ${text}`);
  for (const [was, now] of swapped) notes.unshift(`The font ${was} is not available here; ${now} is used instead.`);
  if (sw / sh < 1.7) notes.unshift("The slides were not widescreen, so there is empty space at the sides.");
  return { title: out[0]?.title || "Imported deck", slides: out, vars: vars ?? {}, notes };
}

/** 3, 4, 5, 9 becomes "3-5, 9". */
function ranges(list: number[]): string {
  const runs: number[][] = [];
  for (const n of list) {
    const last = runs.at(-1);
    if (last && last.at(-1) === n - 1) last.push(n);
    else runs.push([n]);
  }
  return runs.map((r) => (r.length > 1 ? `${r[0]}-${r.at(-1)}` : `${r[0]}`)).join(", ");
}

/** Our fonts are not PowerPoint's, so text can come out longer. Text that would run off the slide is made smaller. */
async function fitText(slide: Slide, vars: Record<string, string>): Promise<Slide> {
  return offscreen({ css: "", vars }, slide, { assets: [], assetUrl: () => "" }, (section) => {
    const smaller = new Map<string, number>();
    const scale = (piece: HTMLElement, by: number) => {
      for (const el of [piece, ...piece.querySelectorAll<HTMLElement>("[style*=font-size]")]) {
        const was = Number(el.dataset.was ??= String(parseFloat(el.style.fontSize) || 0));
        if (was) el.style.fontSize = `${r1(was * by)}px`;
      }
    };
    for (const piece of section.querySelectorAll<HTMLElement>('[data-piece="text"]')) {
      const top = piece.offsetTop;
      const room = H - 8 - top;
      if (!piece.dataset.id || room < 40 || top + piece.scrollHeight <= H - 8) continue;
      for (let by = 0.95; by >= 0.6; by -= 0.05) {
        scale(piece, by);
        smaller.set(piece.dataset.id, by);
        if (piece.scrollHeight <= room) break;
      }
    }
    if (!smaller.size) return slide;
    const page = new DOMParser().parseFromString(slide.html, "text/html").body;
    for (const [id, by] of smaller) {
      const piece = page.querySelector<HTMLElement>(`[data-id="${id}"]`);
      for (const el of piece ? [piece, ...piece.querySelectorAll<HTMLElement>("[style*=font-size]")] : []) {
        if (parseFloat(el.style.fontSize)) el.style.fontSize = `${r1(parseFloat(el.style.fontSize) * by)}px`;
      }
    }
    return { ...slide, html: page.innerHTML };
  });
}

function readChart(xml: Document, say: (t: string) => void): { data: { type: string; labels: string[]; series: Array<{ name: string; values: number[] }>; unit?: string }; title: string } | null {
  const plot = deep(xml, "plotArea")[0];
  const groups = kids(plot).filter((e) => e.localName.endsWith("Chart"));
  const group = groups[0];
  if (!group) return null;
  const points = (el: Element | undefined) => {
    const list: string[] = [];
    for (const p of deep(el, "pt")) list[Number(attr(p, "idx"))] = deep(p, "v")[0]?.textContent ?? "";
    return Array.from(list, (v) => v ?? "");
  };
  const ser = groups.flatMap((g) => kids(g, "ser"));
  const labels = ser.map((s) => points(kid(s, "cat") ?? kid(s, "xVal"))).sort((a, b) => b.length - a.length)[0] ?? [];
  const series = ser.map((s) => ({ name: points(kid(s, "tx"))[0] ?? kid(s, "tx", "v")?.textContent ?? "", values: points(kid(s, "val") ?? kid(s, "yVal")).map(Number) }));
  const n = Math.max(labels.length, ...series.map((s) => s.values.length));
  if (!series.length || !n) return null;
  const kind = group.localName.replace(/3D/u, "");
  const type = kind === "barChart" ? (attr(kid(group, "barDir"), "val") === "bar" ? "hbar" : "bar") : ({ lineChart: "line", areaChart: "area", pieChart: "pie", doughnutChart: "donut" } as Record<string, string>)[kind];
  if (!type) say(`a ${kind.replace("Chart", "")} chart was redrawn as a bar chart with the same numbers.`);
  else if (groups.length > 1) say("a chart that mixed types was redrawn as one type with the same numbers.");
  else if (/percentStacked|^stacked/u.test(attr(kid(group, "grouping"), "val") ?? "")) say("a stacked chart was redrawn with its series side by side.");
  const percent = deep(plot, "formatCode").some((f) => f.textContent?.includes("%"));
  return {
    data: { type: type ?? "bar", labels: Array.from({ length: n }, (_, i) => labels[i] || String(i + 1)), series: percent ? series.map((s) => ({ ...s, values: s.values.map((v) => Number((v * 100).toFixed(4))) })) : series, ...(percent ? { unit: "%" } : {}) },
    title: deep(kid(deep(xml, "chart")[0], "title"), "t").map((t) => t.textContent).join(""),
  };
}
