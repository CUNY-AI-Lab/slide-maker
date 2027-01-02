/** What the browser and the Worker both know about a deck. */
export type SlideState = "planned" | "making" | "ready" | "failed";
export interface Slide {
  id: string;
  /** Inner HTML of the slide section: positioned pieces only. Cleaned again on every render. */
  html: string;
  /** Rules only this slide needs. */
  css: string;
  /** Inline style of the section itself (its background). */
  bg: string;
  notes: string;
  title: string;
  /** What the outline says this slide shows. */
  plan: string;
  state: SlideState;
  /** Faults the checks could not fix, in plain words. */
  flags: string[];
  /** Ids of pieces the person deleted: a model edit may not bring them back. */
  deleted: string[];
}
export interface Source { id: string; name: string; kind: "file" | "web"; url?: string; text: string }
export interface Asset { id: string; name: string; type: string; width: number; height: number; alt: string; from?: string; bytes?: number }
/** Private drafts and earlier questions belong to this deck, even before it has a slide. */
export interface PlanQuestion { question: string; answer: string }
export interface PlanDraft {
  questions: PlanQuestion[];
  previous: PlanQuestion[];
  wish: string;
  /** Saved before a model call. Reopening a pending draft requires an explicit retry. */
  pending: boolean;
  problem: string;
  searchNote: string;
}
export interface DeckMeta {
  planning?: PlanDraft;
  generationStarted?: boolean;
  /** Unsent instructions in the private editor. Never included in a public deck. */
  editDraft?: { words: string; scope: "slide" | "deck" };
  title: string;
  brief: string;
  /** Shared stylesheet, and the deck's colors and fonts. */
  css: string;
  vars: Record<string, string>;
  model: string;
  search: boolean;
  indexable: boolean;
  sources: Source[];
  assets: Asset[];
  /** What a PowerPoint import changed or could not carry over. */
  importNotes: string[];
}
export interface Deck extends DeckMeta { id: string; rev: number; slides: Slide[]; publicId: string | null; publishedAt: number | null; deleteAfter: number }
export interface DeckRow { id: string; title: string; slideCount: number; lastActiveAt: number; deleteAfter: number; publicId: string | null }
/** One save: only what changed. `order` lists every slide id when slides were added, moved or removed. */
export interface DeckPatch { baseRev: number; meta?: Partial<DeckMeta>; slides?: Slide[]; order?: string[] }
export interface PublicDeck { title: string; css: string; vars: Record<string, string>; slides: Array<{ id: string; html: string; css: string; bg: string; title: string }>; assets: Asset[] }
export interface ModelChoice { id: string; name: string; note: string; images: boolean; inPrice: number; outPrice: number }
export interface SessionInfo { models: ModelChoice[]; quota: { limit: number; remaining: number } | null }
export type ModelTask = "outline" | "first" | "slide" | "edit" | "fix" | "deck" | "redesign" | "alt";
export type ContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
export interface ModelRequest { task: ModelTask; model: string; input: string | ContentPart[] }
