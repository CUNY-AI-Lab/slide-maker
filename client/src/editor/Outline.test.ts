import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Deck, ModelChoice } from "../../../shared/types";
import { api } from "../api";
import * as pipeline from "../make/pipeline";
import { DeckStore } from "../store";
import { Outline } from "./Outline";

const model: ModelChoice = { id: "model", name: "Model", note: "", images: false, inPrice: 0, outPrice: 0 };
const deck: Deck = {
  id: "draft", rev: 1, title: "New", brief: "Labor history", slides: [], model: model.id, css: "", vars: {},
  assets: [], sources: [], importNotes: [], search: false, indexable: false, publicId: null, publishedAt: null, deleteAfter: 0,
};
const question = "Who will attend?";
const answer = "My seminar";
const made = { title: "Lecture", questions: [], slides: [{ title: "Introduction", plan: "A map" }], cost: 0 };
let root: Root;
let saved: Deck;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  saved = deck;
  vi.spyOn(api, "patch").mockImplementation(async <T>(_path: string, data: unknown) => {
    const patch = data as { meta: Partial<Deck> };
    saved = { ...saved, ...patch.meta, rev: saved.rev + 1 };
    return { rev: saved.rev } as T;
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

async function open() {
  const store = new DeckStore(saved);
  await act(async () => {
    root.render(createElement(StrictMode, null, createElement(Outline, {
      key: saved.rev, store, model, make: vi.fn(), addBlank: vi.fn(), accept: vi.fn(),
    })));
  });
  return store;
}

it("stores the pending step before calling the model and offers a retry after an interrupted first load", async () => {
  const make = vi.spyOn(pipeline, "makeOutline").mockImplementation(() => new Promise(() => {}));
  await open();
  expect(make).toHaveBeenCalledTimes(1);
  expect(saved.planning?.pending).toBe(true);
  await open();
  expect(make.mock.calls[0]?.[4].aborted).toBe(true);
  expect(make).toHaveBeenCalledTimes(1);
  expect(document.body.textContent).toContain("Planning paused");
  expect(document.body.textContent).toContain("Try again");
});

it("retains the questions and answers across reload and failure, and includes the answer once on retry", async () => {
  const make = vi.spyOn(pipeline, "makeOutline")
    .mockResolvedValueOnce({ ...made, slides: [], questions: [question] })
    .mockRejectedValueOnce(new Error("Try later"))
    .mockResolvedValueOnce(made);
  const store = await open();
  const field = document.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, answer);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    await store.flush();
  });
  await open();
  expect(make).toHaveBeenCalledTimes(1);
  expect(document.querySelector("textarea")?.value).toBe(answer);
  const submit = async () => {
    document.querySelector("h1")!.scrollIntoView = vi.fn();
    await act(async () => { document.querySelector<HTMLButtonElement>(".questions button[type=submit]")!.click(); });
  };
  await submit();
  expect(saved.brief).toBe(deck.brief);
  expect(saved.planning?.problem).toBe("Try later");
  await open();
  expect(make).toHaveBeenCalledTimes(2);
  expect(document.querySelector("textarea")?.value).toBe(answer);
  await submit();
  expect(make).toHaveBeenCalledTimes(3);
  expect(saved.brief).toBe(`${deck.brief}\n\n${question} ${answer}`);
  expect(saved.planning?.previous).toEqual([{ question, answer }]);
  expect(document.querySelector(".earlier")?.textContent).toContain(question);
});

it("stops while the draft is still being saved", async () => {
  const outline = vi.spyOn(pipeline, "makeOutline").mockResolvedValue({ ...made });
  outline.mockClear();
  vi.mocked(api.patch).mockImplementation(() => new Promise(() => undefined));
  await open();
  const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === name);
  expect(button("Stop")).toBeDefined();
  await act(async () => button("Stop")!.click());
  expect(button("Stop")).toBeUndefined();
  expect(button("Try again")).toBeDefined();
  expect(document.body.textContent).toContain("Planning stopped.");
  expect(outline).not.toHaveBeenCalled();
});
