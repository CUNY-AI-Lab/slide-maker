import { useRef, useState, type RefObject } from "react";
import { IMAGE_WITHOUT_ALT } from "../../../shared/rules";
import type { Asset, Deck } from "../../../shared/types";
import { api, messageOf } from "../api";
import { openClaims } from "../engine/facts";
import { embedFrom, parseEmbed } from "../engine/embeds";
import { markHand } from "../engine/merge";
import { readFile } from "../files/read";
import { useDeck, type DeckStore } from "../store";
import { Button, Dialog, Problem, Working } from "../ui/bits";
import type { CanvasHandle } from "./Canvas";
import { kindOf, newEmbed } from "./pieces";

export function ImageDialog({ deck, assetUrl, upload, pick, onClose }: { deck: Deck; assetUrl: (id: string) => string; upload: (f: File[]) => Promise<Asset[]>; pick: (a: Asset) => void; onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const add = async (files: File[]) => {
    if (!files.length) return;
    setBusy(true);
    setProblem("");
    const made = await upload(files);
    setBusy(false);
    if (made.length === 1 && made[0]) pick(made[0]);
    else if (!made.length) setProblem("That image could not be added. Use PNG, JPEG, GIF or WebP, up to 15 MB.");
  };
  return (
    <Dialog title="Choose an image" onClose={onClose} wide>
      <div onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void add([...e.dataTransfer.files]); }}>
        <input ref={input} type="file" hidden multiple accept="image/png,image/jpeg,image/gif,image/webp" onChange={(e) => void add([...(e.target.files ?? [])])} />
        <div className="row"><Button kind="main" icon="plus" onClick={() => input.current?.click()} disabled={busy}>Upload from this computer</Button><span className="quiet-text">You can also paste or drop an image on a slide.</span></div>
        {busy && <Working>Storing the image…</Working>}
        {problem && <Problem>{problem}</Problem>}
        {deck.assets.length > 0 && <><h3>In this presentation</h3><div className="tray">{deck.assets.map((a) => <button key={a.id} type="button" onClick={() => pick(a)} title={a.alt || a.name}><img src={assetUrl(a.id)} alt={a.alt || a.name} loading="lazy" /></button>)}</div></>}
      </div>
    </Dialog>
  );
}

export function EmbedDialog({ canvas, onClose }: { canvas: RefObject<CanvasHandle | null>; onClose: () => void }) {
  const piece = canvas.current?.piece();
  const old = kindOf(piece) === "embed" ? parseEmbed(piece?.getAttribute("data-embed") ?? null) : null;
  const [text, setText] = useState(old?.url ?? "");
  const [problem, setProblem] = useState("");
  const done = () => {
    const made = embedFrom(text);
    if ("problem" in made) return setProblem(made.problem);
    if (old) canvas.current?.change((p) => { p.setAttribute("data-embed", JSON.stringify(made)); markHand(p, "text"); });
    else canvas.current?.insert(newEmbed(made));
    onClose();
  };
  return (
    <Dialog title="Video or web page" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); done(); }}>
        <label className="field">Paste a link, or the embed code a site gives you<textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="https://www.youtube.com/watch?v=…" autoFocus /></label>
        <p className="quiet-text">YouTube, Vimeo, Kaltura and the Internet Archive work well. Some sites do not allow being shown inside another page; try it in Present.</p>
        {problem && <Problem>{problem}</Problem>}
        <div className="row end"><Button onClick={onClose}>Cancel</Button><Button kind="main" type="submit" disabled={!text.trim()}>{old ? "Change it" : "Add to the slide"}</Button></div>
      </form>
    </Dialog>
  );
}

export function ShareDialog({ store, onClose }: { store: DeckStore; onClose: () => void }) {
  const deck = useDeck(store);
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState("");
  const [said, setSaid] = useState("");
  const link = deck.publicId ? `${location.origin}/slides/p/${deck.publicId}` : "";
  const ready = deck.slides.filter((s) => s.state === "ready");
  const unnamed = ready.filter((s) => IMAGE_WITHOUT_ALT.test(s.html)).map((s) => deck.slides.indexOf(s) + 1);
  const unchecked = ready.reduce((n, s) => n + openClaims(s.html), 0);
  const act = async (what: string, job: () => Promise<void>, after: string) => {
    setBusy(what);
    setProblem("");
    setSaid("");
    try { await job(); setSaid(after); } catch (e) { setProblem(messageOf(e)); } finally { setBusy(""); }
  };
  const publish = () => act("Publishing", async () => {
    await store.flush();
    if (store.save !== "saved") throw new Error("Your latest changes are not saved yet. Try again in a moment.");
    store.setServerFacts(await api.post<{ publicId: string; publishedAt: number }>(`/decks/${deck.id}/publish`));
  }, deck.publicId ? "The public page is up to date." : "Anyone with the link can now see the slides.");
  return (
    <Dialog title={deck.publicId ? "This presentation is public" : "Make this presentation public"} onClose={onClose}>
      <p>{deck.publicId ? "Anyone with the link can see the slides as they were when you last updated the page. Later changes stay private until you update it." : "Anyone with the link will be able to see the slides, without signing in. Your notes, sources and this editor stay private."}</p>
      {link && <div className="row"><input readOnly value={link} aria-label="Link to the public page" onFocus={(e) => e.target.select()} /><Button icon="copy" onClick={() => void navigator.clipboard.writeText(link).then(() => setSaid("Link copied."))}>Copy</Button><a className="btn plain" href={link} target="_blank" rel="noopener">Open</a></div>}
      {unnamed.length > 0 && <Problem>Images on slide {unnamed.join(", ")} need a description first. Select the image to write one.</Problem>}
      {unchecked > 0 && <p className="warn">{unchecked} {unchecked === 1 ? "fact on the slides has" : "facts on the slides have"} no source behind {unchecked === 1 ? "it" : "them"}. You can publish anyway; the slides will not say so.</p>}
      <label className="inline check"><input type="checkbox" checked={deck.indexable} onChange={(e) => store.change((d) => ({ ...d, indexable: e.target.checked }), null)} />Let search engines list it{deck.publicId ? " (takes effect when you update the page)" : ""}</label>
      <p className="quiet-text">Publish only what you have the right to share, images included.</p>
      {busy && <Working>{busy}…</Working>}
      {problem && <Problem>{problem}</Problem>}
      {said && <p role="status" className="good">{said}</p>}
      <div className="row end">
        {deck.publicId && <Button disabled={Boolean(busy)} onClick={() => void act("Stopping", async () => { await api.del(`/decks/${deck.id}/publish`); store.setServerFacts({ publicId: null, publishedAt: null }); }, "The public page is gone.")}>Stop sharing</Button>}
        <Button kind="main" disabled={Boolean(busy) || unnamed.length > 0 || !ready.length} onClick={() => void publish()}>{deck.publicId ? "Update the page" : "Make it public"}</Button>
      </div>
    </Dialog>
  );
}

export function SourcesDialog({ store, onClose }: { store: DeckStore; onClose: () => void }) {
  const deck = useDeck(store);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const add = async (files: File[]) => {
    setBusy(true);
    setProblem("");
    for (const f of files) {
      try {
        const { text } = await readFile(f);
        if (!text) throw new Error(`${f.name} has no text. To place an image, use Image above the slide.`);
        const n = Math.max(0, ...deck.sources.map((s) => Number(/^S(\d+)$/u.exec(s.id)?.[1] ?? 0)), ...store.deck.sources.map((s) => Number(/^S(\d+)$/u.exec(s.id)?.[1] ?? 0))) + 1;
        store.change((d) => ({ ...d, sources: [...d.sources, { id: `S${n}`, name: f.name, kind: "file" as const, text }] }), null);
      } catch (e) { setProblem(messageOf(e)); }
    }
    setBusy(false);
  };
  return (
    <Dialog title="Sources" onClose={onClose}>
      <p className="quiet-text">Facts on the slides are checked against these. Only you can see them.</p>
      <ul className="files">{deck.sources.map((s) => <li key={s.id}>{s.url ? <a href={s.url} target="_blank" rel="noopener noreferrer">{s.name}</a> : <span>{s.name}</span>}<Button icon="close" kind="quiet" label={`Remove ${s.name}`} onClick={() => store.change((d) => ({ ...d, sources: d.sources.filter((x) => x.id !== s.id) }), null)} /></li>)}</ul>
      <input ref={input} type="file" hidden multiple accept=".pdf,.docx,.pptx,.txt,.md,.csv" onChange={(e) => void add([...(e.target.files ?? [])])} />
      <Button icon="plus" disabled={busy} onClick={() => input.current?.click()}>Add files</Button>
      {busy && <Working>Reading…</Working>}
      {problem && <Problem>{problem}</Problem>}
    </Dialog>
  );
}
