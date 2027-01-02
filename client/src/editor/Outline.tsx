import { useEffect, useRef, useState } from "react";
import type { ModelChoice } from "../../../shared/types";
import { messageOf } from "../api";
import { estimate, makeOutline, plannedSlides, research, type Outline as Plan } from "../make/pipeline";
import { blankSlide, useDeck, type DeckStore } from "../store";
import { Button, dollars, Problem, Working } from "../ui/bits";

interface Props { store: DeckStore; model: ModelChoice | undefined; accept: (plan: Plan, slides: ReturnType<typeof plannedSlides>) => void; make: () => void; addBlank: () => void }
export function Outline({ store, model, accept, make, addBlank }: Props) {
  const deck = useDeck(store);
  const [doing, setDoing] = useState("");
  const [seen, setSeen] = useState<string[]>([]);
  const [problem, setProblem] = useState("");
  const [questions, setQuestions] = useState<string[]>([]);
  const [answers, setAnswers] = useState<string[]>([]);
  const [wish, setWish] = useState("");
  const abort = useRef<AbortController | null>(null);

  const plan = async (brief: string) => {
    if (!model || abort.current) return;
    const stop = (abort.current = new AbortController());
    setProblem("");
    setSeen([]);
    setQuestions([]);
    try {
      if (deck.search && !deck.sources.length && brief.length < 1500) {
        setDoing("Looking up the subject");
        const found = await research(brief, stop.signal).catch(() => []);
        if (found.length) store.change((d) => ({ ...d, sources: found }), null);
      }
      setDoing("Planning the slides");
      const made = await makeOutline(model.id, brief, store.deck.sources, store.deck.assets, stop.signal, (t) => setSeen([...t.matchAll(/"title"\s*:\s*"((?:[^"\\]|\\.)*)"/gu)].slice(1).map((m) => (m[1] as string).replace(/\\(.)/gu, "$1"))));
      store.addSpend(made.cost);
      if (stop.signal.aborted) return;
      if (made.slides.length) accept(made, plannedSlides(made.slides));
      if (made.questions.length) { setQuestions(made.questions); setAnswers(made.questions.map(() => "")); }
    } catch (e) {
      if (!stop.signal.aborted) setProblem(messageOf(e));
    } finally {
      abort.current = null;
      setDoing("");
    }
  };
  useEffect(() => {
    if (model && deck.brief && !deck.slides.length) void plan(deck.brief);
  }, [model?.id]);
  useEffect(() => () => abort.current?.abort(), []);

  const edit = (id: string, patch: { title?: string; plan?: string }) => store.patchSlide(id, patch, `plan-${id}`);
  const move = (i: number, d: number) => store.change((k) => { const s = [...k.slides]; const [x] = s.splice(i, 1); if (x) s.splice(i + d, 0, x); return { ...k, slides: s }; });
  const again = (extra: string) => {
    const brief = `${deck.brief}\n\n${extra}`.trim();
    store.change((d) => ({ ...d, brief }), null);
    setWish("");
    void plan(deck.slides.length ? `${brief}\n\nThe plan so far:\n${deck.slides.map((s, i) => `${i + 1}. ${s.title}: ${s.plan}`).join("\n")}` : brief);
  };
  return (
    <main className="outline">
      {doing && <div><Working>{doing}…</Working><ol className="seen">{seen.map((t, i) => <li key={i}>{t}</li>)}</ol></div>}
      {problem && <><Problem>{problem}</Problem><div className="row"><Button kind="main" onClick={() => void plan(deck.brief)}>Try again</Button><Button onClick={addBlank}>Start with an empty slide</Button></div></>}
      {!doing && questions.length > 0 && (
        <form className="questions" onSubmit={(e) => { e.preventDefault(); again(questions.map((q, i) => (answers[i]?.trim() ? `${q} ${answers[i]}` : "")).filter(Boolean).join("\n") || "Use your best judgment. Do not ask questions."); }}>
          <h2>{deck.slides.length ? "Two things would sharpen this" : "Before the plan"}</h2>
          {questions.map((q, i) => <label key={q}>{q}<input value={answers[i] ?? ""} onChange={(e) => setAnswers(answers.map((a, n) => (n === i ? e.target.value : a)))} /></label>)}
          <div className="row"><Button kind="main" type="submit">{deck.slides.length ? "Plan again with these" : "Plan the slides"}</Button></div>
        </form>
      )}
      {!doing && deck.slides.length > 0 && (
        <>
          <h1>The plan</h1>
          <p className="quiet-text">Change anything. Nothing is designed yet.</p>
          <ol className="plan">
            {deck.slides.map((s, i) => (
              <li key={s.id}>
                <span className="num">{i + 1}</span>
                <div>
                  <textarea className="point" aria-label={`Point of slide ${i + 1}`} rows={1} value={s.title} onChange={(e) => edit(s.id, { title: e.target.value.replace(/\n/gu, " ") })} />
                  <textarea aria-label={`What slide ${i + 1} shows`} rows={2} value={s.plan} onChange={(e) => edit(s.id, { plan: e.target.value })} />
                </div>
                <span className="plan-tools">
                  <Button icon="up" kind="quiet" label={`Move slide ${i + 1} up`} disabled={!i} onClick={() => move(i, -1)} />
                  <Button icon="down" kind="quiet" label={`Move slide ${i + 1} down`} disabled={i === deck.slides.length - 1} onClick={() => move(i, 1)} />
                  <Button icon="trash" kind="quiet" label={`Remove slide ${i + 1}`} onClick={() => store.change((d) => ({ ...d, slides: d.slides.filter((x) => x.id !== s.id) }))} />
                </span>
              </li>
            ))}
          </ol>
          <div className="row"><Button icon="plus" onClick={() => store.change((d) => ({ ...d, slides: [...d.slides, blankSlide({ state: "planned" })] }))}>Add a slide</Button></div>
          <form className="row ask-plan" onSubmit={(e) => { e.preventDefault(); if (wish.trim()) again(wish.trim()); }}>
            <input aria-label="Change the plan" placeholder="Or say what to change: shorter, start with the letters, more on the strike" value={wish} onChange={(e) => setWish(e.target.value)} />
            <Button type="submit" disabled={!wish.trim()}>Plan again</Button>
          </form>
          <div className="go">
            <Button kind="main" disabled={!model} onClick={make}>Make {deck.slides.length === 1 ? "the slide" : `${deck.slides.length} slides`}</Button>
            <span className="quiet-text">{model ? `Uses ${dollars(estimate(model, deck.slides.length, deck.sources.reduce((n, s) => n + s.text.length, 0)))} of your allowance and takes a few minutes, with ${model.name}.` : "No model is available right now. Try again in a few minutes."}</span>
          </div>
        </>
      )}
      {!doing && !problem && !deck.slides.length && !questions.length && !deck.brief && <Button onClick={addBlank}>Add a slide</Button>}
    </main>
  );
}
