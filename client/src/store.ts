// The open deck: what is on screen, undo and redo, and saving. Every change goes through `change`,
// so hand edits and model edits share one history.
import { useSyncExternalStore } from "react";
import type { Deck, DeckMeta, DeckPatch, Slide } from "../../shared/types";
import { api, ApiError, messageOf } from "./api";
import type { DrawOptions } from "./engine/slide";

interface Snapshot { slides: Slide[]; meta: DeckMeta }
export type SaveState = "saved" | "saving" | "unsaved" | "stale" | "failed";
const META: Array<keyof DeckMeta> = ["title", "brief", "css", "vars", "model", "search", "indexable", "sources", "assets", "importNotes", "planning", "generationStarted", "editDraft"];
const metaOf = (d: Deck): DeckMeta => Object.fromEntries(META.map((k) => [k, d[k]])) as unknown as DeckMeta;
/** What undo brings back. Sources, images and the address settings are not part of the slides' history. */
const UNDOABLE: Array<keyof DeckMeta> = ["title", "css", "vars"];

export const blankSlide = (over: Partial<Slide> = {}): Slide => ({ id: crypto.randomUUID(), html: "", css: "", bg: "", notes: "", title: "", plan: "", state: "ready", flags: [], deleted: [], ...over });

export class DeckStore {
  deck: Deck;
  save: SaveState = "saved";
  saveMessage = "";
  /** Slides a model is working on now, with what it is doing. */
  busy: Record<string, string> = {};
  spent = 0;
  private past: Snapshot[] = [];
  private future: Snapshot[] = [];
  private lastTag = "";
  private listeners = new Set<() => void>();
  private version = 0;
  private synced: Deck;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private saving: Promise<void> | null = null;

  constructor(deck: Deck) {
    this.deck = deck;
    this.synced = deck;
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  snapshot = () => this.version;
  emit(): void {
    this.version++;
    this.listeners.forEach((l) => l());
  }

  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
  slide(id: string): Slide | undefined { return this.deck.slides.find((s) => s.id === id); }
  drawOptions(editing = false): DrawOptions {
    return { assets: this.deck.assets, assetUrl: (id) => `/slides/api/decks/${this.deck.id}/assets/${id}`, editing };
  }

  /** `tag` joins changes of one kind made in a row (typing in the notes) into one undo step; null leaves history alone. */
  change(update: (deck: Deck) => Deck, tag: string | null = ""): void {
    const before = this.deck;
    const after = update(before);
    if (after === before) return;
    if (tag !== null) {
      if (!tag || tag !== this.lastTag) this.past.push({ slides: before.slides, meta: metaOf(before) });
      if (this.past.length > 100) this.past.shift();
      this.future = [];
    }
    this.lastTag = tag ?? "";
    this.deck = after;
    this.queueSave();
    this.emit();
  }
  patchSlide(id: string, patch: Partial<Slide> | ((s: Slide) => Partial<Slide>), tag: string | null = ""): void {
    this.change((d) => ({ ...d, slides: d.slides.map((s) => (s.id === id ? { ...s, ...(typeof patch === "function" ? patch(s) : patch) } : s)) }), tag);
  }
  setBusy(id: string, what: string | null): void {
    const { [id]: _, ...rest } = this.busy;
    this.busy = what === null ? rest : { ...rest, [id]: what };
    this.emit();
  }
  addSpend(cost: number): void {
    this.spent += cost;
    this.emit();
  }

  private step(from: Snapshot[], to: Snapshot[]): void {
    const snap = from.pop();
    if (!snap) return;
    to.push({ slides: this.deck.slides, meta: metaOf(this.deck) });
    this.deck = { ...this.deck, ...Object.fromEntries(UNDOABLE.map((k) => [k, snap.meta[k]])), slides: snap.slides };
    this.lastTag = "";
    this.queueSave();
    this.emit();
  }
  /** Reconcile snapshots recorded while the person wrote notes or edited a finished slide.
   * Undoing that edit must not roll other slides back to "making", or undo their design. */
  finishGeneration(): void {
    const current = new Map(this.deck.slides.map((s) => [s.id, s]));
    for (const snapshot of [...this.past, ...this.future]) {
      snapshot.slides = snapshot.slides.map((old) => {
        const now = current.get(old.id);
        if (!now || old.state === "ready") return old;
        return { ...now, notes: old.notes };
      });
      if (!snapshot.meta.css && this.deck.css) {
        snapshot.meta.css = this.deck.css;
        snapshot.meta.vars = this.deck.vars;
      }
    }
  }
  /** Once generation starts, undo must not replace a made slide with a planning snapshot. */
  clearHistory(): void {
    this.past = [];
    this.future = [];
    this.lastTag = "";
    this.emit();
  }
  undo = () => this.step(this.past, this.future);
  redo = () => this.step(this.future, this.past);

  private queueSave(): void {
    if (this.save === "stale") return;
    this.save = "unsaved";
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), 700);
  }

  /** Saves what changed since the last save. One save runs at a time. */
  async flush(): Promise<void> {
    clearTimeout(this.timer);
    while (this.saving) await this.saving;
    if (this.save === "stale" || this.deck === this.synced) return;
    const target = this.deck;
    const was = this.synced;
    const meta: Record<string, unknown> = {};
    for (const k of META) if (target[k] !== was[k]) meta[k] = target[k];
    const old = new Map(was.slides.map((s) => [s.id, s]));
    const slides = target.slides.filter((s) => old.get(s.id) !== s);
    const order = target.slides.map((s) => s.id);
    const patch: DeckPatch = { baseRev: this.deck.rev, ...(Object.keys(meta).length ? { meta } : {}), ...(slides.length ? { slides } : {}), ...(order.join() !== was.slides.map((s) => s.id).join() ? { order } : {}) };
    this.save = "saving";
    this.emit();
    this.saving = api
      .patch<{ rev: number }>(`/decks/${this.deck.id}`, patch)
      .then(({ rev }) => {
        this.synced = target;
        const same = this.deck === target;
        this.deck = { ...this.deck, rev };
        if (same) this.synced = this.deck;
        this.save = same ? "saved" : "unsaved";
        if (!same) this.queueSave();
      })
      .catch((error: unknown) => {
        this.save = error instanceof ApiError && error.code === "stale_revision" ? "stale" : "failed";
        this.saveMessage = messageOf(error);
        if (this.save === "failed" && error instanceof ApiError && (error.status === 0 || error.status >= 500)) this.timer = setTimeout(() => void this.flush(), 8000);
      })
      .finally(() => {
        this.saving = null;
        this.emit();
      });
    await this.saving;
  }
  /** Facts the server owns (publishing), which are never saved back. */
  setServerFacts(facts: Partial<Pick<Deck, "publicId" | "publishedAt">>): void {
    const clean = this.deck === this.synced;
    this.deck = { ...this.deck, ...facts };
    if (clean) this.synced = this.deck;
    this.emit();
  }
}

export function useDeck(store: DeckStore): Deck {
  useSyncExternalStore(store.subscribe, store.snapshot);
  return store.deck;
}
