// Making a deck: outline, then the look with the first slide, then the other slides a few at a time,
// each laid out, frozen, checked, pictured and repaired. Every finished slide is saved on its own.
import type { Asset, ContentPart, Deck, ModelChoice, Slide, Source } from "../../../shared/types";
import { api } from "../api";
import { cleanFragment } from "../engine/clean";
import { checkSlide } from "../engine/check";
import { verifyClaims } from "../engine/facts";
import { freeze, storedHtml } from "../engine/freeze";
import { mergeSlide } from "../engine/merge";
import { parseJson, parseLook, parseSection, type RawSlide } from "../engine/parse";
import { assetData, picture } from "../engine/shot";
import { DEFAULT_VARS, offscreen, slideCss, type DrawOptions, type Look } from "../engine/slide";
import { blankSlide, type DeckStore } from "../store";
import { ask, isQuota } from "./model";

const AT_ONCE = 4;
const MAX_MATERIAL = 240_000;

/** Sources and images as the model sees them. Long material is cut evenly, and says so. */
export function material(sources: Source[], assets: Asset[]): string {
  const total = sources.reduce((n, s) => n + s.text.length, 0);
  const share = total > MAX_MATERIAL ? MAX_MATERIAL / total : 1;
  const parts = sources.map((s) => `<source id="${s.id}" name="${s.name.replace(/"/gu, "'")}"${s.url ? ` url="${s.url}"` : ""}>\n${share < 1 ? `${s.text.slice(0, Math.floor(s.text.length * share))}\n[cut here]` : s.text}\n</source>`);
  if (assets.length) parts.push(`<images>\n${assets.map((a) => `${a.id}: ${a.width}x${a.height}${a.alt ? `, ${a.alt}` : a.name ? `, file "${a.name}"` : ""}`).join("\n")}\n</images>`);
  return parts.join("\n\n");
}

/** Small copies of the images, so the model can see what it is placing. */
export async function imageParts(assets: Asset[], url: (id: string) => string, max = 8): Promise<ContentPart[]> {
  const parts: ContentPart[] = [];
  for (const asset of assets.slice(0, max)) {
    try {
      const image = new Image();
      image.src = await assetData(url(asset.id));
      await image.decode();
      const k = Math.min(1, 640 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * k));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * k));
      canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
      parts.push({ type: "text", text: `Image ${asset.id}:` }, { type: "image_url", image_url: { url: canvas.toDataURL("image/jpeg", 0.75) } });
    } catch {
      // An image that will not open is still offered by name.
    }
  }
  return parts;
}

export interface Outline { title: string; questions: string[]; slides: Array<{ title: string; plan: string }> }
export async function makeOutline(model: string, brief: string, sources: Source[], assets: Asset[], signal: AbortSignal, onText?: (t: string) => void): Promise<Outline & { cost: number }> {
  const { text, cost } = await ask("outline", model, `<request>\n${brief}\n</request>\n\n${material(sources, assets) || "There is no other material."}`, signal, onText);
  const raw = parseJson<Partial<Outline>>(text);
  const slides = (raw.slides ?? []).filter((s) => s?.title).map((s) => ({ title: String(s.title), plan: String(s.plan ?? "") }));
  const questions = (raw.questions ?? []).map(String).slice(0, 2);
  if (!slides.length && !questions.length) throw new Error("The model did not return an outline. Try again.");
  return { title: String(raw.title || slides[0]?.title || "Untitled deck").slice(0, 200), questions, slides, cost };
}

/** With only a topic, looks the subject up first, so facts have somewhere to come from. */
export async function research(brief: string, signal: AbortSignal): Promise<Source[]> {
  const query = brief.replace(/\s+/gu, " ").slice(0, 190);
  const { results } = await api.post<{ results: Array<{ url: string; title: string; text: string }> }>("/search", { query }, { signal });
  return results.map((r, i) => ({ id: `W${i + 1}`, name: r.title, kind: "web" as const, url: r.url, text: r.text }));
}

/** Rough cost in dollars, from what test decks used: see docs/eval. */
export function estimate(model: ModelChoice | undefined, slides: number, sourceChars: number): number {
  if (!model) return 0;
  const input = 9_000 + Math.min(sourceChars, MAX_MATERIAL) / 4;
  return ((slides * 2.2 * input) * model.inPrice + (slides * 11_000 + 6_000) * model.outPrice) / 1e6;
}

const outlineText = (slides: Slide[]) => slides.map((s, i) => `${i + 1}. ${s.title}\n   ${s.plan}`).join("\n");
const lookText = (deck: Deck, first: Slide | undefined) => `<stylesheet>\n${deck.css}\n:root{${Object.entries(deck.vars).map(([k, v]) => `${k}:${v}`).join(";")}}\n</stylesheet>\n${first ? `<first-slide>\n<section class="slide" style="${first.bg}">${first.html}</section>\n</first-slide>` : ""}`;

export interface Finished { html: string; css: string; bg: string; flags: string[]; shot: string | null }

/** Lays out, merges with what the person did, freezes, checks and pictures one slide. */
export async function finish(look: Look, raw: Pick<RawSlide, "html" | "css" | "bg">, options: DrawOptions, sources: Source[], merge?: { old: Slide; target?: string | undefined }, shoot = true): Promise<Finished> {
  const names = Object.keys({ ...DEFAULT_VARS, ...look.vars });
  return offscreen(look, raw, { ...options, editing: true }, async (section) => {
    freeze(section, names);
    if (merge) {
      const old = document.createElement("section");
      old.append(cleanFragment(merge.old.html));
      mergeSlide(old, section, { target: merge.target, deleted: merge.old.deleted });
    }
    verifyClaims(section, sources);
    // Pieces kept from the old slide still need its rules.
    const css = merge && !raw.css.includes(merge.old.css) ? `${merge.old.css}\n${raw.css}` : raw.css;
    const drawn = { html: storedHtml(section), css, bg: raw.bg };
    return offscreen(look, drawn, { ...options, editing: true }, async (again) => ({ ...drawn, flags: checkSlide(again), shot: shoot ? await picture(again, slideCss(look, drawn), { scale: 0.8 }).catch(() => null) : null }));
  });
}

export class Maker {
  readonly abort = new AbortController();
  constructor(private store: DeckStore, private model: ModelChoice) {}
  private get deck() { return this.store.deck; }
  private get options() { return this.store.drawOptions(true); }

  private async call(...args: Parameters<typeof ask>) {
    const answer = await ask(...args);
    this.store.addSpend(answer.cost);
    return answer.text;
  }

  /** Makes every slide that is not ready. Stopping, or running out of allowance, keeps what is done. */
  async run(): Promise<void> {
    const { signal } = this.abort;
    try {
      // A slide left "making" by a closed tab starts again.
      const todo = () => this.deck.slides.filter((s) => s.state !== "ready" && !this.store.busy[s.id]);
      if (!this.deck.css && todo()[0]) await this.first(todo()[0] as Slide);
      const queue = todo();
      let stop: unknown = null;
      await Promise.all(
        Array.from({ length: AT_ONCE }, async () => {
          for (let next = queue.shift(); next && !stop && !signal.aborted; next = queue.shift()) {
            try {
              await this.one(next);
            } catch (error) {
              if (isQuota(error) || signal.aborted) stop = error;
            }
          }
        }),
      );
      if (stop && !signal.aborted) throw stop;
    } finally {
      for (const s of this.deck.slides) if (s.state === "making") this.store.patchSlide(s.id, { state: s.html ? "ready" : "planned" }, null);
      await this.store.flush();
    }
  }

  private async work(slide: Slide, job: () => Promise<void>): Promise<void> {
    this.store.setBusy(slide.id, "Designing");
    this.store.patchSlide(slide.id, { state: "making" }, null);
    try {
      await job();
    } catch (error) {
      if (!this.abort.signal.aborted) this.store.patchSlide(slide.id, { state: isQuota(error) ? "planned" : "failed" }, null);
      throw error;
    } finally {
      this.store.setBusy(slide.id, null);
    }
  }

  private async first(slide: Slide): Promise<void> {
    await this.work(slide, async () => {
      const { brief, sources, assets, slides } = this.deck;
      const text = `<request>\n${brief}\n</request>\n\n${material(sources, assets)}\n\n<outline title="${this.deck.title}">\n${outlineText(slides)}\n</outline>\n\nDesign the look, and slide ${slides.indexOf(slide) + 1}.`;
      const answer = await this.call("first", this.model.id, this.model.images && assets.length ? [{ type: "text", text }, ...(await imageParts(assets, this.options.assetUrl))] : text, this.abort.signal);
      const look = parseLook(answer);
      const raw = parseSection(answer);
      if (!look || !raw) throw new Error("The model did not return a slide. Try again.");
      this.store.change((d) => ({ ...d, css: `${look.css}${look.note ? `\n/* ${look.note.replace(/\*\//gu, "")} */` : ""}`, vars: { ...DEFAULT_VARS, ...look.vars } }), null);
      await this.accept(slide.id, raw);
    });
  }

  private async one(slide: Slide): Promise<void> {
    await this.work(slide, async () => {
      const { brief, sources, assets, slides } = this.deck;
      const n = slides.findIndex((s) => s.id === slide.id) + 1;
      const sample = slides.find((s) => s.state === "ready" && s.html);
      const text = `<request>\n${brief}\n</request>\n\n${material(sources, assets)}\n\n${lookText(this.deck, sample)}\n\n<outline title="${this.deck.title}">\n${outlineText(slides)}\n</outline>\n\nMake slide ${n}: ${slide.title}\n${slide.plan}`;
      const raw = parseSection(await this.call("slide", this.model.id, this.model.images && assets.length ? [{ type: "text", text }, ...(await imageParts(assets, this.options.assetUrl))] : text, this.abort.signal));
      if (!raw) throw new Error("The model did not return a slide. Try again.");
      await this.accept(slide.id, raw);
    });
  }

  /** Shows a slide as soon as it is laid out, then checks it with its picture and repairs it, at most twice. */
  private async accept(id: string, raw: RawSlide): Promise<void> {
    let done = await finish(this.deck, raw, this.options, this.deck.sources);
    this.store.patchSlide(id, (s) => ({ html: done.html, css: done.css, bg: done.bg, flags: done.flags, notes: s.notes || raw.notes, title: s.title || raw.title, state: "ready" }), null);
    for (let round = 0; round < 2 && (round === 0 || done.flags.length); round++) {
      const slide = this.store.slide(id);
      if (!slide || this.abort.signal.aborted) return;
      this.store.setBusy(id, "Checking");
      const better = await this.repair(slide, done).catch((error: unknown) => {
        if (isQuota(error)) throw error;
        return null;
      });
      const now = this.store.slide(id);
      if (!better || !now) break;
      // The person may have edited this slide meanwhile: their version is what the repair is merged into.
      done = await finish(this.deck, better, this.options, this.deck.sources, { old: now });
      if (done.flags.length > slide.flags.length) break;
      this.store.patchSlide(id, { html: done.html, css: done.css, bg: done.bg, flags: done.flags }, null);
    }
  }

  private async repair(slide: Slide, done: Finished): Promise<RawSlide | null> {
    const text = `${lookText(this.deck, undefined)}\n\n<slide>\n<style>${slide.css}</style>\n<section class="slide" style="${slide.bg}">${slide.html}</section>\n</slide>\n\nMeasured faults:\n${done.flags.join("\n") || "none"}`;
    const answer = await this.call("fix", this.model.id, done.shot && this.model.images ? [{ type: "text", text }, { type: "image_url", image_url: { url: done.shot } }] : text, this.abort.signal);
    return parseSection(answer);
  }

  /** A change the person asked for, on one slide or one piece of it. Returns the new slide without storing it. */
  async edit(slideId: string, request: string, target?: string): Promise<Slide> {
    const slide = this.store.slide(slideId) as Slide;
    this.store.setBusy(slideId, "Changing");
    try {
      const { sources, assets } = this.deck;
      const text = `${material(sources, assets)}\n\n${lookText(this.deck, undefined)}\n\n<slide title="${slide.title}">\n<style>${slide.css}</style>\n<section class="slide" style="${slide.bg}">${slide.html}</section>\n</slide>\n\n${target ? `The request is about the piece with data-id="${target}". Change only that piece.\n` : ""}<request>\n${request}\n</request>`;
      const shot = this.model.images ? (await finish(this.deck, slide, this.options, sources)).shot : null;
      const raw = parseSection(await this.call("edit", this.model.id, shot ? [{ type: "text", text }, { type: "image_url", image_url: { url: shot } }] : text, this.abort.signal));
      if (!raw) throw new Error("The model did not return a slide. Try again.");
      const now = this.store.slide(slideId);
      if (!now) throw new Error("This slide was deleted.");
      let done = await finish(this.deck, raw, this.options, sources, { old: now, target });
      if (done.flags.length > now.flags.length && !target) {
        const better = await this.repair({ ...now, ...done }, done).catch(() => null);
        if (better) {
          const again = await finish(this.deck, better, this.options, sources, { old: this.store.slide(slideId) ?? now });
          if (again.flags.length <= done.flags.length) done = again;
        }
      }
      return { ...(this.store.slide(slideId) ?? now), html: done.html, css: done.css, bg: target ? now.bg : done.bg, flags: done.flags };
    } finally {
      this.store.setBusy(slideId, null);
    }
  }

  /** What a deck-wide request would change. Nothing is stored: the person accepts slide by slide. */
  async planDeck(request: string): Promise<{ vars: Record<string, string>; slides: Array<{ id: string; ask: string }>; say: string }> {
    const words = (html: string) => new DOMParser().parseFromString(html.replace(/<\/(h\d|p|li|div|text)>/gu, " | "), "text/html").body.textContent?.replace(/\s+/gu, " ").trim() ?? "";
    const text = `<properties>${Object.entries(this.deck.vars).map(([k, v]) => `${k}: ${v}`).join("; ")}</properties>\n<slides>\n${this.deck.slides.filter((s) => s.state === "ready").map((s, i) => `<slide id="${s.id}" n="${i + 1}" title="${s.title}">${words(s.html)}</slide>`).join("\n")}\n</slides>\n<request>\n${request}\n</request>`;
    const plan = parseJson<{ vars?: Record<string, string>; slides?: Array<{ id: string; ask: string }>; say?: string }>(await this.call("deck", this.model.id, text, this.abort.signal));
    return { vars: plan.vars ?? {}, slides: (plan.slides ?? []).filter((s) => this.store.slide(s.id) && s.ask), say: plan.say ?? "" };
  }
}

export const plannedSlides = (outline: Outline["slides"]): Slide[] => outline.map((s) => blankSlide({ title: s.title, plan: s.plan, state: "planned" }));
