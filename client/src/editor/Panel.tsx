// Beside the stage: asking for changes, what changed, what to check, and the selected piece's details.
import { useEffect, useRef, useState, type RefObject } from "react";
import type { ModelChoice, SessionInfo, Slide } from "../../../shared/types";
import { parseChart, type ChartData, CHART_TYPES } from "../engine/charts";
import { parseEmbed } from "../engine/embeds";
import { findPiece, markHand } from "../engine/merge";
import { assetData } from "../engine/shot";
import { ask } from "../make/model";
import { Maker } from "../make/pipeline";
import { useDeck, type DeckStore } from "../store";
import { Button, dollars, Working } from "../ui/bits";
import { SlideView, useSize } from "../ui/SlideView";
import type { CanvasHandle } from "./Canvas";
import type { Change } from "./Editor";
import { kindOf, setStyle } from "./pieces";
import { FONTS } from "../../../shared/fonts";
import { toHex } from "./Format";

interface Props {
  store: DeckStore; slide: Slide; model: ModelChoice | undefined; session: SessionInfo; piece: string | null; canvas: RefObject<CanvasHandle | null>;
  changes: Change[]; setChanges: (f: (c: Change[]) => Change[]) => void; open: (id: string) => void; fail: (e: unknown) => void; done: () => void;
  pickImage: () => void; editEmbed: () => void; redesign: (ids: string[], wish?: string) => void; running: boolean; clear: () => void;
}
export function Panel(props: Props) {
  const { store, slide, piece } = props;
  const deck = useDeck(store);
  return (
    <aside className="panel" aria-label="Changes">
      <Ask {...props} />
      {props.changes.length > 0 && <Changes {...props} />}
      {piece ? <Details key={piece} {...props} /> : <>
        <Checks store={store} slide={slide} canvas={props.canvas} />
        <LookBox store={store} />
        {deck.importNotes.length > 0 && <details className="box"><summary>What the import changed ({deck.importNotes.length})</summary><ul>{deck.importNotes.map((n) => <li key={n}>{n}</li>)}</ul></details>}
      </>}
      {store.spent > 0 && <p className="quiet-text">Used {dollars(store.spent)} since you opened this.</p>}
    </aside>
  );
}

function Ask({ store, slide, model, session, piece, changes, setChanges, fail, done, redesign, running, canvas, clear }: Props) {
  const deck = useDeck(store);
  const { words, scope } = deck.editDraft ?? { words: "", scope: "slide" };
  const setWords = (value: string) => store.change((d) => ({ ...d, editDraft: { words: value, scope: d.editDraft?.scope ?? "slide" } }), null);
  const setScope = (value: "slide" | "deck") => store.change((d) => ({ ...d, editDraft: { words, scope: value } }), null);
  const [working, setWorking] = useState("");
  const [said, setSaid] = useState("");
  const maker = useRef<Maker | null>(null);
  const about = piece ? "piece" : scope;
  const unavailable = running || slide.state !== "ready" || Boolean(store.busy[slide.id]) || store.save === "stale";
  useEffect(() => () => maker.current?.abort.abort(), []);
  const send = async () => {
    const request = words.trim();
    if (!request || !model || working || unavailable || maker.current) return;
    setSaid("");
    const m = (maker.current = new Maker(store, model));
    try {
      if (about !== "deck") {
        setWorking(about === "piece" ? "Changing it" : "Changing the slide");
        const id = slide.id;
        const made = await m.edit(id, request, piece ?? undefined);
        if (m.abort.signal.aborted) return;
        const before = store.slide(id);
        if (!before) return;
        store.patchSlide(id, { html: made.html, css: made.css, bg: made.bg, flags: made.flags });
        setChanges((c) => [...c.filter((x) => x.slideId !== id), { slideId: id, before: changes.find((x) => x.slideId === id)?.before ?? before, problems: [] }]);
      } else {
        setWorking("Reviewing your request");
        const plan = await m.planDeck(request);
        if (m.abort.signal.aborted) return;
        setSaid(plan.say);
        if (Object.keys(plan.vars).length) store.change((d) => ({ ...d, vars: { ...d.vars, ...plan.vars } }));
        const queue = plan.slides.filter((s) => store.slide(s.id)?.state === "ready");
        let n = 0;
        await Promise.all(Array.from({ length: 4 }, async () => {
          for (let next = queue.shift(); next && !m.abort.signal.aborted; next = queue.shift()) {
            setWorking(`Changing slides: ${n} of ${plan.slides.length} done`);
            const id = next.id;
            const made = await m.edit(id, next.ask);
            const before = store.slide(id);
            if (!before || m.abort.signal.aborted) return;
            store.patchSlide(id, { html: made.html, css: made.css, bg: made.bg, flags: made.flags });
            setChanges((c) => [...c.filter((x) => x.slideId !== id), { slideId: id, before, problems: [] }]);
            n++;
          }
        }));
      }
      if (!m.abort.signal.aborted && store.deck.editDraft === deck.editDraft) setWords("");
    } catch (e) {
      if (!m.abort.signal.aborted) {
        m.abort.abort();
        fail(e);
      }
    } finally {
      setWorking("");
      maker.current = null;
      done();
    }
  };
  const image = piece && kindOf(canvas.current?.piece()) === "image";
  return (
    <form className="box ask" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      {piece ? <p className="about">About the selected piece <button type="button" className="link" onClick={clear}>Ask about the slide instead</button></p> : (
        <div className="segment" role="radiogroup" aria-label="What to change">
          {(["slide", "deck"] as const).map((s) => <label key={s}><input type="radio" name="scope" checked={scope === s} onChange={() => setScope(s)} />{s === "slide" ? "This slide" : "Every slide"}</label>)}
        </div>
      )}
      <label className="field">What to change<textarea maxLength={50_000} rows={3} value={words} onChange={(e) => setWords(e.target.value)} placeholder={about === "piece" ? "Make this shorter" : about === "slide" ? "Turn this into a timeline" : "Warmer colors, and fewer words everywhere"} onKeyDown={(e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && void send()} /></label>
      <div className="row">
        {session.models.length > 1 && <select aria-label="Model" value={model?.id} onChange={(e) => store.change((d) => ({ ...d, model: e.target.value }), null)}>{session.models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>}
        <span className="grow" />
        {working ? <Button onClick={() => maker.current?.abort.abort()}>Stop</Button> : <Button kind="main" type="submit" disabled={!words.trim() || !model || unavailable}>Change it</Button>}
      </div>
      {slide.state !== "ready" && <p className="quiet-text">You can request changes once this slide is ready.</p>}
      {working && <Working>{working}…</Working>}
      {said && <p role="status">{said}</p>}
      {!working && !piece && slide.html && scope === "slide" && <button type="button" className="link" disabled={running || !model} onClick={() => redesign([slide.id])}>Redesign this slide, keeping its words</button>}
      {!working && image && <button type="button" className="link" onClick={() => { setWords(`Work the image with data-id="${piece}" into the layout of the slide.`); clear(); }}>Work the image into the layout</button>}
      <p className="quiet-text">Your manual edits take priority.</p>
    </form>
  );
}

function Changes({ store, changes, setChanges, open, slide }: Props) {
  const deck = useDeck(store);
  const url = store.drawOptions().assetUrl;
  const [preview, size] = useSize<HTMLDivElement>();
  const mine = changes.find((c) => c.slideId === slide.id);
  const others = changes.filter((c) => c !== mine && store.slide(c.slideId));
  const drop = (id: string) => setChanges((c) => c.filter((x) => x.slideId !== id));
  return (
    <section className="box changes">
      <h3>Changed slides</h3>
      {mine && <>
        <p>Before:</p>
        <div ref={preview}>{size.width > 0 && <SlideView look={deck} slide={mine.before} assets={deck.assets} assetUrl={url} width={Math.min(size.width, 440)} label="The slide before the change" />}</div>
        {mine.problems.length > 0 && <ul className="warn">{mine.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
        <div className="row"><Button onClick={() => { store.patchSlide(slide.id, { html: mine.before.html, css: mine.before.css, bg: mine.before.bg, flags: mine.before.flags, deleted: mine.before.deleted }); drop(slide.id); }}>Put the old one back</Button><Button kind="main" onClick={() => { drop(slide.id); if (others[0]) open(others[0].slideId); }}>Keep the new one</Button></div>
      </>}
      {others.length > 0 && <p>{mine ? "Also changed: " : ""}{others.map((c) => <button key={c.slideId} type="button" className={`chip ${c.problems.length ? "bad" : ""}`} onClick={() => open(c.slideId)} title={c.problems.length ? "Something is missing or added" : ""}>Slide {deck.slides.findIndex((s) => s.id === c.slideId) + 1}{c.problems.length ? " (check)" : ""}</button>)}</p>}
      {changes.length > 1 && <button type="button" className="link" onClick={() => setChanges(() => [])}>Keep all of them</button>}
    </section>
  );
}

function Checks({ store, slide, canvas }: { store: DeckStore; slide: Slide; canvas: RefObject<CanvasHandle | null> }) {
  const deck = useDeck(store);
  const doc = new DOMParser().parseFromString(slide.html, "text/html");
  const claims = [...doc.querySelectorAll("[data-claim]")].map((el, n) => ({ n, text: el.textContent ?? "", ok: el.getAttribute("data-check") === "source", quote: el.getAttribute("data-quote") ?? "", source: deck.sources.find((s) => s.id === el.getAttribute("data-src")) }));
  const open = claims.filter((c) => !c.ok);
  const sourced = claims.filter((c) => c.ok);
  void canvas;
  /** The person vouches for it: the mark goes, the words stay. */
  const vouch = (n: number) => { const el = doc.querySelectorAll("[data-claim]")[n]; el?.replaceWith(...el.childNodes); store.patchSlide(slide.id, { html: doc.body.innerHTML }); };
  if (!claims.length && !slide.flags.length) return null;
  return (
    <section className="box">
      {open.length > 0 && <><h3>Check before you present</h3><p className="quiet-text">No source you gave backs these up.</p><ul className="claims">{open.map((c) => <li key={c.n}>“{c.text}” <button type="button" className="link" onClick={() => vouch(c.n)}>I checked it</button></li>)}</ul></>}
      {slide.flags.length > 0 && <><h3>Layout</h3><ul className="claims">{slide.flags.map((f) => <li key={f}>{f}</li>)}</ul></>}
      {sourced.length > 0 && <details><summary>{sourced.length} {sourced.length === 1 ? "fact" : "facts"} found in your sources</summary><ul className="claims">{sourced.map((c) => <li key={c.n}>“{c.text}”<blockquote>{c.quote}</blockquote>{c.source?.url ? <a href={c.source.url} target="_blank" rel="noopener noreferrer">{c.source.name}</a> : <cite>{c.source?.name}</cite>}</li>)}</ul></details>}
    </section>
  );
}

const COLORS: Array<[string, string]> = [["--bg", "Background"], ["--ink", "Text"], ["--accent", "First accent"], ["--accent-2", "Second accent"], ["--muted", "Quiet"], ["--panel", "Panels"]];
function LookBox({ store }: { store: DeckStore }) {
  const deck = useDeck(store);
  const probe = (v: string) => { const el = document.createElement("i"); el.style.color = v; document.body.append(el); const c = toHex(getComputedStyle(el).color); el.remove(); return c; };
  const set = (k: string, v: string) => store.change((d) => ({ ...d, vars: { ...d.vars, [k]: v } }), `var-${k}`);
  const family = (v = "") => v.split(",")[0]?.replace(/["']/gu, "").trim() ?? "";
  return (
    <details className="box">
      <summary>Colors and fonts of every slide</summary>
      <div className="vars">{COLORS.map(([k, name]) => <label key={k}><input type="color" value={probe(deck.vars[k] ?? "#000")} onChange={(e) => set(k, e.target.value)} />{name}</label>)}</div>
      {([["--font-head", "Headings"], ["--font-body", "Text"]] as const).map(([k, name]) => <label key={k} className="field">{name}<select value={family(deck.vars[k])} onChange={(e) => set(k, `"${e.target.value}", sans-serif`)}>{[...new Set([family(deck.vars[k]), ...FONTS])].map((f) => <option key={f}>{f}</option>)}</select></label>)}
    </details>
  );
}

function Details(props: Props) {
  const { store, slide, piece, canvas, model, fail, pickImage, editEmbed } = props;
  const deck = useDeck(store);
  const el = (() => { return piece ? findPiece(new DOMParser().parseFromString(slide.html, "text/html").body, piece) : null; })();
  const [busy, setBusy] = useState(false);
  if (!el) return null;
  const kind = kindOf(el);
  const n = (p: string) => Math.round(parseFloat(el.style.getPropertyValue(p)) || 0);
  const describe = async () => {
    const asset = deck.assets.find((a) => a.id === el.dataset.asset);
    const vision = model?.images ? model : props.session.models.find((m) => m.images);
    if (!asset || !vision) return;
    setBusy(true);
    try {
      const { text, cost } = await ask("alt", vision.id, [{ type: "text", text: `The slide is titled "${slide.title}".` }, { type: "image_url", image_url: { url: await assetData(store.drawOptions().assetUrl(asset.id)) } }], new AbortController().signal);
      store.addSpend(cost);
      alt(text.trim());
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const alt = (v: string) => canvas.current?.change((p) => { p.setAttribute("alt", v); markHand(p, "text"); });
  return (
    <section className="box details">
      <h3>{{ text: "Text", image: "Image", chart: "Chart", diagram: "Diagram", shape: "Shape", embed: "Video or web page" }[kind]}</h3>
      {kind === "chart" && <ChartBox value={parseChart(el.getAttribute("data-chart"))} save={(d) => canvas.current?.change((p) => { p.setAttribute("data-chart", JSON.stringify(d)); markHand(p, "text"); })} />}
      {kind === "image" && <>
        <Button icon="image" onClick={pickImage}>{el.dataset.asset ? "Replace the image" : "Choose an image"}</Button>
        {el.dataset.wanted && !el.dataset.asset && <p className="quiet-text">Suggested: {el.dataset.wanted}</p>}
        {el.dataset.asset && <>
          <label className="field">Description for people who can't see it<textarea rows={3} key={el.getAttribute("alt")} defaultValue={el.getAttribute("alt") ?? ""} onBlur={(e) => e.target.value !== (el.getAttribute("alt") ?? "") && alt(e.target.value)} /></label>
          {props.session.models.some((m) => m.images) && <button type="button" className="link" disabled={busy} onClick={() => void describe()}>{busy ? "Writing…" : "Write one for me"}</button>}
          <label className="inline check"><input type="checkbox" checked={el.style.objectFit === "cover"} onChange={(e) => canvas.current?.change((p) => setStyle(p, "object-fit", e.target.checked ? "cover" : "contain"))} />Fill its box, cropping the edges</label>
        </>}
      </>}
      {kind === "diagram" && <DiagramBox el={el} save={(id, text) => canvas.current?.change((p) => { const t = p.querySelector(`text[data-tid="${id}"]`); if (!t) return; const spans = t.querySelectorAll("tspan"); if (spans.length > 1) { const lines = text.split("\n"); spans.forEach((s, i) => { s.textContent = lines[i] ?? ""; }); } else (spans[0] ?? t).textContent = text; t.setAttribute("data-hand", "text"); })} />}
      {kind === "embed" && <><p className="quiet-text">{parseEmbed(el.getAttribute("data-embed"))?.url}</p><Button onClick={editEmbed}>Change the address</Button><p className="quiet-text">It plays when you present and on the public page.</p></>}
      <div className="numbers">{([["left", "From left"], ["top", "From top"], ["width", "Width"], ["height", "Height"]] as const).map(([p, name]) => <label key={p}>{name}<input type="number" key={`${p}${n(p)}`} defaultValue={p === "height" && el.style.height === "auto" ? "" : n(p)} placeholder="auto" onBlur={(e) => e.target.value !== "" && Number(e.target.value) !== n(p) && canvas.current?.change((x) => { x.style.setProperty(p, `${Number(e.target.value)}px`); markHand(x, "pos"); })} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} /></label>)}
        <label>Turn<input type="number" key={el.style.rotate} defaultValue={parseFloat(el.style.rotate) || 0} onBlur={(e) => (Number(e.target.value) || 0) !== (parseFloat(el.style.rotate) || 0) && canvas.current?.change((x) => setStyle(x, "rotate", `${Number(e.target.value)}deg`))} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} /></label>
      </div>
    </section>
  );
}

function DiagramBox({ el, save }: { el: HTMLElement; save: (id: string, text: string) => void }) {
  const labels = [...el.querySelectorAll("text[data-tid]")].map((t) => ({ id: t.getAttribute("data-tid") ?? "", text: t.querySelectorAll("tspan").length > 1 ? [...t.querySelectorAll("tspan")].map((s) => s.textContent).join("\n") : (t.textContent ?? "") }));
  return <><p className="quiet-text">Its labels:</p>{labels.map((l) => <textarea key={l.id + l.text} aria-label="Label" rows={l.text.split("\n").length} defaultValue={l.text} onBlur={(e) => e.target.value !== l.text && save(l.id, e.target.value)} />)}</>;
}

const TYPE_NAMES: Record<string, string> = { bar: "Columns", hbar: "Bars", line: "Lines", area: "Area", pie: "Pie", donut: "Ring" };
function ChartBox({ value, save }: { value: ChartData | null; save: (d: ChartData) => void }) {
  const [d, setD] = useState<ChartData>(value ?? { type: "bar", labels: ["First"], series: [{ name: "", values: [1] }] });
  const seen = JSON.stringify(value);
  useEffect(() => { if (value) setD(value); }, [seen]);
  const put = (next: ChartData) => { setD(next); save(next); };
  const num = (t: string) => Number(t.replace(/[,%$€£\s]/gu, "")) || 0;
  /** A block copied from a spreadsheet fills the whole table. */
  const paste = (e: React.ClipboardEvent) => {
    const rows = e.clipboardData.getData("text/plain").trimEnd().split(/\r?\n/u).map((r) => r.split("\t"));
    if (rows.length < 2 || (rows[0]?.length ?? 0) < 2) return;
    e.preventDefault();
    const head = rows[0]?.slice(1).some((c) => c && Number.isNaN(Number(c.replace(/[,%$€£\s]/gu, ""))));
    const body = head ? rows.slice(1) : rows;
    put({ ...d, labels: body.map((r) => r[0] ?? ""), series: Array.from({ length: Math.min(8, (rows[0]?.length ?? 2) - 1) }, (_, i) => ({ name: head ? (rows[0]?.[i + 1] ?? "") : (d.series[i]?.name ?? ""), values: body.map((r) => num(r[i + 1] ?? "0")) })) });
  };
  return (
    <div className="chart-box" onPaste={paste}>
      <div className="row"><label className="inline">Kind<select value={d.type} onChange={(e) => put({ ...d, type: e.target.value as ChartData["type"] })}>{CHART_TYPES.map((t) => <option key={t} value={t}>{TYPE_NAMES[t]}</option>)}</select></label><label className="inline">Unit<input className="short" value={d.unit ?? ""} onChange={(e) => put({ ...d, unit: e.target.value.slice(0, 12) })} placeholder="%" /></label></div>
      <div className="grid-scroll"><table><thead><tr><th />{d.series.map((s, i) => <th key={i}><input aria-label={`Name of series ${i + 1}`} placeholder="Name" value={s.name} onChange={(e) => put({ ...d, series: d.series.map((x, n) => (n === i ? { ...x, name: e.target.value } : x)) })} /></th>)}<th /></tr></thead>
        <tbody>{d.labels.map((l, r) => <tr key={r}><td><input aria-label={`Label ${r + 1}`} value={l} onChange={(e) => put({ ...d, labels: d.labels.map((x, n) => (n === r ? e.target.value : x)) })} /></td>{d.series.map((s, c) => <td key={c}><input inputMode="decimal" aria-label={`${l}, ${s.name || "value"}`} key={s.values[r]} defaultValue={s.values[r]} onBlur={(e) => num(e.target.value) !== s.values[r] && put({ ...d, series: d.series.map((x, n) => (n === c ? { ...x, values: x.values.map((v, m) => (m === r ? num(e.target.value) : v)) } : x)) })} /></td>)}<td>{d.labels.length > 1 && <Button icon="close" kind="quiet" label={`Remove ${l}`} onClick={() => put({ ...d, labels: d.labels.filter((_, n) => n !== r), series: d.series.map((s) => ({ ...s, values: s.values.filter((_, n) => n !== r) })) })} />}</td></tr>)}</tbody></table></div>
      <div className="row"><button type="button" className="link" onClick={() => put({ ...d, labels: [...d.labels, "New"], series: d.series.map((s) => ({ ...s, values: [...s.values, 0] })) })}>Add a row</button><button type="button" className="link" disabled={d.series.length > 7} onClick={() => put({ ...d, series: [...d.series, { name: "New", values: d.labels.map(() => 0) }] })}>Add a column</button>{d.series.length > 1 && <button type="button" className="link" onClick={() => put({ ...d, series: d.series.slice(0, -1) })}>Remove the last column</button>}</div>
      <p className="quiet-text">You can paste a block of cells from a spreadsheet.</p>
    </div>
  );
}
