import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Asset, Deck, SessionInfo, Slide } from "../../../shared/types";
import { api, messageOf } from "../api";
import { openClaims } from "../engine/facts";
import { H, W } from "../engine/slide";
import { storeImage } from "../images";
import { Maker, type Outline as Plan } from "../make/pipeline";
import { isQuota } from "../make/model";
import { redesignLook, redesignSlide } from "../make/redesign";
import { go, intent } from "../route";
import { blankSlide, DeckStore, useDeck } from "../store";
import { Button, Menu, Problem, Working } from "../ui/bits";
import { fit, SlideView, useSize } from "../ui/SlideView";
import { Show } from "../view/Show";
import { Canvas, type CanvasHandle } from "./Canvas";
import { EmbedDialog, ImageDialog, ShareDialog, SourcesDialog } from "./dialogs";
import { Format } from "./Format";
import { Outline } from "./Outline";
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
  const [current, setCurrent] = useState(deck.slides[0]?.id ?? "");
  const [piece, setPiece] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"" | "image" | "embed" | "share" | "sources">("");
  const [problem, setProblem] = useState("");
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
  const planning = Boolean(deck.slides.length === 0 || (deck.slides.every((s) => s.state === "planned") && !deck.css)) && running !== "make";
  const unmade = deck.slides.filter((s) => s.state !== "ready" && !store.busy[s.id]).length;

  const open = (id: string) => { setPiece(null); setCurrent(id); };
  const fail = (e: unknown) => setProblem(isQuota(e) ? "Your allowance has run out. What is finished is saved, and you can go on editing by hand. Continue when your allowance renews." : messageOf(e));

  const make = async () => {
    if (!model || running) return;
    setProblem("");
    setRunning("make");
    maker.current = new Maker(store, model);
    if (!slide) setCurrent(deck.slides[0]?.id ?? "");
    try { await maker.current.run(); } catch (e) { if (!maker.current.abort.signal.aborted) fail(e); } finally { setRunning(""); maker.current = null; refresh(); }
  };
  const accept = (plan: Plan, slides: Slide[]) => {
    store.change((d) => ({ ...d, title: plan.title, slides }), null);
    setCurrent(slides[0]?.id ?? "");
  };

  /** Redesigns these slides. Each new one goes in place at once, and the old one can be put back. */
  const redesign = useCallback(async (ids: string[], wish = "") => {
    if (!model || running) return;
    setProblem("");
    setRunning("redesign");
    const stop = (stopRedesign.current = new AbortController());
    try {
      if (!store.deck.css) {
        // Original slides keep their own colors and fonts, whatever the new look brings.
        const own = `.slide{${Object.entries(store.deck.vars).map(([k, v]) => `${k}:${v}`).join(";")}}`;
        setNote("Designing a look for your slides");
        const look = await redesignLook(store, model, stop.signal, wish);
        store.change((d) => ({ ...d, ...look, slides: d.slides.map((s) => ({ ...s, css: `${own}\n${s.css}` })) }), null);
      }
      setNote("");
      const queue = [...ids];
      let broken: unknown = null;
      await Promise.all(Array.from({ length: 4 }, async () => {
        for (let next = queue.shift(); next && !broken && !stop.signal.aborted; next = queue.shift()) {
          const before = store.slide(next);
          if (!before?.html) continue;
          store.setBusy(next, "Redesigning");
          try {
            const made = await redesignSlide(store, model, before, stop.signal, wish);
            const now = store.slide(next);
            // Edited meanwhile: the person's version stays.
            if (now && now.html === before.html) {
              store.patchSlide(next, { html: made.slide.html, css: made.slide.css, bg: made.slide.bg, flags: made.slide.flags, deleted: [] });
              setChanges((c) => [...c.filter((x) => x.slideId !== next), { slideId: next as string, before, problems: made.problems }]);
            }
          } catch (e) {
            if (isQuota(e)) broken = e;
            else if (!stop.signal.aborted) setProblem(`Slide ${store.deck.slides.findIndex((s) => s.id === next) + 1} was left as it was: ${messageOf(e)}`);
          } finally {
            store.setBusy(next, null);
          }
        }
      }));
      if (broken) throw broken;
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
    const s = blankSlide();
    store.change((d) => ({ ...d, slides: [...d.slides.slice(0, after + 1), s, ...d.slides.slice(after + 1)] }));
    open(s.id);
  };
  const copySlide = (s: Slide) => {
    const c = { ...s, id: crypto.randomUUID() };
    store.change((d) => ({ ...d, slides: d.slides.flatMap((x) => (x.id === s.id ? [x, c] : [x])) }));
    open(c.id);
  };
  const removeSlide = (s: Slide) => {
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
      if (mod && e.key.toLowerCase() === "z" && !field) { e.shiftKey ? store.redo() : store.undo(); e.preventDefault(); }
      else if (mod && e.key.toLowerCase() === "d" && piece) { canvas.current?.duplicate(); e.preventDefault(); }
      else if (!field && !mod && !piece && (e.key === "PageDown" || e.key === "PageUp")) { const n = deck.slides[index + (e.key === "PageDown" ? 1 : -1)]; if (n) open(n.id); e.preventDefault(); }
    };
    const leave = (e: BeforeUnloadEvent) => { if (store.save !== "saved" && store.save !== "stale") { void store.flush(); e.preventDefault(); } };
    addEventListener("keydown", key);
    addEventListener("beforeunload", leave);
    return () => { removeEventListener("keydown", key); removeEventListener("beforeunload", leave); };
  });
  useEffect(() => () => { maker.current?.abort.abort(); stopRedesign.current?.abort(); void store.flush(); }, [store]);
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
    setRunning("export");
    try { await (await import("../export/files"))[what](store.deck, store.drawOptions()); } catch (e) { setProblem(`The file could not be made. ${messageOf(e)}`); } finally { setRunning(""); }
  };
  const assetUrl = useCallback((a: string) => `/slides/api/decks/${deck.id}/assets/${a}`, [deck.id]);

  if (showing !== null)
    return <Show deck={{ ...deck, slides: ready }} assetUrl={assetUrl} at={showing} go={show} ask={false} onExit={() => { if (document.fullscreenElement) void document.exitFullscreen(); setShowing(null); open(ready[at.current]?.id ?? current); }} />;

  const busy = slide ? store.busy[slide.id] : undefined;
  return (
    <div className={`editor ${planning ? "planning" : ""}`}>
      <header className="bar">
        <Button icon="back" kind="quiet" label="Your presentations" onClick={() => void store.flush().then(() => go("/"))} />
        <input className="deck-title" aria-label="Title of the presentation" value={deck.title} maxLength={200} onChange={(e) => store.change((d) => ({ ...d, title: e.target.value }), "title")} />
        <span className={`save ${store.save}`} role="status">{{ saved: "Saved", saving: "Saving…", unsaved: "Saving…", failed: "Not saved", stale: "Not saved" }[store.save]}</span>
        <Button icon="undo" kind="quiet" label="Undo" disabled={!store.canUndo} onClick={store.undo} />
        <Button icon="redo" kind="quiet" label="Redo" disabled={!store.canRedo} onClick={store.redo} />
        <span className="grow" />
        <Button kind="quiet" onClick={() => setDialog("sources")}>Sources{deck.sources.length ? ` (${deck.sources.length})` : ""}</Button>
        {!planning && <>
          <Menu label="Download" icon="download" kind="quiet">
            <button type="button" onClick={() => void exportAs("savePptx")}><strong>PowerPoint</strong>Text and charts stay editable</button>
            <button type="button" onClick={() => void exportAs("printPdf")}><strong>PDF</strong>Choose “Save as PDF” in the print window</button>
            <button type="button" onClick={() => void exportAs("saveHtml")}><strong>Web page file</strong>Presents without a connection</button>
          </Menu>
          <Button icon="share" kind="quiet" onClick={() => setDialog("share")}>{deck.publicId ? "Public" : "Share"}</Button>
          <Menu label="Present" icon="play" kind="main">
            <button type="button" onClick={() => present(false)}><strong>Present</strong>Full screen, from this slide</button>
            <button type="button" onClick={() => present(true)}><strong>Present with notes</strong>Notes, clock and next slide in a second window</button>
          </Menu>
        </>}
      </header>
      {store.save === "stale" && <div className="banner" role="alert">This presentation was changed in another window, so changes here can't be saved. <button type="button" className="link" onClick={() => location.reload()}>Load the newer one</button></div>}
      {store.save === "failed" && <div className="banner" role="alert">{store.saveMessage} <button type="button" className="link" onClick={() => void store.flush()}>Save now</button></div>}
      {problem && <div className="banner" role="alert">{problem} <button type="button" className="link" onClick={() => setProblem("")}>Dismiss</button></div>}
      {running === "make" || running === "redesign" ? (
        <div className="banner calm"><Working>{note || (running === "make" ? `Making the slides: ${ready.length} of ${deck.slides.length} ready. You can edit the finished ones now.` : `Redesigning: ${Object.keys(store.busy).length} at work, ${changes.length} done. Your originals are kept.`)}</Working><button type="button" className="link" onClick={() => { maker.current?.abort.abort(); stopRedesign.current?.abort(); }}>Stop</button></div>
      ) : note ? <div className="banner calm"><Working>{note}…</Working></div>
        : running === "export" ? <div className="banner calm"><Working>Making the file…</Working></div>
        : !planning && unmade > 0 && deck.slides.some((s) => s.plan && s.state !== "ready") ? <div className="banner calm">{unmade} {unmade === 1 ? "slide is" : "slides are"} still to be made. <button type="button" className="link" onClick={() => void make()}>Continue</button></div> : null}

      {planning ? <Outline store={store} model={model} accept={accept} make={() => void make()} addBlank={() => add(-1)} /> : (
        <div className="desk">
          <nav className="rail" aria-label="Slides">
            <ol>
              {deck.slides.map((s, i) => (
                <li key={s.id} className={s.id === slide?.id ? "on" : ""} draggable
                  onDragStart={(e) => e.dataTransfer.setData("text/x-slide", s.id)}
                  onDragOver={(e) => { e.preventDefault(); e.currentTarget.classList.add("over"); }} onDragLeave={(e) => e.currentTarget.classList.remove("over")}
                  onDrop={(e) => { e.preventDefault(); e.currentTarget.classList.remove("over"); const id = e.dataTransfer.getData("text/x-slide"); if (id) moveSlide(id, i); else void addImages([...e.dataTransfer.files].filter((f) => f.type.startsWith("image/")), s.id).then((a) => s.id === slide?.id && a.forEach(placeImage)); }}>
                  <button type="button" className="thumb" aria-current={s.id === slide?.id ? "true" : undefined} onClick={() => open(s.id)}
                    onKeyDown={(e) => { if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) { moveSlide(s.id, Math.max(0, i + (e.key === "ArrowUp" ? -1 : 1))); e.preventDefault(); } }}>
                    <span className="num">{i + 1}</span>
                    {s.html ? <SlideView look={deck} slide={s} assets={deck.assets} assetUrl={assetUrl} width={148} label={`Slide ${i + 1}: ${s.title}`} /> : <span className={`todo ${s.state}`}>{s.state === "failed" ? "This slide failed. Continue to try again." : s.title || "Empty"}</span>}
                    {store.busy[s.id] && <span className="tag"><span className="spin" />{store.busy[s.id]}</span>}
                    {!store.busy[s.id] && s.state === "ready" && (openClaims(s.html) > 0 || s.flags.length > 0) && <span className="dot" title="Something to check" />}
                  </button>
                  {s.id === slide?.id && <span className="thumb-tools"><Button icon="copy" kind="quiet" label="Duplicate slide" onClick={() => copySlide(s)} /><Button icon="trash" kind="quiet" label="Delete slide" onClick={() => removeSlide(s)} /></span>}
                </li>
              ))}
            </ol>
            <Button icon="plus" onClick={() => add()}>Add slide</Button>
          </nav>

          <section className="work" aria-label="Slide">
            <div className="tools" role="toolbar" aria-label="Add to the slide">
              <Button icon="text" kind="quiet" onClick={() => canvas.current?.insert(newText())}>Text</Button>
              <Button icon="image" kind="quiet" onClick={() => { setPiece(null); setDialog("image"); }}>Image</Button>
              <Button icon="chart" kind="quiet" onClick={() => canvas.current?.insert(newChart())}>Chart</Button>
              <Button icon="embed" kind="quiet" onClick={() => { setPiece(null); setDialog("embed"); }}>Video or web page</Button>
              <Menu label="More" kind="quiet">
                <button type="button" onClick={() => canvas.current?.insert(newTable())}>Table</button>
                <button type="button" onClick={() => canvas.current?.insert(newShape(false))}>Rectangle</button>
                <button type="button" onClick={() => canvas.current?.insert(newShape(true))}>Circle</button>
                <button type="button" onClick={() => canvas.current?.insert(newLine())}>Line</button>
              </Menu>
            </div>
            <Format canvas={canvas} selected={piece} vars={deck.vars} version={slide?.html ?? ""} />
            <div className="stage" ref={stage} onPointerDown={(e) => e.target === e.currentTarget && setPiece(null)}>
              {slide && size.width > 0 && (
                <div className={`sheet ${busy ? "busy" : ""}`} style={{ width, height: (width * H) / W }}>
                  {slide.html || slide.state === "ready" ? <Canvas ref={canvas} store={store} slide={slide} width={width} selected={piece} select={setPiece} onFiles={(f) => void dropped(f)} onDouble={(p) => kindOf(p) === "image" && setDialog("image")} locked={false} />
                    : <div className="planned"><h2>{slide.title}</h2><p>{slide.plan}</p></div>}
                  {busy && <span className="tag"><span className="spin" />{busy}</span>}
                </div>
              )}
              {!slide && <p className="quiet-text">There are no slides. <button type="button" className="link" onClick={() => add(-1)}>Add one</button></p>}
            </div>
            {slide && <label className="notes">Notes for the speaker<textarea value={slide.notes} placeholder="What you will say. Only you see this." onChange={(e) => store.patchSlide(slide.id, { notes: e.target.value }, `notes-${slide.id}`)} /></label>}
          </section>

          {slide && <Panel store={store} slide={slide} model={model} session={session} piece={piece} canvas={canvas} changes={changes} setChanges={setChanges} open={open} fail={fail} done={refresh} pickImage={() => setDialog("image")} editEmbed={() => setDialog("embed")} redesign={(ids, wish) => void redesign(ids, wish)} running={running !== ""} clear={() => setPiece(null)} />}
        </div>
      )}
      {dialog === "image" && <ImageDialog deck={deck} assetUrl={assetUrl} upload={(f) => addImages(f)} pick={(a) => { placeImage(a); setDialog(""); }} onClose={() => setDialog("")} />}
      {dialog === "embed" && <EmbedDialog canvas={canvas} onClose={() => setDialog("")} />}
      {dialog === "share" && <ShareDialog store={store} onClose={() => setDialog("")} />}
      {dialog === "sources" && <SourcesDialog store={store} onClose={() => setDialog("")} />}
    </div>
  );
}
