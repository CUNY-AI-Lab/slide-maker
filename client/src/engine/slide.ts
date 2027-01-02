// Draws a slide into a shadow root. The stored HTML holds no image addresses, no drawn charts and no
// frames: those are added here, each time, from the deck's own data.
import type { Asset } from "../../../shared/types";
import { chartSvg, parseChart } from "./charts";
import { cleanCss, cleanFragment, varsRule } from "./clean";
import { parseEmbed } from "./embeds";

export const W = 1280;
export const H = 720;
export interface Look { css: string; vars: Record<string, string> }
export interface DrawnSlide { html: string; css: string; bg: string }
export interface DrawOptions { assets: Asset[]; assetUrl: (id: string) => string; editing?: boolean }

export const DEFAULT_VARS: Record<string, string> = { "--bg": "#ffffff", "--ink": "#1b1f27", "--accent": "#1746a2", "--accent-2": "#b4501e", "--muted": "#5a6372", "--panel": "#eef1f6", "--font-head": '"Bricolage Grotesque", sans-serif', "--font-body": '"Source Sans 3", sans-serif' };

const BASE = `:host{all:initial;display:block;width:${W}px;height:${H}px;contain:strict;text-size-adjust:none}
.slide{position:relative;box-sizing:border-box;width:${W}px;height:${H}px;overflow:hidden;background:var(--bg);color:var(--ink);font-family:var(--font-body);font-size:24px;line-height:1.35;font-synthesis:none}
.slide *{box-sizing:border-box}
.slide h1,.slide h2,.slide h3,.slide h4,.slide p,.slide ul,.slide ol,.slide figure,.slide blockquote{margin:0}
.slide h1,.slide h2,.slide h3{font-family:var(--font-head)}
.slide a{color:inherit}
.slide img{object-fit:contain}
.slide table{border-collapse:collapse}
.slide td,.slide th{padding:8px 14px;border-bottom:1px solid var(--muted);text-align:left;vertical-align:top}
.slide .notes{display:none}`;
// After the deck's own rules: what keeps a slide a slide.
const LAST = `.slide{position:relative!important;width:${W}px!important;height:${H}px!important;min-height:0!important;max-width:none!important;overflow:hidden!important;margin:0!important;transform:none!important}
.slide,.slide *{animation:none!important;transition:none!important}
.slot{display:flex;align-items:center;justify-content:center;text-align:center;width:100%;height:100%;padding:16px;font:600 20px/1.3 var(--font-body);color:var(--ink);background:var(--panel);border:2px dashed var(--muted)}`;
const EDIT = `[data-piece]{cursor:default}[data-claim][data-check="check"]{text-decoration:underline wavy #c2410c 2px;text-underline-offset:5px}[data-claim][data-check="source"]{text-decoration:underline dotted #15803d 2px;text-underline-offset:5px}[contenteditable]{outline:none;cursor:text}`;

/** The whole stylesheet of one slide, in order. */
export const slideCss = (look: Look, slide: { css: string }, editing = false) => [BASE, cleanCss(look.css), varsRule({ ...DEFAULT_VARS, ...look.vars }), cleanCss(slide.css), LAST, editing ? EDIT : ""].join("\n");

const px = (v: string) => (v.endsWith("px") ? parseFloat(v) : 0);

/** Fills in images, charts and embed stills inside a section that is already in the page. */
export function furnish(section: HTMLElement, { assets, assetUrl, editing }: DrawOptions): void {
  for (const img of section.querySelectorAll<HTMLImageElement>("img")) {
    const asset = assets.find((a) => a.id === img.dataset.asset);
    if (!asset) {
      if (editing) img.replaceWith(slot(img, "This image is missing"));
      else img.remove();
      continue;
    }
    img.src = assetUrl(asset.id);
    img.draggable = false;
    if (!img.alt && asset.alt) img.alt = asset.alt;
  }
  for (const el of section.querySelectorAll<HTMLElement>('[data-piece="chart"]')) {
    const data = parseChart(el.getAttribute("data-chart"));
    const w = px(el.style.width) || el.clientWidth || 600;
    const h = px(el.style.height) || el.clientHeight || 340;
    if (!px(el.style.height) && el.clientHeight < 80) el.style.height = `${h}px`;
    if (data) el.innerHTML = chartSvg(data, w, h);
    else el.replaceChildren(editing ? slotBox("This chart has no numbers yet") : "");
  }
  for (const el of section.querySelectorAll<HTMLElement>('[data-piece="image"][data-wanted]:not(img)')) {
    if (editing) el.replaceChildren(slotBox(`Add an image: ${el.dataset.wanted}`));
    else el.remove();
  }
  for (const el of section.querySelectorAll<HTMLElement>('[data-piece="embed"]')) {
    const embed = parseEmbed(el.getAttribute("data-embed"));
    const box = slotBox(embed ? `▶ ${embed.title || new URL(embed.url).hostname}` : "This embed has no address");
    box.style.borderStyle = "solid";
    el.replaceChildren(box);
  }
}
function slotBox(text: string): HTMLElement {
  const box = document.createElement("div");
  box.className = "slot";
  box.textContent = text;
  return box;
}
function slot(from: HTMLElement, text: string): HTMLElement {
  const el = document.createElement("div");
  for (const name of ["style", "data-id", "data-piece", "data-asset", "data-hand", "class"]) if (from.hasAttribute(name)) el.setAttribute(name, from.getAttribute(name) as string);
  el.append(slotBox(text));
  return el;
}

/** Draws into `host` (its shadow root is created once) and returns the slide's section. */
export function drawSlide(host: HTMLElement, look: Look, slide: DrawnSlide, options: DrawOptions): HTMLElement {
  const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = slideCss(look, slide, options.editing);
  const section = document.createElement("section");
  section.className = "slide";
  if (slide.bg) section.setAttribute("style", cleanCss(slide.bg).replace(/[{}]/gu, ""));
  section.append(cleanFragment(slide.html));
  root.replaceChildren(style, section);
  furnish(section, options);
  return section;
}

/** Runs `work` with the slide laid out off-screen at full size, after its fonts and images are in. */
export async function offscreen<T>(look: Look, slide: DrawnSlide, options: DrawOptions, work: (section: HTMLElement) => T | Promise<T>): Promise<T> {
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = `position:fixed;left:-${W * 3}px;top:0;width:${W}px;height:${H}px;pointer-events:none`;
  document.body.append(host);
  try {
    const section = drawSlide(host, look, slide, options);
    await settle(section);
    return await work(section);
  } finally {
    host.remove();
  }
}
export async function settle(section: HTMLElement): Promise<void> {
  const fonts = new Set<string>();
  for (const el of [section, ...section.querySelectorAll<HTMLElement>("*")]) {
    const s = getComputedStyle(el);
    fonts.add(`${s.fontStyle} ${s.fontWeight} 24px ${s.fontFamily}`);
  }
  const wait = Promise.all([
    ...[...fonts].map((f) => document.fonts?.load(f).catch(() => undefined)),
    ...[...section.querySelectorAll("img")].map((img) => (img.complete ? undefined : img.decode().catch(() => undefined))),
  ]);
  await Promise.race([wait, new Promise((r) => setTimeout(r, 6000))]);
}
