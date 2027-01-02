// Making a deck: outline, then the look with the first slide, then the other slides a few at a time,
// each laid out, frozen, checked, pictured and repaired. Every finished slide is saved on its own.
import type { Asset, ContentPart, Deck, ModelChoice, ModelTask, Slide, Source } from "../../../shared/types";
import { api, messageOf } from "../api";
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

  private async call(task: ModelTask, input: string | ContentPart[], signal = this.abort.signal) {
    const answer = await ask(task, this.model.id, input, signal);
    signal.throwIfAborted();
    this.store.addSpend(answer.cost);
    return answer.text;
  }

  /** The first failure stops the queue and all in-flight work. Only Stop cancels the caller's signal. */
  async run(): Promise<void> {
    const failure = new AbortController();
    const signal = AbortSignal.any([this.abort.signal, failure.signal]);
    if (signal.aborted) return;
    // Image decoding and layout can outlive a request. Release the UI immediately, and
    // guard writes below so a late result cannot change a slide after Stop or a retry.
    const stopped = new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
    const make = async (id: string, first = false) => {
      const slide = this.store.slide(id);
      if (!slide || signal.aborted || this.store.busy[id] || slide.state === "ready") return;
      this.store.setBusy(id, "Designing");
      this.store.patchSlide(id, { state: "making" }, null);
      try {
        await Promise.race([this.design(slide, first, signal), stopped]);
      } catch (error) {
        if (!signal.aborted && this.store.slide(id)) {
          const number = this.deck.slides.findIndex((s) => s.id === id) + 1;
          const checking = this.store.slide(id)?.state === "ready";
          const action = checking ? "Could not check" : "Could not make";
          failure.abort(isQuota(error) ? error : new Error(`${action} slide ${number}. ${messageOf(error)}`, { cause: error }));
          if (!checking && !isQuota(error)) this.store.patchSlide(id, { state: "failed" }, null);
        }
      } finally {
        // Stop, quota and cancelled siblings revert only unfinished work. A failure
        // during a final check must never send the finished slide back to the queue.
        if (this.store.slide(id)?.state === "making") this.store.patchSlide(id, { state: slide.state }, null);
        this.store.setBusy(id, null);
      }
    };
    try {
      // A closed tab can leave an interrupted job, or a completed slide from an older
      // version marked unfinished when its check ran out of allowance.
      for (const s of this.deck.slides) {
        if (!this.store.busy[s.id] && s.state !== "ready" && (s.html || s.state === "making"))
          this.store.patchSlide(s.id, { state: s.html ? "ready" : "planned" }, null);
      }
      const queue = this.deck.slides.filter((s) => s.state !== "ready" && !this.store.busy[s.id]).map((s) => s.id);
      const first = this.deck.css ? undefined : queue.shift();
      if (first) await make(first, true);
      await Promise.all(Array.from({ length: AT_ONCE }, async () => {
        while (!signal.aborted) {
          const id = queue.shift();
          if (!id) break;
          await make(id);
        }
      }));
      if (failure.signal.aborted) throw failure.signal.reason;
    } finally {
      this.store.finishGeneration();
      // Saving has its own progress, failure and retry controls.
      void this.store.flush();
    }
  }

  private async design(slide: Slide, first: boolean, signal: AbortSignal): Promise<void> {
    const { brief, sources, assets, slides } = this.deck;
    const n = slides.findIndex((s) => s.id === slide.id) + 1;
    const sample = slides.find((s) => s.state === "ready" && s.html);
    const style = first ? "" : `${lookText(this.deck, sample)}\n\n`;
    const task = first ? `Design the look, and slide ${n}.` : `Make slide ${n}: ${slide.title}\n${slide.plan}`;
    const text = `<request>\n${brief}\n</request>\n\n${material(sources, assets)}\n\n${style}<outline title="${this.deck.title}">\n${outlineText(slides)}\n</outline>\n\n${task}`;
    const answer = await this.call(first ? "first" : "slide", this.model.images && assets.length ? [{ type: "text", text }, ...(await imageParts(assets, this.options.assetUrl))] : text, signal);
    const look = first ? parseLook(answer) : null;
    const raw = parseSection(answer);
    if (!raw || (first && !look)) throw new Error("The model did not return a slide. Try again.");
    const design = look ? { css: `${look.css}${look.note ? `\n/* ${look.note.replace(/\*\//gu, "")} */` : ""}`, vars: { ...DEFAULT_VARS, ...look.vars } } : undefined;
    let done = await finish(design ?? this.deck, raw, this.options, this.deck.sources);
    const id = slide.id;
    if (signal.aborted || this.store.slide(id)?.state !== "making") return;
    if (!done.html.trim()) throw new Error("The model returned an empty slide. Try again.");
    if (design) this.store.change((d) => ({ ...d, ...design }), null);
    this.store.patchSlide(id, (s) => ({ html: done.html, css: done.css, bg: done.bg, flags: done.flags, title: s.title || raw.title, state: "ready" }), null);
    for (let round = 0; round < 2 && (round === 0 || done.flags.length); round++) {
      const current = this.store.slide(id);
      if (!current || signal.aborted) return;
      this.store.setBusy(id, "Checking");
      const better = await this.repair(current, done, signal);
      const now = this.store.slide(id);
      if (signal.aborted || !better || !now) break;
      // Merge edits made during the request. If another edit lands during layout, prefer it.
      done = await finish(this.deck, better, this.options, this.deck.sources, { old: now });
      if (signal.aborted || this.store.slide(id)?.html !== now.html || !done.html.trim() || done.flags.length > current.flags.length) break;
      this.store.patchSlide(id, { html: done.html, css: done.css, bg: done.bg, flags: done.flags }, null);
    }
  }

  private async repair(slide: Slide, done: Finished, signal = this.abort.signal): Promise<RawSlide | null> {
    const text = `${lookText(this.deck, undefined)}\n\n<slide>\n<style>${slide.css}</style>\n<section class="slide" style="${slide.bg}">${slide.html}</section>\n</slide>\n\nMeasured faults:\n${done.flags.join("\n") || "none"}`;
    const answer = await this.call("fix", done.shot && this.model.images ? [{ type: "text", text }, { type: "image_url", image_url: { url: done.shot } }] : text, signal);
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
      const raw = parseSection(await this.call("edit", shot ? [{ type: "text", text }, { type: "image_url", image_url: { url: shot } }] : text));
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
    const plan = parseJson<{ vars?: Record<string, string>; slides?: Array<{ id: string; ask: string }>; say?: string }>(await this.call("deck", text));
    return { vars: plan.vars ?? {}, slides: (plan.slides ?? []).filter((s) => this.store.slide(s.id) && s.ask), say: plan.say ?? "" };
  }
}

export const plannedSlides = (outline: Outline["slides"]): Slide[] => outline.map((s) => blankSlide({ title: s.title, plan: s.plan, state: "planned" }));
