import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Asset, Deck, SessionInfo, Slide } from "../../../shared/types";
import { api, messageOf } from "../api";
import { Progress } from "./Progress";
import { SlideNav } from "./SlideNav";
import { H, W } from "../engine/slide";
import { storeImage } from "../images";
import { Maker, type Outline as Plan } from "../make/pipeline";
import { isQuota } from "../make/model";
import { redesignLook, redesignSlide } from "../make/redesign";
import { go, intent } from "../route";
import { blankSlide, DeckStore, useDeck } from "../store";
import { Button, Menu, Problem, Working } from "../ui/bits";
import { fit, useSize } from "../ui/SlideView";
import { Show, SlideText } from "../view/Show";
import { Canvas, type CanvasHandle } from "./Canvas";
import { EmbedDialog, ImageDialog, ShareDialog, SourcesDialog } from "./dialogs";
import { Format } from "./Format";
import { Outline, PlanReview } from "./Outline";
import { Panel } from "./Panel";
import { kindOf, newChart, newImage, newLine, newShape, newTable, newText, replaceImage } from "./pieces";

/** A model's change to a slide, with what was there before. */
export interface Change { slideId: string; before: Slide; problems: string[] }

export default function EditorPage({ id, session, refresh }: { id: string; session: SessionInfo; refresh: () => void }) {
  const [store, setStore] = useState<DeckStore | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    api.get<Deck>(`/decks/${id}`).then((d) => live && setStore(new DeckStore(d)), (e: unknown) => live && setError(messageOf(e)));
    return () => { live = false; };
  }, [id]);
  if (error) return <div className="home"><Problem>{error}</Problem><Button onClick={() => go("/")}>Your presentations</Button></div>;
  if (!store) return <Working>Opening the presentation…</Working>;
  return <Editor store={store} session={session} refresh={refresh} />;
}

function Editor({ store, session, refresh }: { store: DeckStore; session: SessionInfo; refresh: () => void }) {
  const deck = useDeck(store);
  const [current, setCurrent] = useState(() => {
    const saved = history.state?.slide;
    return (deck.slides.find((s) => s.id === saved) ?? deck.slides[0])?.id ?? "";
  });
  const [piece, setPiece] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"" | "image" | "embed" | "share" | "sources" | "plan">("");
  const [problem, setProblem] = useState("");
  const [makeError, setMakeError] = useState("");
  const [result, setResult] = useState("");
  const [note, setNote] = useState("");
  const [running, setRunning] = useState<"" | "make" | "redesign" | "export">("");
  const [changes, setChanges] = useState<Change[]>([]);
  const [showing, setShowing] = useState<number | null>(null);
  const maker = useRef<Maker | null>(null);
  const stopRedesign = useRef<AbortController | null>(null);
  const canvas = useRef<CanvasHandle>(null);
  const [stage, size] = useSize<HTMLDivElement>();
  const index = Math.max(0, deck.slides.findIndex((s) => s.id === current));
  const slide = deck.slides[index];
  const model = session.models.find((m) => m.id === deck.model) ?? session.models[0];
  const width = fit(size.width - 32, size.height - 32);
  const planning = !deck.slides.length || (!deck.generationStarted && !deck.css && deck.slides.every((s) => s.state === "planned"));
  const generating = running === "make" || running === "redesign";
  const blocked = Boolean(running || store.save === "stale" || store.save === "failed");
  const progress = useRef<HTMLDivElement>(null);
  const work = useRef<HTMLElement>(null);
  const open = (id: string) => { setPiece(null); setCurrent(id); };
  // History entries hold only a slide id. Browser Back and reload restore this view independently per tab.
  useEffect(() => {
    if (slide && !planning) history.replaceState({ ...history.state, slide: slide.id }, "");
  }, [slide?.id, planning]);
  const explain = (e: unknown) => isQuota(e) ? "Your allowance has run out. You can edit finished slides by hand and resume when your allowance renews." : messageOf(e);
  const fail = (e: unknown) => setProblem(explain(e));

  const make = async () => {
    if (!model || blocked || maker.current) return;
    setProblem("");
    setMakeError("");
    setResult("");
    setRunning("make");
    const job = (maker.current = new Maker(store, model));
    if (planning) {
      store.clearHistory();
      store.change((d) => ({ ...d, generationStarted: true }), null);
      open(deck.slides[0]?.id ?? "");
    }
    requestAnimationFrame(() => progress.current?.focus());
    try {
      // Persist the approved plan before the first model call. A reload must not lose recent edits.
      if (planning) await Promise.race([
        store.flush(),
        new Promise<void>((resolve) => job.abort.signal.addEventListener("abort", () => resolve(), { once: true })),
      ]);
      if (job.abort.signal.aborted) return;
      if (planning && (store.save === "failed" || store.save === "stale")) throw new Error("Save the presentation before you resume.");
      await job.run();
    } catch (e) {
      if (!job.abort.signal.aborted) setMakeError(explain(e));
    } finally {
      setRunning("");
      maker.current = null;
      refresh();
    }
  };
  const accept = (plan: Plan, slides: Slide[]) => {
    store.clearHistory();
    store.change((d) => ({ ...d, title: plan.title, slides, generationStarted: false }), null);
    setCurrent(slides[0]?.id ?? "");
  };

  /** Redesigns these slides. Each new one goes in place at once, and the old one can be put back. */
  const redesign = useCallback(async (ids: string[], wish = "") => {
    if (!model || running || stopRedesign.current) return;
    setProblem("");
    setResult("");
    setRunning("redesign");
    const stop = (stopRedesign.current = new AbortController());
    try {
      if (!store.deck.css) {
        // Original slides keep their own colors and fonts, whatever the new look brings.
        const own = `.slide{${Object.entries(store.deck.vars).map(([k, v]) => `${k}:${v}`).join(";")}}`;
        setNote("Designing a look for your slides");
        const look = await redesignLook(store, model, stop.signal, wish);
        if (stop.signal.aborted) return;
        store.change((d) => ({ ...d, ...look, slides: d.slides.map((s) => ({ ...s, css: `${own}\n${s.css}` })) }), null);
      }
      setNote("");
      const queue = [...ids];
      let changed = 0;
      await Promise.all(Array.from({ length: 4 }, async () => {
        while (queue.length && !stop.signal.aborted) {
          const next = queue.shift()!;
          const before = store.slide(next);
          if (!before?.html) continue;
          store.setBusy(next, "Redesigning");
          try {
            const made = await redesignSlide(store, model, before, stop.signal, wish);
            const now = store.slide(next);
            // Edited meanwhile: the person's version stays.
            if (!stop.signal.aborted && now && now.html === before.html) {
              changed++;
              store.patchSlide(next, { html: made.slide.html, css: made.slide.css, bg: made.slide.bg, flags: made.slide.flags, deleted: [] });
              setChanges((c) => [...c.filter((x) => x.slideId !== next), { slideId: next, before, problems: made.problems }]);
            }
          } catch (e) {
            if (!stop.signal.aborted) {
              stop.abort();
              setProblem(`Redesign stopped on slide ${store.deck.slides.findIndex((s) => s.id === next) + 1}. ${explain(e)}`);
            }
          } finally {
            store.setBusy(next, null);
          }
        }
      }));
      setResult(`${stop.signal.aborted ? "Redesign stopped. " : ""}${changed} of ${ids.length} slides redesigned.`);
    } catch (e) {
      if (!stop.signal.aborted) fail(e);
    } finally {
      setNote("");
      setRunning("");
      stopRedesign.current = null;
      refresh();
    }
  }, [model, running, store, refresh]);
  const begun = useRef(false);
  useEffect(() => {
    if (begun.current || !model || intent.current?.deck !== deck.id) return;
    begun.current = true;
    const { redesign: wanted, wish = "" } = intent.current;
    intent.current = null;
    if (wanted) void redesign(deck.slides.map((s) => s.id), wish);
  }, [model, deck.id]);

  const addImages = async (files: File[], to = slide?.id): Promise<Asset[]> => {
    setProblem("");
    const made: Asset[] = [];
    for (const file of files) {
      try {
        setNote(`Storing ${file.name || "the image"}`);
        const asset = await storeImage(deck.id, file, file.name || "Pasted image");
        made.push(asset);
        store.change((d) => ({ ...d, assets: [...d.assets, asset] }), null);
        if (to && to !== slide?.id) store.patchSlide(to, (s) => ({ html: s.html + newImage(asset), state: "ready" }));
      } catch (e) {
        setProblem(messageOf(e));
      }
    }
    setNote("");
    return made;
  };
  const placeImage = (asset: Asset) => {
    const p = canvas.current?.piece();
    if (p && kindOf(p) === "image") canvas.current?.change((el) => { const t = document.createElement("template"); t.innerHTML = replaceImage(el, asset); el.replaceWith(t.content); });
    else canvas.current?.insert(newImage(asset));
  };
  const dropped = async (files: File[]) => {
    const images = files.filter((f) => f.type.startsWith("image/"));
    if (!images.length && files.length) return setProblem("Only images can be dropped on a slide. Add other files under Sources.");
    for (const a of await addImages(images)) placeImage(a);
  };

  const add = (after = index) => {
    setMakeError("");
    const s = blankSlide();
    store.change((d) => ({ ...d, slides: [...d.slides.slice(0, after + 1), s, ...d.slides.slice(after + 1)] }));
    open(s.id);
  };
  const copySlide = (s: Slide) => {
    setMakeError("");
    const c = { ...s, id: crypto.randomUUID() };
    store.change((d) => ({ ...d, slides: d.slides.flatMap((x) => (x.id === s.id ? [x, c] : [x])) }));
    open(c.id);
  };
  const removeSlide = (s: Slide) => {
    setMakeError("");
    const at = deck.slides.indexOf(s);
    store.change((d) => ({ ...d, slides: d.slides.filter((x) => x.id !== s.id) }));
    if (s.id === slide?.id) open((deck.slides[at + 1] ?? deck.slides[at - 1])?.id ?? "");
  };
  const moveSlide = (id: string, to: number) => store.change((d) => {
    const s = d.slides.find((x) => x.id === id);
    if (!s) return d;
    const rest = d.slides.filter((x) => x.id !== id);
    return { ...d, slides: [...rest.slice(0, to), s, ...rest.slice(to)] };
  });

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const field = (e.composedPath()[0] as HTMLElement)?.closest?.("input, textarea, select, [contenteditable]");
      const mod = e.metaKey || e.ctrlKey;
      if (showing !== null || document.querySelector("dialog[open]")) return;
      if (mod && e.key.toLowerCase() === "z" && !field && !generating) { e.shiftKey ? store.redo() : store.undo(); e.preventDefault(); }
      else if (mod && e.key.toLowerCase() === "d" && piece && !field) { canvas.current?.duplicate(); e.preventDefault(); }
      else if (!field && !mod && !piece && (e.key === "PageDown" || e.key === "PageUp")) { const n = deck.slides[index + (e.key === "PageDown" ? 1 : -1)]; if (n) open(n.id); e.preventDefault(); }
    };
    const leave = (e: BeforeUnloadEvent) => { if (store.save !== "saved" && store.save !== "stale") { void store.flush(); e.preventDefault(); } };
    addEventListener("keydown", key);
    addEventListener("beforeunload", leave);
    return () => { removeEventListener("keydown", key); removeEventListener("beforeunload", leave); };
  });
  useEffect(() => {
    const save = () => { if (document.hidden && store.save === "unsaved") void store.flush(); };
    document.addEventListener("visibilitychange", save);
    return () => {
      document.removeEventListener("visibilitychange", save);
      maker.current?.abort.abort();
      stopRedesign.current?.abort();
      void store.flush();
    };
  }, [store]);
  useEffect(() => { document.title = `${deck.title} · CAIL Slides`; }, [deck.title]);

  const ready = useMemo(() => deck.slides.filter((s) => s.state === "ready"), [deck.slides]);
  const channel = useRef<BroadcastChannel | null>(null);
  const at = useRef(0);
  const show = (n: number) => { at.current = n; setShowing(n); channel.current?.postMessage({ at: n }); };
  useEffect(() => {
    const c = (channel.current = new BroadcastChannel(`slides-${deck.id}`));
    c.onmessage = (e: MessageEvent<{ at?: number; hello?: boolean }>) => {
      if (e.data.hello) c.postMessage({ at: at.current });
      else if (typeof e.data.at === "number") { at.current = e.data.at; setShowing((s) => (s === null ? s : (e.data.at as number))); }
    };
    return () => c.close();
  }, [deck.id]);
  const present = (speaker: boolean) => {
    if (!ready.length) return;
    at.current = Math.max(0, ready.findIndex((s) => s.id === slide?.id));
    if (speaker) void store.flush().then(() => undefined), window.open(`/slides/d/${deck.id}/speaker`, "speaker", "width=1000,height=720");
    else document.documentElement.requestFullscreen?.().catch(() => undefined);
    setShowing(at.current);
  };
  const exportAs = async (what: "printPdf" | "saveHtml" | "savePptx") => {
    setProblem("");
    if (running) return;
    setResult("");
    setRunning("export");
    try { await (await import("../export/files"))[what](store.deck, store.drawOptions()); setResult(what === "printPdf" ? "Print view prepared." : "Download prepared."); } catch (e) { setProblem(`The file could not be made. ${messageOf(e)}`); } finally { setRunning(""); }
  };
  const assetUrl = useCallback((a: string) => `/slides/api/decks/${deck.id}/assets/${a}`, [deck.id]);

  if (showing !== null)
    return <Show deck={{ ...deck, slides: ready }} assetUrl={assetUrl} at={showing} go={show} ask={false} onExit={() => { if (document.fullscreenElement) void document.exitFullscreen(); setShowing(null); open(ready[at.current]?.id ?? current); }} />;

  const busy = slide ? store.busy[slide.id] : undefined;
  const editable = slide?.state === "ready" || Boolean(slide?.html);
  const leave = async () => {
    await store.flush();
    if (store.save === "saved") go("/");
  };
  return (
    <div className={`editor ${planning ? "planning" : ""}`}>
      {!planning && <a className="skip" href="#slide-work" onClick={(e) => { e.preventDefault(); work.current?.focus(); }}>Skip to the slide</a>}
      <header className="bar">
        <Button icon="back" kind="quiet" label="Your presentations" onClick={() => void leave()} />
        <input className="deck-title" aria-label="Title of the presentation" value={deck.title} maxLength={200} onChange={(e) => store.change((d) => ({ ...d, title: e.target.value }), "title")} />
        <span className={`save ${store.save}`} role="status">{{ saved: "Saved", saving: "Saving…", unsaved: "Saving…", failed: "Not saved", stale: "Not saved" }[store.save]}</span>
        <div className="bar-actions">
          <Button icon="undo" kind="quiet" label="Undo" disabled={generating || !store.canUndo} onClick={store.undo} />
          <Button icon="redo" kind="quiet" label="Redo" disabled={generating || !store.canRedo} onClick={store.redo} />
          <span className="grow" />
          <Button kind="quiet" className="sources-btn" onClick={() => setDialog("sources")}>Sources{deck.sources.length ? ` (${deck.sources.length})` : ""}</Button>
          {!planning && <>
            <Menu label="Download" icon="download" kind="quiet" trigger={<span className="action-label">Download</span>}>
              <button type="button" disabled={Boolean(running) || !ready.length} onClick={() => void exportAs("savePptx")}><strong>PowerPoint</strong>Text and charts stay editable</button>
              <button type="button" disabled={Boolean(running) || !ready.length} onClick={() => void exportAs("printPdf")}><strong>PDF</strong>Choose “Save as PDF” in the print window</button>
              <button type="button" disabled={Boolean(running) || !ready.length} onClick={() => void exportAs("saveHtml")}><strong>Web page file</strong>Presents without a connection</button>
            </Menu>
            <Button icon="share" kind="quiet" label={deck.publicId ? "Public" : "Share"} onClick={() => setDialog("share")}><span className="action-label">{deck.publicId ? "Public" : "Share"}</span></Button>
            <Menu label="Present" icon="play" kind="main">
              <button type="button" disabled={!ready.length} onClick={() => present(false)}><strong>Present</strong>Full screen, from this slide</button>
              <button type="button" disabled={!ready.length} onClick={() => present(true)}><strong>Present with notes</strong>Notes, clock and next slide in a second window</button>
            </Menu>
          </>}
        </div>
      </header>
      {store.save === "stale" && <div className="banner" role="alert">This presentation was changed in another window, so changes here can't be saved. <button type="button" className="link" onClick={() => location.reload()}>Load the newer one</button></div>}
      {store.save === "failed" && <div className="banner" role="alert">{store.saveMessage} <button type="button" className="link" onClick={() => void store.flush()}>Save now</button></div>}
      {problem && <div className="banner" role="alert">{problem} <button type="button" className="link" onClick={() => setProblem("")}>Dismiss</button></div>}
      {running === "redesign" ? (
        <div className="banner calm"><span role="status">{note || "Redesigning slides. You can review each change alongside the original."}</span><Button onClick={() => stopRedesign.current?.abort()}>Stop</Button></div>
      ) : note ? <Working>{note}…</Working>
        : running === "export" ? <Working>Making the file…</Working> : null}
      {result && <div className="result"><span role="status">{result}</span><button type="button" className="link" onClick={() => setResult("")}>Dismiss</button></div>}
      {!planning && (deck.generationStarted || deck.slides.some((s) => s.state !== "ready")) &&
        <div className="progress-wrap" ref={progress} tabIndex={-1}>
          <Progress deck={deck} review={() => setDialog("plan")} busy={store.busy} making={running === "make"} error={makeError} disabled={!model || blocked}
            retry={() => void make()} stop={() => maker.current?.abort.abort()} open={(id) => { open(id); work.current?.focus(); }} />
        </div>}

      {planning ? <Outline store={store} model={model} accept={accept} make={() => void make()} addBlank={() => add(-1)} /> : (
        <main className="desk">
          <SlideNav deck={deck} index={index} busy={store.busy} locked={generating} assetUrl={assetUrl} open={open}
            move={(id, to) => { setMakeError(""); moveSlide(id, to); }} copy={copySlide} remove={removeSlide} add={() => add()}
            drop={(files, id) => void addImages(files, id).then((a) => id === slide?.id && a.forEach(placeImage))} />

          <section id="slide-work" className="work" aria-label="Slide" tabIndex={-1} ref={work}>
            <h1 className="sr" aria-live="polite">Slide {index + 1} of {deck.slides.length}. {slide?.title}</h1>
            {editable && <div className="tools" role="group" aria-label="Add to the slide">
              <Button icon="text" kind="quiet" onClick={() => canvas.current?.insert(newText())}>Text</Button>
              <Button icon="image" kind="quiet" onClick={() => { setPiece(null); setDialog("image"); }}>Image</Button>
              <Button icon="chart" kind="quiet" onClick={() => canvas.current?.insert(newChart())}>Chart</Button>
              <Button className="wide-embed" icon="embed" kind="quiet" onClick={() => { setPiece(null); setDialog("embed"); }}>Video or web page</Button>
              <Menu label="More" kind="quiet">
                <button className="narrow-embed" type="button" onClick={() => { setPiece(null); setDialog("embed"); }}>Video or web page</button>
                <button type="button" onClick={() => canvas.current?.insert(newTable())}>Table</button>
                <button type="button" onClick={() => canvas.current?.insert(newShape(false))}>Rectangle</button>
                <button type="button" onClick={() => canvas.current?.insert(newShape(true))}>Circle</button>
                <button type="button" onClick={() => canvas.current?.insert(newLine())}>Line</button>
              </Menu>
            </div>}
            {editable && <Format canvas={canvas} selected={piece} vars={deck.vars} version={slide?.html ?? ""} />}
            <div className="stage" ref={stage} onPointerDown={(e) => e.target === e.currentTarget && setPiece(null)}>
              {slide && size.width > 0 && (
                <div className={`sheet ${!editable ? "waiting" : ""}`} style={{ width, height: (width * H) / W }}>
                  {editable ? <Canvas ref={canvas} store={store} slide={slide} width={width} selected={piece} select={setPiece} onFiles={(f) => void dropped(f)} onDouble={(p) => kindOf(p) === "image" && setDialog("image")} locked={false} />
                    : <div className="planned" tabIndex={0} role="region" aria-label="Planned slide">
                      <strong>{slide.state === "failed" ? "Slide failed" : busy || "Unfinished slide"}</strong>
                      <h2>{slide.title || `Slide ${index + 1}`}</h2><p>{slide.plan}</p>
                    </div>}
                  {busy && editable && <span className="tag">{busy}</span>}
                </div>
              )}
              {!slide && <p className="quiet-text">There are no slides. <button type="button" className="link" onClick={() => add(-1)}>Add one</button></p>}
            </div>
            {slide && editable && <details className="text-review">
              <summary>Slide text</summary>
              <SlideText slide={slide} assets={deck.assets} />
            </details>}
            {slide && <label className="notes">Notes for the speaker<textarea value={slide.notes} placeholder="What you will say. Only you see this." onChange={(e) => store.patchSlide(slide.id, { notes: e.target.value }, `notes-${slide.id}`)} /></label>}
          </section>

          {slide && <Panel store={store} slide={slide} model={model} session={session} piece={piece} canvas={canvas} changes={changes} setChanges={setChanges} open={open} fail={fail} done={refresh} pickImage={() => setDialog("image")} editEmbed={() => setDialog("embed")} redesign={(ids, wish) => void redesign(ids, wish)} running={running !== ""} clear={() => setPiece(null)} />}
        </main>
      )}
      {dialog === "plan" && <PlanReview deck={deck} busy={store.busy} close={() => setDialog("")} />}
      {dialog === "image" && <ImageDialog deck={deck} assetUrl={assetUrl} upload={(f) => addImages(f)} pick={(a) => { placeImage(a); setDialog(""); }} onClose={() => setDialog("")} />}
      {dialog === "embed" && <EmbedDialog canvas={canvas} onClose={() => setDialog("")} />}
      {dialog === "share" && <ShareDialog store={store} onClose={() => setDialog("")} />}
      {dialog === "sources" && <SourcesDialog store={store} onClose={() => setDialog("")} />}
    </div>
  );
}
