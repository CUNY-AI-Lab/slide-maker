// Downloads, all made in this browser.
import type { Deck, Slide } from "../../../shared/types";
import { parseChart } from "../engine/charts";
import { parseColor } from "../engine/check";
import { parseEmbed } from "../engine/embeds";
import { boxOf, visibleBox } from "../engine/freeze";
import { assetData, fontsFor, picture } from "../engine/shot";
import { drawSlide, H, offscreen, settle, slideCss, W, type DrawOptions } from "../engine/slide";

export const readySlides = (deck: Deck) => deck.slides.filter((s) => s.state === "ready");
const fileName = (title: string, end: string) => `${title.replace(/[^\p{L}\p{N} _-]+/gu, "").trim().slice(0, 80) || "slides"}.${end}`;
const esc = (s: string) => s.replace(/[&<>"]/gu, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);
function save(blob: Blob, name: string): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

/** Opens the browser's print window with one slide to a page; "Save as PDF" is there on every system. */
export async function printPdf(deck: Deck, options: DrawOptions): Promise<void> {
  const box = document.createElement("div");
  box.id = "print";
  document.body.append(box);
  const sections = readySlides(deck).map((slide) => {
    const host = document.createElement("div");
    box.append(host);
    return drawSlide(host, deck, slide, options);
  });
  await Promise.all(sections.map(settle));
  const title = document.title;
  document.title = deck.title;
  const done = () => { box.remove(); document.title = title; };
  addEventListener("afterprint", done, { once: true });
  window.print();
}

const VIEWER = `const s=[...document.querySelectorAll(".page")],c=document.getElementById("n");let i=Math.max(0,(parseInt(location.hash.slice(1))||1)-1);
function go(n){i=Math.max(0,Math.min(s.length-1,n));s.forEach((p,k)=>p.hidden=k!==i);c.textContent=(i+1)+" / "+s.length;history.replaceState(null,"","#"+(i+1))}
function size(){const k=Math.min(innerWidth/${W},innerHeight/${H});document.documentElement.style.setProperty("--k",k)}
addEventListener("resize",size);size();go(i);
addEventListener("keydown",e=>{if(["ArrowRight","ArrowDown","PageDown"," "].includes(e.key))go(i+1);else if(["ArrowLeft","ArrowUp","PageUp"].includes(e.key))go(i-1);else if(e.key==="f")document.documentElement.requestFullscreen()});
addEventListener("click",e=>{if(!e.composedPath().some(x=>x.localName==="a"||x.localName==="iframe"))go(i+(e.clientX<innerWidth/3?-1:1))});`;

/** One HTML file with everything inside, for presenting without a connection. */
export async function saveHtml(deck: Deck, options: DrawOptions): Promise<void> {
  const fonts = new Set<string>();
  const pages: string[] = [];
  for (const slide of readySlides(deck)) {
    await offscreen(deck, slide, options, async (section) => {
      for (const face of (await fontsFor([section])).split(/\n(?=@font-face)/u)) fonts.add(face);
      await Promise.all([...section.querySelectorAll("img")].map(async (img) => img.setAttribute("src", await assetData(img.src))));
      for (const el of section.querySelectorAll<HTMLElement>('[data-piece="embed"]')) {
        const embed = parseEmbed(el.getAttribute("data-embed"));
        if (embed) el.innerHTML = `<iframe src="${esc(embed.url)}" title="${esc(embed.title)}" sandbox="allow-scripts allow-same-origin allow-presentation allow-popups" allow="fullscreen; encrypted-media" style="width:100%;height:100%;border:0"></iframe>`;
      }
      // Sources and editing records stay out of a file that will be passed around.
      for (const el of section.querySelectorAll("*")) for (const a of ["data-claim", "data-src", "data-quote", "data-check", "data-hand"]) el.removeAttribute(a);
      pages.push(`<div class="page" role="group" aria-label="${esc(slide.title)}" hidden><div class="host"><template shadowrootmode="open"><style>${slideCss(deck, slide)}</style>${section.outerHTML}</template></div></div>`);
    });
  }
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(deck.title)}</title><style>${[...fonts].join("\n")}
html,body{margin:0;height:100%;background:#000;overflow:hidden}.page{position:fixed;inset:0;display:grid;place-items:center}.page[hidden]{display:none}.host{flex:none;transform:scale(var(--k,1))}#n{position:fixed;right:12px;bottom:8px;font:14px system-ui;color:#fff;mix-blend-mode:difference}
@media print{@page{size:${W}px ${H}px;margin:0}html,body{overflow:visible;height:auto}.page,.page[hidden]{display:block;position:static;break-after:page}.host{transform:none}#n{display:none}}</style></head><body>${pages.join("\n")}<div id="n" aria-live="polite"></div><script>${VIEWER}</script></body></html>`;
  save(new Blob([html], { type: "text/html" }), fileName(deck.title, "html"));
}

const inch = (px: number) => px / 96;
const pt = (px: number) => Math.round(px * 0.75 * 10) / 10;
const hex = (value: string): { color: string; transparency: number } | null => {
  const c = parseColor(value);
  return c && c[3] > 0.01 ? { color: c.slice(0, 3).map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("").toUpperCase(), transparency: Math.round((1 - c[3]) * 100) } : null;
};
/** PowerPoint can't be given our fonts, and a missing one is replaced at random. So each becomes the closest font Office has. */
const NARROW = /^(Big Shoulders|Oswald|Barlow Condensed)$/u;
const SERIF = /^(Fraunces|Newsreader|Source Serif 4|Playfair Display|Literata|Instrument Serif|DM Serif Display|Spectral|Alegreya|IBM Plex Serif)$/u;
const face = (family: string) => {
  const name = family.split(",")[0]?.replace(/["']/gu, "").trim() ?? "";
  if (name === "Anton") return "Impact";
  if (name === "EB Garamond") return "Garamond";
  if (name === "Source Sans 3") return "Calibri";
  return NARROW.test(name) ? "Arial Narrow" : SERIF.test(name) ? "Georgia" : /Mono$/u.test(name) ? "Courier New" : "Arial";
};

/** PowerPoint with real text boxes, tables and charts. Diagrams and decorated shapes go in as pictures. */
export async function savePptx(deck: Deck, options: DrawOptions): Promise<void> {
  const { default: Pptx } = await import("pptxgenjs");
  const pptx = new Pptx();
  pptx.defineLayout({ name: "CAIL", width: inch(W), height: inch(H) });
  pptx.layout = "CAIL";
  pptx.title = deck.title;
  for (const slide of readySlides(deck)) await offscreen(deck, slide, options, (section) => pptxSlide(pptx, slide, section, slideCss(deck, slide)));
  save((await pptx.write({ outputType: "blob" })) as Blob, fileName(deck.title, "pptx"));
}

type Pptx = InstanceType<typeof import("pptxgenjs").default>;
type PSlide = ReturnType<Pptx["addSlide"]>;
type Run = { text: string; options: Record<string, unknown> };

async function pptxSlide(pptx: Pptx, slide: Slide, section: HTMLElement, css: string): Promise<void> {
  const out = pptx.addSlide();
  const back = getComputedStyle(section);
  const solid = hex(back.backgroundColor);
  out.background = { color: solid?.color ?? "FFFFFF" };
  const shot = async (piece: HTMLElement | SVGElement, pad = 12) => {
    const b = boxOf(piece, section);
    out.addImage({ data: await picture(section, css, { piece, scale: 2, type: "image/png" }), x: inch(b.left - pad), y: inch(b.top - pad), w: inch(b.width + pad * 2), h: inch(b.height + pad * 2), altText: piece.getAttribute("aria-label") ?? piece.textContent?.trim().slice(0, 300) ?? "" });
  };
  if (back.backgroundImage !== "none") {
    const keep = [...section.children];
    section.replaceChildren();
    out.addImage({ data: await picture(section, css, { scale: 1, type: "image/png" }), x: 0, y: 0, w: inch(W), h: inch(H) });
    section.replaceChildren(...keep);
  }
  for (const piece of [...section.children] as HTMLElement[]) {
    const kind = piece.dataset.piece;
    const b = boxOf(piece, section);
    const at = { x: inch(b.left), y: inch(b.top), w: inch(Math.max(1, b.width)), h: inch(Math.max(1, b.height)), ...(b.angle ? { rotate: (b.angle + 360) % 360 } : {}) };
    const s = getComputedStyle(piece);
    if (kind === "image" && piece instanceof HTMLImageElement) {
      const data = await assetData(piece.src).catch(() => null);
      if (!data) continue;
      const nw = piece.naturalWidth || b.width;
      const nh = piece.naturalHeight || b.height;
      const round = parseFloat(s.borderTopLeftRadius) >= 50 && s.borderTopLeftRadius.endsWith("%");
      if (s.objectFit === "contain") {
        const k = Math.min(b.width / nw, b.height / nh);
        out.addImage({ data, altText: piece.alt, x: inch(b.left + (b.width - nw * k) / 2), y: inch(b.top + (b.height - nh * k) / 2), w: inch(nw * k), h: inch(nh * k), rounding: round });
      } else if (s.objectFit === "cover") await shot(piece, 12);
      else out.addImage({ data, altText: piece.alt, ...at, rounding: round });
    } else if (kind === "chart") chart(pptx, out, piece, at);
    else if (kind === "embed") {
      const embed = parseEmbed(piece.getAttribute("data-embed"));
      if (embed) out.addText([{ text: `▶ ${embed.title || embed.url}`, options: { hyperlink: { url: embed.url } } }], { ...at, align: "center", valign: "middle", fill: { color: "E4E9F2" }, color: "171B26", fontSize: 18 });
    } else if (kind === "text") {
      const table = piece.querySelector("table") ?? (piece.localName === "table" ? (piece as unknown as HTMLTableElement) : null);
      if (table) addTable(out, table, at);
      else {
        panel(pptx, out, s, at, b);
        const list = runs(piece);
        if (list.length)
          out.addText(list as never, {
            ...at,
            // PowerPoint's letters can run wider, so text on one line gets room to stay on it.
            ...room(piece, at),
            margin: [s.paddingLeft, s.paddingRight, s.paddingBottom, s.paddingTop].map((v) => pt(parseFloat(v) || 0)) as [number, number, number, number],
            valign: s.display.includes("flex") ? (s.justifyContent === "center" ? "middle" : /end/u.test(s.justifyContent) ? "bottom" : "top") : "top",
            fit: "none",
            wrap: true,
          });
      }
    } else if (kind === "shape" && !piece.firstElementChild && s.backgroundImage === "none" && s.boxShadow === "none") panel(pptx, out, s, at, b);
    else await shot(piece);
  }
  if (slide.notes) out.addNotes(slide.notes);
}

function room(piece: HTMLElement, at: { x: number; w: number }): { x: number; w: number } {
  const range = document.createRange();
  range.selectNodeContents(piece);
  const tops = new Set([...range.getClientRects()].map((r) => Math.round(r.bottom / 8)));
  const more = tops.size <= 1 ? at.w * 0.15 : inch(6);
  const align = getComputedStyle(piece).textAlign;
  return { x: at.x - (align === "center" ? more / 2 : /right|end/u.test(align) ? more : 0), w: at.w + more };
}

function panel(pptx: Pptx, out: PSlide, s: CSSStyleDeclaration, at: Record<string, number>, b: { width: number; height: number }): void {
  if (!visibleBox(s)) return;
  const fill = hex(s.backgroundColor);
  const sides = ["top", "right", "bottom", "left"].map((side) => ({ w: s.getPropertyValue(`border-${side}-style`) === "none" ? 0 : parseFloat(s.getPropertyValue(`border-${side}-width`)), c: hex(s.getPropertyValue(`border-${side}-color`)) }));
  const all = sides.every((x) => x.w > 0);
  const radius = s.borderTopLeftRadius.endsWith("%") ? (parseFloat(s.borderTopLeftRadius) / 100) * Math.min(b.width, b.height) : parseFloat(s.borderTopLeftRadius) || 0;
  const kind = s.borderTopLeftRadius.startsWith("50%") ? pptx.ShapeType.ellipse : radius > 1 ? pptx.ShapeType.roundRect : pptx.ShapeType.rect;
  if (fill || all) out.addShape(kind, { ...at, ...(fill ? { fill } : {}), ...(all && sides[0]?.c ? { line: { color: sides[0].c.color, width: pt(sides[0].w) } } : {}), ...(radius > 1 ? { rectRadius: inch(Math.min(radius, Math.min(b.width, b.height) / 2)) } : {}) } as never);
  if (all) return;
  const { x = 0, y = 0, w = 0, h = 0 } = at;
  sides.forEach(({ w: t, c }, i) => {
    if (!t || !c) return;
    const d = inch(t);
    const box = i === 0 ? { x, y, w, h: d } : i === 1 ? { x: x + w - d, y, w: d, h } : i === 2 ? { x, y: y + h - d, w, h: d } : { x, y, w: d, h };
    out.addShape(pptx.ShapeType.rect, { ...box, fill: c });
  });
}

const BLOCK = /^(block|flex|grid|list-item|table|flow-root)/u;
function runs(piece: HTMLElement): Run[] {
  const out: Run[] = [];
  let para: Record<string, unknown> = {};
  const end = () => {
    const last = out.at(-1);
    if (last && !last.options.breakLine) last.options.breakLine = true;
  };
  const walk = (node: Node): void => {
    if (node.nodeType === 3) {
      const el = node.parentElement as HTMLElement;
      const s = getComputedStyle(el);
      let text = (node.textContent ?? "").replace(/[\t\n\r ]+/gu, " ");
      const first = !out.length || out.at(-1)?.options.breakLine === true;
      if (first) text = text.trimStart();
      if (!text) return;
      if (s.textTransform === "uppercase") text = text.toUpperCase();
      const size = parseFloat(s.fontSize);
      const line = parseFloat(s.lineHeight);
      const link = el.closest("a")?.getAttribute("href");
      const spacing = parseFloat(s.letterSpacing);
      out.push({ text, options: { fontFace: face(s.fontFamily), fontSize: pt(size), color: hex(s.color)?.color ?? "000000", bold: Number(s.fontWeight) >= 600, italic: s.fontStyle === "italic", align: s.textAlign === "center" ? "center" : /right|end/u.test(s.textAlign) ? "right" : s.textAlign === "justify" ? "justify" : "left", ...(s.textDecorationLine.includes("underline") ? { underline: { style: "sng" } } : {}), ...(s.verticalAlign === "super" ? { superscript: true } : s.verticalAlign === "sub" ? { subscript: true } : {}), ...(line > 0 ? { lineSpacing: pt(line) } : {}), ...(spacing ? { charSpacing: pt(spacing) } : {}), ...(link ? { hyperlink: { url: link } } : {}), ...(first ? para : {}) } });
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    if (node.localName === "br") return end();
    const s = getComputedStyle(node);
    // An empty element is a drawn marker or a rule: nothing to write.
    if (s.display === "none" || (node !== piece && !node.textContent?.trim())) return;
    // Things side by side in a row stay on one line, with a space where the gap was.
    const around = node.parentElement && node !== piece ? getComputedStyle(node.parentElement) : null;
    const inRow = around !== null && around.display.includes("flex") && around.flexDirection.startsWith("row") && node.localName !== "li";
    const block = node !== piece && !inRow && BLOCK.test(s.display);
    const last = out.at(-1);
    const gap = inRow || parseFloat(s.marginLeft) > 2 || (node.previousElementSibling && parseFloat(getComputedStyle(node.previousElementSibling).marginRight) > 2);
    if (node !== piece && !block && gap && last && !last.options.breakLine && node.textContent?.trim() && !/\s$/u.test(last.text)) last.text += " ";
    if (block) {
      end();
      const list = node.localName === "li" ? node.closest("ul, ol") : null;
      // A list with its own drawn markers has a list-style of none and room, or an empty element, at its start.
      const drawn = list && (parseFloat(s.paddingLeft) > 4 || (node.firstElementChild && !node.firstElementChild.textContent?.trim()) || getComputedStyle(node, "::before").content !== "none");
      para = list && (s.listStyleType !== "none" || drawn) ? { bullet: list.localName === "ol" ? { type: "number" } : true, paraSpaceAfter: pt(parseFloat(s.marginBottom) || 0) } : { paraSpaceAfter: pt(parseFloat(s.marginBottom) || 0) };
    }
    node.childNodes.forEach(walk);
    if (block) { end(); para = {}; }
  };
  walk(piece);
  const last = out.at(-1);
  if (last) delete last.options.breakLine;
  return out;
}

function addTable(out: PSlide, table: HTMLTableElement, at: Record<string, number>): void {
  const rows = [...table.rows].map((tr) =>
    [...tr.cells].map((td) => {
      const s = getComputedStyle(td);
      const fill = hex(s.backgroundColor) ?? hex(getComputedStyle(tr).backgroundColor);
      const edge = (side: string) => { const w = s.getPropertyValue(`border-${side}-style`) === "none" ? 0 : parseFloat(s.getPropertyValue(`border-${side}-width`)); const c = hex(s.getPropertyValue(`border-${side}-color`)); return w && c ? { type: "solid" as const, pt: pt(w), color: c.color } : { type: "none" as const }; };
      return { text: runs(td) as never, options: { ...(fill ? { fill: { color: fill.color } } : {}), colspan: td.colSpan, rowspan: td.rowSpan, margin: 0.06, border: [edge("top"), edge("right"), edge("bottom"), edge("left")] as never, valign: "middle" as const } };
    }),
  );
  const first = [...(table.rows[0]?.cells ?? [])];
  const k = table.getBoundingClientRect().width || 1;
  const colW = first.flatMap((c) => Array.from({ length: c.colSpan }, () => ((c.getBoundingClientRect().width / k) * (at.w ?? 1)) / c.colSpan));
  if (rows.length) out.addTable(rows, { x: at.x ?? 0, y: at.y ?? 0, w: at.w ?? 1, colW, rowH: [...table.rows].map((r) => inch(r.getBoundingClientRect().height)) });
}

function chart(pptx: Pptx, out: PSlide, piece: HTMLElement, at: Record<string, number>): void {
  const data = parseChart(piece.getAttribute("data-chart"));
  if (!data) return;
  const probe = document.createElement("i");
  piece.append(probe);
  const color = (name: string) => { probe.style.color = `var(${name})`; return hex(getComputedStyle(probe).color)?.color ?? "444444"; };
  const ink = color("--ink");
  const palette = ["--accent", "--accent-2", "--muted", "--ink"].map(color);
  const font = face(getComputedStyle(piece).fontFamily);
  probe.remove();
  const round = data.type === "pie" || data.type === "donut";
  const one = !round && data.series.length === 1;
  const values = one && data.labels.length <= 12;
  const colors = one && /bar/u.test(data.type) && data.highlight !== undefined ? data.labels.map((_, i) => (i === data.highlight ? palette[0] : palette[2])) : one ? palette.slice(0, 1) : palette;
  const unit = (data.unit ?? "").replace(/["\\]/gu, "");
  const format = /^[$€£]/u.test(unit) ? `"${unit}"#,##0.##` : `#,##0.##"${unit && !/^[%°]/u.test(unit) ? " " : ""}${unit.trim()}"`;
  const type = { bar: pptx.ChartType.bar, hbar: pptx.ChartType.bar, line: pptx.ChartType.line, area: pptx.ChartType.area, pie: pptx.ChartType.pie, donut: pptx.ChartType.doughnut }[data.type];
  out.addChart(type as never, (round ? data.series.slice(0, 1) : data.series).map((s) => ({ name: s.name || "Values", labels: data.labels, values: s.values })), {
    ...at,
    ...(data.type === "hbar" ? { barDir: "bar", catAxisOrientation: "maxMin" } : {}),
    chartColors: colors, showLegend: round || data.series.length > 1, legendPos: round ? "r" : "t", legendColor: ink, legendFontFace: font, legendFontSize: 14,
    catAxisLabelColor: ink, valAxisLabelColor: ink, catAxisLabelFontFace: font, valAxisLabelFontFace: font, catAxisLabelFontSize: 14, valAxisLabelFontSize: 14,
    showValue: values, valAxisHidden: values, dataLabelColor: round ? "FFFFFF" : ink, dataLabelFontSize: 14, dataLabelFontFace: font,
    ...(unit ? { dataLabelFormatCode: format, valAxisLabelFormatCode: format } : {}),
    valGridLine: { style: "none" }, altText: piece.querySelector("svg")?.getAttribute("aria-label") ?? "Chart",
  } as never);
}
