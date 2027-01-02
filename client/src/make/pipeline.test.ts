import { beforeEach, expect, it, vi } from "vitest";
import type { ModelChoice, Slide } from "../../../shared/types";
import { api, ApiError } from "../api";
import * as shot from "../engine/shot";
import { blankSlide, DeckStore } from "../store";
import * as model from "./model";
import { Maker } from "./pipeline";

const choice: ModelChoice = { id: "model", name: "Model", note: "", images: false, inPrice: 0, outPrice: 0 };
const planned = () => blankSlide({ state: "planned" });
const ready = () => blankSlide({ html: "<p>Edited by hand</p>", notes: "My notes" });
const storeFor = (slides: Slide[], css = ".slide {}") => new DeckStore({
  id: "deck", rev: 1, title: "Presentation", brief: "", slides, model: choice.id, css, vars: {},
  assets: [], sources: [], importNotes: [], search: false, indexable: false, publicId: null, publishedAt: null, deleteAfter: 0,
});
const states = (store: DeckStore) => store.deck.slides.map((s) => s.state);
const answer = (text: string) => ({ text, cost: 0 });
const good = answer("<style>.slide { color: blue }</style><section><h1>Success</h1></section>");
const quota = new ApiError({ code: "quota_exceeded", message: "No allowance", status: 429 });

beforeEach(() => {
  vi.spyOn(api, "patch").mockResolvedValue({ rev: 2 });
});

it("reports a failed first slide, saves its state and starts no siblings", async () => {
  const ask = vi.spyOn(model, "ask").mockResolvedValue(answer("No slide"));
  const store = storeFor([planned(), planned()], "");
  const maker = new Maker(store, choice);
  await expect(maker.run()).rejects.toThrow("Could not make slide 1");
  expect(ask).toHaveBeenCalledTimes(1);
  expect(ask.mock.calls[0]?.[2]).toContain("and slide 1.");
  expect(maker.abort.signal.aborted).toBe(false);
  expect(store.busy).toEqual({});
  expect(states(store)).toEqual(["failed", "planned"]);
  expect(api.patch).toHaveBeenCalledWith("/decks/deck", expect.objectContaining({ slides: [expect.objectContaining({ state: "failed" })] }));
});

it("halts the queue on a later error even with hung requests and a pending save", async () => {
  vi.mocked(api.patch).mockReturnValue(new Promise(() => {}));
  let respond!: (answer: model.Answer) => void;
  const late = new Promise<model.Answer>((resolve) => { respond = resolve; });
  const ask = vi.spyOn(model, "ask").mockImplementation(async (_task, _id, input) => {
    if (String(input).includes("Make slide 3:")) throw new Error("Model error");
    return late;
  });
  const original = ready();
  const store = storeFor([original, ...Array.from({ length: 6 }, planned)]);
  await expect(new Maker(store, choice).run()).rejects.toThrow("Could not make slide 3. Model error");
  expect(ask).toHaveBeenCalledTimes(4);
  expect(ask.mock.calls.every((call) => call[3].aborted)).toBe(true);
  expect(store.busy).toEqual({});
  expect(states(store)).toEqual(["ready", "planned", "failed", "planned", "planned", "planned", "planned"]);
  expect(store.deck.slides[0]).toBe(original);
  expect(store.save).toBe("saving");
  const after = store.deck.slides;
  respond(good);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(store.deck.slides).toBe(after);
});

it("retries only unfinished slides after reopening an interrupted deck", async () => {
  const ask = vi.spyOn(model, "ask").mockImplementation(async (task) => task === "fix" ? answer("OK") : good);
  const original = ready();
  const store = storeFor([original, blankSlide({ state: "making" }), blankSlide({ state: "failed" }), { ...ready(), state: "planned" }]);
  await new Maker(store, choice).run();
  expect(ask.mock.calls.filter(([task]) => task === "slide")).toHaveLength(2);
  expect(states(store)).toEqual(["ready", "ready", "ready", "ready"]);
  expect(store.deck.slides[0]).toBe(original);
  expect(store.deck.slides[3]?.html).toBe(original.html);
  expect(store.busy).toEqual({});
});

it("preserves a rendered slide when the allowance runs out during its check", async () => {
  vi.spyOn(model, "ask").mockResolvedValueOnce(good).mockRejectedValue(quota);
  const store = storeFor([planned(), planned()], "");
  await expect(new Maker(store, choice).run()).rejects.toBe(quota);
  expect(states(store)).toEqual(["ready", "planned"]);
  expect(store.deck.slides[0]?.html).toContain("Success");
  expect(store.busy).toEqual({});
});

it("returns stopped jobs to their prior states without erasing an earlier failure", async () => {
  vi.spyOn(model, "ask").mockReturnValue(new Promise(() => {}));
  const store = storeFor([blankSlide({ state: "failed" }), planned()]);
  const maker = new Maker(store, choice);
  const run = maker.run();
  expect(states(store)).toEqual(["making", "making"]);
  maker.abort.abort();
  await run;
  expect(store.busy).toEqual({});
  expect(states(store)).toEqual(["failed", "planned"]);
});

it("ignores a late render after Stop and an immediate retry", async () => {
  const store = storeFor([planned()], "");
  const maker = new Maker(store, choice);
  let finishPicture!: (url: string) => void;
  const pending = new Promise<string>((resolve) => { finishPicture = resolve; });
  const picture = vi.spyOn(shot, "picture").mockReturnValueOnce(pending).mockResolvedValue("data:image/jpeg,");
  vi.spyOn(model, "ask")
    .mockResolvedValueOnce(answer("<style>.slide { color: red }</style><section>Earlier</section>"))
    .mockResolvedValueOnce(good)
    .mockResolvedValue(answer("OK"));
  const first = maker.run();
  await vi.waitFor(() => expect(picture).toHaveBeenCalledOnce());
  maker.abort.abort();
  await first;
  expect(store.deck.css).toBe("");
  expect(states(store)).toEqual(["planned"]);
  await new Maker(store, choice).run();
  finishPicture("data:image/jpeg,");
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(store.deck.css).toContain("blue");
  expect(store.deck.slides[0]?.html).toContain("Success");
  expect(store.busy).toEqual({});
});

it("undoing a note written during generation preserves completed slides", async () => {
  const store = storeFor([planned(), planned()], "");
  vi.spyOn(model, "ask").mockImplementation(async (task) => {
    if (task === "first") store.patchSlide(store.deck.slides[0]!.id, { notes: "Private note" }, "notes");
    return task === "fix" ? answer("OK") : good;
  });
  await new Maker(store, choice).run();
  store.undo();
  expect(states(store)).toEqual(["ready", "ready"]);
  expect(store.deck.slides[0]?.notes).toBe("");
  expect(store.deck.css).toContain("blue");
  store.redo();
  expect(store.deck.slides[0]?.notes).toBe("Private note");
  await store.flush();
});
