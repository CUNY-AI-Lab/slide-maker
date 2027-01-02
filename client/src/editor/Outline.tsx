import { useEffect, useId, useRef, useState } from "react";
import type { Deck, ModelChoice, PlanDraft, PlanQuestion } from "../../../shared/types";
import { messageOf } from "../api";
import { estimate, makeOutline, plannedSlides, research, type Outline as Plan } from "../make/pipeline";
import { blankSlide, useDeck, type DeckStore } from "../store";
import { Button, Dialog, dollars, Problem } from "../ui/bits";
import "./Outline.css";

const EMPTY: PlanDraft = { questions: [], previous: [], wish: "", pending: false, problem: "", searchNote: "" };

/** The text is separate from the field and button so long-press and drag selection work too. */
function Question({ pair, number, answer, readOnly }: { pair: PlanQuestion; number: number; answer?: (text: string) => void; readOnly?: boolean }) {
  const id = useId();
  const prompt = useRef<HTMLParagraphElement>(null);
  const [status, setStatus] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(pair.question);
      setStatus("Question copied.");
    } catch {
      // Clipboard access may be unavailable in embedded browsers or denied by the person.
      const selection = window.getSelection();
      if (prompt.current && selection) {
        const range = document.createRange();
        range.selectNodeContents(prompt.current);
        selection.removeAllRanges();
        selection.addRange(range);
        setStatus("Question selected. Use the Copy command on your device.");
      } else setStatus("Select the question and use the Copy command on your device.");
    }
  };
  return (
    <div className="plan-question">
      <div className="question-heading">
        <p id={id} ref={prompt}>{pair.question}</p>
        <Button kind="quiet" icon="copy" label={`Copy question ${number}`} onClick={() => void copy()}>Copy</Button>
      </div>
      <p role="status" className="quiet-text">{status}</p>
      {answer ? <textarea aria-labelledby={id} rows={2} maxLength={10_000} readOnly={readOnly} value={pair.answer} onChange={(e) => answer(e.target.value)} />
        : pair.answer && <p className="plan-answer">{pair.answer}</p>}
    </div>
  );
}

function PriorQuestions({ pairs }: { pairs: PlanQuestion[] }) {
  return pairs.map((pair, i) => <Question key={`${i}-${pair.question}`} number={i + 1} pair={pair} />);
}

/** Private reference in the editor. Returning to the questions never starts another model call. */
export function PlanReview({ deck, busy, close }: { deck: Deck; busy: Record<string, string>; close: () => void }) {
  const draft = deck.planning ?? EMPTY;
  const questions = [...draft.previous, ...draft.questions];
  return (
    <Dialog title="Plan and questions" wide onClose={close}>
      <div className="plan-review">
        {deck.brief && <details><summary>Request and revisions</summary><p className="plan-request">{deck.brief}</p></details>}
        {draft.searchNote && <p className="quiet-text">{draft.searchNote}</p>}
        {questions.length > 0 && <section>
          <h3>Questions and answers</h3>
          <PriorQuestions pairs={questions} />
        </section>}
        {draft.wish && <p className="plan-request">Draft change<br />{draft.wish}</p>}
        <h3>Slide plan</h3>
        <ol>{deck.slides.map((s, i) => <li key={s.id}>
          <strong>{s.title || `Slide ${i + 1}`}</strong>{" "}
          <span className={`chip ${s.state === "failed" ? "bad" : ""}`}>{busy[s.id] || (s.state === "ready" ? "Ready" : s.state === "failed" ? "Failed" : "Unfinished")}</span>
          {s.plan && <p>{s.plan}</p>}
        </li>)}</ol>
      </div>
    </Dialog>
  );
}

interface Props { store: DeckStore; model: ModelChoice | undefined; accept: (plan: Plan, slides: ReturnType<typeof plannedSlides>) => void; make: () => void; addBlank: () => void }
export function Outline({ store, model, accept, make, addBlank }: Props) {
  const deck = useDeck(store);
  const draft = deck.planning ?? EMPTY;
  const { wish, questions, previous } = draft;
  const hasPlan = deck.slides.length > 0;
  const [doing, setDoing] = useState(false);
  const [searching, setSearching] = useState(false);
  const [seen, setSeen] = useState(0);
  const [showActivity, setShowActivity] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const [notice, setNotice] = useState("");
  const abort = useRef<AbortController | null>(null);
  const [startOnOpen] = useState(() => !hasPlan && !deck.generationStarted && !deck.planning);
  const automatic = Boolean(startOnOpen && model && deck.brief && !deck.planning);
  const busy = doing || automatic;
  // Leave the same heading and stop control in place through quick model responses.
  // Slow requests get one activity label and a count. Complete results have no timeout.
  useEffect(() => {
    if (!busy) { setShowActivity(false); return; }
    const timer = setTimeout(() => setShowActivity(true), 400);
    return () => clearTimeout(timer);
  }, [busy]);
  const problem = draft.problem || (draft.pending && !doing ? "Planning paused before the model finished." : "");
  const update = (patch: Partial<PlanDraft>) => store.change((d) => ({ ...d, planning: { ...(d.planning ?? EMPTY), ...patch } }), null);

  const plan = async () => {
    if (!model || abort.current) return;
    const stop = (abort.current = new AbortController());
    setDoing(true);
    setSeen(0);
    setNotice("");
    update({ pending: true, problem: "" });
    try {
      // Save the submitted draft first. If the tab closes, the next visit offers a retry.
      // Stop must work even when the save itself hangs.
      await Promise.race([
        store.flush(),
        new Promise<void>((resolve) => stop.signal.addEventListener("abort", () => resolve(), { once: true })),
      ]);
      if (stop.signal.aborted) return;
      if (store.save === "failed" || store.save === "stale") throw new Error("Save the presentation before you try again.");
      const answers = questions.filter((q) => q.answer.trim()).map((q) => `${q.question} ${q.answer.trim()}`).join("\n");
      const extra = [answers, wish.trim()].filter(Boolean).join("\n") || (questions.length ? "Use your best judgment. Do not ask questions." : "");
      const brief = [deck.brief, extra].filter(Boolean).join("\n\n");
      if (brief.length > 400_000) throw new Error("Shorten your answers or changes before you try again.");
      if (deck.search && !deck.sources.length && !draft.searchNote && !extra && brief.length < 1500) {
        setSearching(true);
        const found = await research(brief, stop.signal).catch(() => null);
        if (stop.signal.aborted) return;
        if (found?.length) store.change((d) => ({ ...d, sources: [...d.sources, ...found] }), null);
        update({ searchNote: found?.length ? "Web search complete. Review the results in Sources." : found ? "Web search found no sources." : "Web search failed. The plan uses your request." });
        setSearching(false);
      }
      const context = hasPlan ? `\n\nThe plan so far:\n${deck.slides.map((s, i) => `${i + 1}. ${s.title}: ${s.plan}`).join("\n")}` : "";
      const made = await makeOutline(model.id, brief + context, store.deck.sources, store.deck.assets, stop.signal,
        (text) => setSeen(Math.max(0, (text.match(/"title"\s*:/gu)?.length ?? 0) - 1)));
      if (stop.signal.aborted) return;
      store.addSpend(made.cost);
      if (store.deck.slides !== deck.slides) throw new Error("You changed the plan during this request. Your edits are still here. Try again.");
      if (made.slides.length > 120 || made.slides.some((s) => s.title.length > 1000 || s.plan.length > 4000) || made.questions.some((q) => q.length > 4000 || !q.trim())) {
        throw new Error("The model returned a plan that cannot be saved. Try again.");
      }
      // Commit requests only after success so retries never append the same answer twice.
      store.change((d) => ({ ...d, brief, planning: {
        ...EMPTY, searchNote: d.planning?.searchNote ?? "", previous: [...previous, ...questions].slice(-100),
        questions: made.questions.map((question) => ({ question, answer: "" })),
      } }), null);
      if (made.slides.length) accept(made, plannedSlides(made.slides));
    } catch (e) {
      if (!stop.signal.aborted) update({ pending: false, problem: messageOf(e).slice(0, 1000) });
    } finally {
      // Navigation leaves the saved pending marker in place. A late response must not
      // overwrite another window's retry or a new plan after we have left this screen.
      if (abort.current === stop) {
        if (stop.signal.aborted) update({ pending: false, problem: "Planning stopped." });
        abort.current = null;
        setDoing(false);
        setSearching(false);
        void store.flush();
      }
    }
  };

  useEffect(() => {
    // Defer until the mount survives React's development remount check.
    let live = true;
    if (automatic) queueMicrotask(() => { if (live && !store.deck.planning) void plan(); });
    return () => { live = false; };
  }, [model?.id, store]);
  useEffect(() => () => {
    abort.current?.abort();
    abort.current = null;
  }, []);

  const again = () => {
    heading.current?.focus();
    heading.current?.scrollIntoView({ block: "start" });
    void plan();
  };
  const edit = (id: string, patch: { title?: string; plan?: string }) => store.patchSlide(id, patch, `plan-${id}`);
  const focusPoint = (index: number) => requestAnimationFrame(() => {
    const field = list.current?.children[index]?.querySelector<HTMLTextAreaElement>(".point");
    (field ?? heading.current)?.focus();
  });
  const move = (from: number, by: number) => {
    const slides = [...deck.slides];
    const [s] = slides.splice(from, 1);
    if (!s) return;
    slides.splice(from + by, 0, s);
    store.change((d) => ({ ...d, slides }));
    setNotice(`Slide ${from + 1} moved to position ${from + by + 1}.`);
    focusPoint(from + by);
  };
  const remove = (at: number) => {
    store.change((d) => ({ ...d, slides: d.slides.filter((_, i) => at !== i) }));
    setNotice(`Removed slide ${at + 1}.`);
    focusPoint(Math.min(at, deck.slides.length - 2));
  };
  const add = () => {
    store.change((d) => ({ ...d, slides: [...d.slides, blankSlide({ state: "planned" })] }));
    setNotice(`Added slide ${deck.slides.length + 1}.`);
    focusPoint(deck.slides.length);
  };
  const pendingChanges = Boolean(wish.trim() || questions.some((q) => q.answer.trim()));
  const status = busy ? (showActivity ? (searching ? "Searching the web…" : "Planning the slides…") : "")
    : questions.length ? "Answer the questions or leave them blank."
    : hasPlan ? `${deck.slides.length} ${deck.slides.length === 1 ? "slide" : "slides"} planned. Review and edit each point before you start.` : "";
  return (
    <main className="outline">
      <header className="plan-header">
        <h1 ref={heading} tabIndex={-1}>The plan</h1>
        {deck.brief && <details><summary>Request and revisions</summary><p className="plan-request">{deck.brief}</p></details>}
        {draft.searchNote && <p className="quiet-text">{draft.searchNote}</p>}
        <div className="row">
          <p role="status" className="working">{busy && showActivity && <span className="spin" aria-hidden="true" />}{status}</p>
          {busy && showActivity && seen > 0 && <span className="quiet-text">{seen} {seen === 1 ? "point" : "points"} drafted</span>}
          {busy && <Button onClick={() => abort.current?.abort()}>Stop</Button>}
        </div>
      </header>
      {!busy && !model && <Problem>No model is available. You can still edit by hand.</Problem>}
      {!busy && (problem || (!hasPlan && !questions.length)) && <>
        {problem && <Problem>{problem}</Problem>}
        <div className="row">
          {deck.brief && <Button kind="main" disabled={!model} onClick={again}>{problem ? "Try again" : "Plan the slides"}</Button>}
          <Button onClick={addBlank}>Start with an empty slide</Button>
        </div>
      </>}
      {previous.length > 0 && <details className="earlier"><summary>Earlier questions ({previous.length})</summary><PriorQuestions pairs={previous} /></details>}
      {questions.length > 0 && (
        <form className="questions" onSubmit={(e) => { e.preventDefault(); again(); }}>
          <h2>{hasPlan ? "Questions about the plan" : "Before the plan"}</h2>
          {questions.map((q, i) => <Question key={`${previous.length}-${i}-${q.question}`} pair={q} number={i + 1} readOnly={busy}
            answer={(answer) => update({ questions: questions.map((p, n) => n === i ? { ...p, answer } : p) })} />)}
          <div className="row"><Button kind="main" disabled={busy || !model} type="submit">{hasPlan ? "Plan again with these" : "Plan the slides"}</Button></div>
        </form>
      )}
      <p className="sr" role="status">{notice}</p>
      {hasPlan && (
        <>
          <ol className="plan" aria-label="Planned slides" ref={list}>
            {deck.slides.map((s, i) => (
              <li key={s.id}>
                <span className="num">{i + 1}</span>
                <div className="plan-fields">
                  <textarea className="point" aria-label={`Point of slide ${i + 1}`} rows={1} readOnly={busy} maxLength={1000} value={s.title} onChange={(e) => edit(s.id, { title: e.target.value.replace(/\n/gu, " ") })} />
                  <textarea aria-label={`What slide ${i + 1} shows`} rows={2} readOnly={busy} maxLength={4000} value={s.plan} onChange={(e) => edit(s.id, { plan: e.target.value })} />
                </div>
                <span className="plan-tools">
                  <Button icon="up" kind="quiet" label={`Move slide ${i + 1} up`} disabled={busy || !i} onClick={() => move(i, -1)} />
                  <Button icon="down" kind="quiet" label={`Move slide ${i + 1} down`} disabled={busy || i === deck.slides.length - 1} onClick={() => move(i, 1)} />
                  <Button icon="trash" kind="quiet" label={`Remove slide ${i + 1}`} disabled={busy} onClick={() => remove(i)} />
                </span>
              </li>
            ))}
          </ol>
          <div className="row"><Button icon="plus" disabled={busy || deck.slides.length >= 120} onClick={add}>Add a slide</Button></div>
          <form className="row ask-plan" onSubmit={(e) => { e.preventDefault(); if (wish.trim()) again(); }}>
            <label className="field">Change the plan<textarea rows={2} maxLength={10_000} readOnly={busy} placeholder="Ask for a shorter plan or a different opening." value={wish} onChange={(e) => update({ wish: e.target.value })} /></label>
            <Button type="submit" disabled={busy || !model || !wish.trim()}>Plan again</Button>
          </form>
          <div className="go">
            <Button kind="main" disabled={busy || !model || store.save === "stale"} onClick={make}>Make {deck.slides.length === 1 ? "the slide" : `${deck.slides.length} slides`}</Button>
            {model && <span className="quiet-text">{pendingChanges ? "Plan again to apply your answers and changes before you make these slides. " : ""}Uses {dollars(estimate(model, deck.slides.length, deck.sources.reduce((n, s) => n + s.text.length, 0)))} of your allowance and takes a few minutes with {model.name}.</span>}
          </div>
        </>
      )}
    </main>
  );
}
