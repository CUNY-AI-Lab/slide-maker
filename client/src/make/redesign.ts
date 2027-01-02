// Redesigning a person's own slides. The words, numbers, pictures and tables are theirs, so what the
// model returns is compared with the original here, and anything lost or added is reported.
import type { Slide } from "../../../shared/types";
import { parseChart } from "../engine/charts";
import { parseLook, parseSection } from "../engine/parse";
import { DEFAULT_VARS } from "../engine/slide";
import type { DeckStore } from "../store";
import { ask, isQuota } from "./model";
import { finish, imageParts } from "./pipeline";
import type { ModelChoice } from "../../../shared/types";

// An inert document: nothing in a model's answer may load or run while it is read.
const inert = document.implementation.createHTMLDocument("");
const box = (html: string) => {
  const el = inert.createElement("div");
  el.innerHTML = html.replace(/<(br|\/p|\/li|\/td|\/th|\/div|\/h\d|\/text|\/tspan)\b[^>]*>/giu, " $&");
  return el;
};
const words = (html: string) => {
  const el = box(html);
  el.querySelectorAll('[data-piece="chart"], [data-piece="embed"]').forEach((e) => e.replaceChildren());
  return (el.textContent ?? "").normalize("NFKC").toLowerCase().replace(/[‘’]/gu, "'").match(/[\p{L}\p{N}]+(?:[.,'’:/-][\p{L}\p{N}]+)*[%]?/gu) ?? [];
};
const count = (list: string[]) => list.reduce((m, w) => m.set(w, (m.get(w) ?? 0) + 1), new Map<string, number>());
const ids = (html: string, name: string) => [...box(html).querySelectorAll(`[${name}]`)].map((e) => e.getAttribute(name) as string);

/** What `after` lost or added compared with `before`, in words. Empty means everything is there. */
export function compareSlides(before: string, after: string): string[] {
  const a = count(words(before));
  const b = count(words(after));
  const diff = (x: Map<string, number>, y: Map<string, number>) => [...x].flatMap(([w, n]) => ((y.get(w) ?? 0) < n ? [w] : []));
  const out: string[] = [];
  const lost = diff(a, b);
  const added = diff(b, a);
  if (lost.length) out.push(`Words missing: ${lost.slice(0, 20).join(", ")}${lost.length > 20 ? "…" : ""}`);
  if (added.length) out.push(`Words added: ${added.slice(0, 20).join(", ")}${added.length > 20 ? "…" : ""}`);
  const gone = (name: string) => { const now = ids(after, name); return [...new Set(ids(before, name))].filter((v) => !now.includes(v)).length; };
  for (const [name, what] of [["data-asset", "image"], ["data-chart", "chart"], ["data-embed", "embed"]] as const) {
    const n = gone(name);
    if (n) out.push(`${n} ${what}${n > 1 ? "s" : ""} missing`);
  }
  return out;
}

export interface Redesign { slide: Slide; problems: string[] }

export async function redesignSlide(store: DeckStore, model: ModelChoice, slide: Slide, signal: AbortSignal, wish = ""): Promise<Redesign> {
  const { deck } = store;
  const options = store.drawOptions(true);
  const original = box(slide.html);
  const charts = new Map<string, string>();
  const embeds = [...original.querySelectorAll<HTMLElement>('[data-piece="embed"]')].map((e) => e.outerHTML);
  const parts: string[] = [];
  const assetIds = new Set<string>();
  for (const el of original.querySelectorAll<HTMLElement>(":scope > [data-piece]")) {
    const kind = el.dataset.piece;
    if (kind === "chart") {
      const key = `C${charts.size + 1}`;
      charts.set(key, el.getAttribute("data-chart") ?? "");
      const d = parseChart(el.getAttribute("data-chart"));
      parts.push(`<chart id="${key}">${d ? `${d.type}; labels: ${d.labels.join(", ")}; ${d.series.map((s) => `${s.name}: ${s.values.join(", ")}`).join("; ")}` : ""}</chart>`);
    } else if (el.dataset.asset) {
      assetIds.add(el.dataset.asset);
      const asset = deck.assets.find((a) => a.id === el.dataset.asset);
      parts.push(`<image id="${el.dataset.asset}" size="${asset?.width}x${asset?.height}" alt="${el.getAttribute("alt") ?? ""}"/>`);
    } else if (kind === "text" || el.textContent?.trim()) {
      const table = el.querySelector("table");
      if (table) parts.push(`<table>${[...table.rows].map((r) => `<tr>${[...r.cells].map((c) => `<${c.localName}>${c.textContent?.trim()}</${c.localName}>`).join("")}</tr>`).join("")}</table>`);
      else parts.push(`<text>${[...el.querySelectorAll("p, li")].map((p) => (p.localName === "li" ? `- ${p.textContent}` : p.textContent)).filter((t) => t?.trim()).join("\n") || el.textContent}</text>`);
    }
  }
  const look = deck.css ? `<stylesheet>\n${deck.css}\n</stylesheet>\nProperties: ${Object.entries(deck.vars).map(([k, v]) => `${k}:${v}`).join("; ")}` : `There is no stylesheet. Use these properties: ${Object.entries({ ...DEFAULT_VARS, ...deck.vars }).map(([k, v]) => `${k}:${v}`).join("; ")}`;
  const shot = model.images ? (await finish(deck, slide, options, [])).shot : null;
  const images = model.images ? await imageParts(deck.assets.filter((a) => assetIds.has(a.id)), options.assetUrl) : [];

  const attempt = async (note: string): Promise<Redesign> => {
    const text = `${look}\n\n<contents title="${slide.title}">\n${parts.join("\n")}\n</contents>${wish ? `\n\nThe person also asks: ${wish}` : ""}${note}`;
    const answer = await ask("redesign", model.id, [{ type: "text", text }, ...(shot ? [{ type: "text" as const, text: "The original slide:" }, { type: "image_url" as const, image_url: { url: shot } }] : []), ...images], signal);
    store.addSpend(answer.cost);
    const raw = parseSection(answer.text);
    if (!raw) throw new Error("The model did not return a slide. Try again.");
    const next = box("");
    next.innerHTML = raw.html;
    for (const el of next.querySelectorAll("[data-ref]")) {
      const data = charts.get(el.getAttribute("data-ref") ?? "");
      if (data) el.setAttribute("data-chart", data);
      el.removeAttribute("data-ref");
    }
    // The model may not write numbers of its own into a chart.
    for (const el of next.querySelectorAll("[data-chart]")) if (![...charts.values()].includes(el.getAttribute("data-chart") ?? "")) el.remove();
    next.querySelectorAll('[data-piece="embed"]').forEach((e) => e.remove());
    const done = await finish(deck, { ...raw, html: next.innerHTML + embeds.join("") }, options, []);
    return { slide: { ...slide, html: done.html, css: done.css, bg: done.bg, flags: done.flags, deleted: [] }, problems: compareSlides(slide.html, done.html) };
  };
  const first = await attempt("");
  if (!first.problems.length && first.slide.flags.length < 2) return first;
  try {
    const second = await attempt(`\n\nAn earlier try had these faults, avoid them: ${[...first.problems, ...first.slide.flags].join(" ")}`);
    const score = (r: Redesign) => r.problems.length * 10 + r.slide.flags.length;
    return score(second) <= score(first) ? second : first;
  } catch (error) {
    if (isQuota(error) || signal.aborted) throw error;
    return first;
  }
}

/** A new look for an imported deck, made from its own words, so that redesigned slides belong together. */
export async function redesignLook(store: DeckStore, model: ModelChoice, signal: AbortSignal, wish = ""): Promise<{ css: string; vars: Record<string, string> }> {
  const { deck } = store;
  const text = deck.slides.map((s, i) => `${i + 1}. ${s.title}\n   ${box(s.html).textContent?.replace(/\s+/gu, " ").trim().slice(0, 400)}`).join("\n");
  const answer = await ask("first", model.id, `<request>\nRedesign my existing presentation "${deck.title}". Keep its language.${wish ? ` ${wish}` : ""} Its present colors are ${deck.vars["--accent"]} and ${deck.vars["--accent-2"]} on ${deck.vars["--bg"]}; keep them if they are an institution's colors, otherwise choose better ones.\n</request>\n\n<outline>\n${text}\n</outline>\n\nDesign the look, and slide 1.`, signal);
  store.addSpend(answer.cost);
  const look = parseLook(answer.text);
  if (!look) throw new Error("The model did not return a design. Try again.");
  return { css: look.css, vars: { ...DEFAULT_VARS, ...look.vars } };
}
