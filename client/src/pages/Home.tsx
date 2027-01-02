import { useEffect, useRef, useState } from "react";
import type { Asset, DeckMeta, DeckRow, SessionInfo, Source } from "../../../shared/types";
import { api, messageOf } from "../api";
import logo from "../assets/logos/cail-horizontal-color.svg";
import logoDark from "../assets/logos/cail-horizontal-white.svg";
import { ACCEPT, isPptx, readFile, type ReadFile } from "../files/read";
import { storeImage } from "../images";
import { go, intent } from "../route";
import { blankSlide } from "../store";
import { Button, dateText, Dialog, dollars, Problem, Working } from "../ui/bits";

type PptxUse = "edit" | "redesign" | "material";
interface Held { key: string; file: File; read?: ReadFile; problem?: string }

const create = (meta: Partial<DeckMeta>) => api.post<{ id: string }>("/decks", meta);

export function Home({ session }: { session: SessionInfo | null }) {
  const [brief, setBrief] = useState("");
  const [files, setFiles] = useState<Held[]>([]);
  const [model, setModel] = useState("");
  const [search, setSearch] = useState(true);
  const [use, setUse] = useState<PptxUse>("redesign");
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState("");
  const [over, setOver] = useState(false);
  const pick = useRef<HTMLInputElement>(null);
  const models = session?.models ?? [];
  const chosen = models.find((m) => m.id === model) ?? models[0];
  const decks = files.filter((f) => isPptx(f.file));
  const importing = decks.length === 1 && use !== "material";
  const reading = files.some((f) => !f.read && !f.problem);

  const add = (list: Iterable<File>) => {
    for (const file of list) {
      const key = crypto.randomUUID();
      setFiles((f) => [...f, { key, file }]);
      readFile(file).then(
        (read) => setFiles((f) => f.map((h) => (h.key === key ? { ...h, read } : h))),
        (e: unknown) => setFiles((f) => f.map((h) => (h.key === key ? { ...h, problem: messageOf(e) } : h))),
      );
    }
  };

  const start = async () => {
    setProblem("");
    try {
      if (importing) {
        const file = decks[0]?.file as File;
        setBusy("Reading your PowerPoint");
        const { importPptx } = await import("../files/pptx");
        const { id } = await create({ title: file.name.replace(/\.pptx$/iu, ""), model: chosen?.id ?? "" });
        try {
          const assets: Asset[] = [];
          const seen = new Map<string, Promise<string | null>>();
          const result = await importPptx(await file.arrayBuffer(), {
            image: (name, blob, crop, alt) => {
              const key = `${name}|${JSON.stringify(crop)}`;
              let held = seen.get(key);
              if (!held) seen.set(key, (held = storeImage(id, blob, name, { alt, from: file.name, crop }).then((a) => { assets.push(a); return a.id; }, () => null)));
              return held;
            },
            progress: (n, total) => setBusy(`Bringing in slide ${n} of ${total}`),
          });
          const sources: Source[] = files.filter((f) => f.read?.text && f.file !== file).map((f, i) => ({ id: `S${i + 1}`, name: f.file.name, kind: "file", text: f.read?.text ?? "" }));
          await api.patch(`/decks/${id}`, { baseRev: 1, meta: { title: result.title, vars: result.vars, assets, sources, importNotes: result.notes, brief }, slides: result.slides, order: result.slides.map((s) => s.id) });
        } catch (e) {
          await api.del(`/decks/${id}`).catch(() => undefined);
          throw e;
        }
        intent.current = { deck: id, redesign: use === "redesign", wish: brief };
        return go(`/d/${id}`);
      }
      setBusy("Starting");
      const good = files.filter((f) => f.read);
      const sources: Source[] = good.filter((f) => f.read?.text).map((f, i) => ({ id: `S${i + 1}`, name: f.file.name, kind: "file", text: f.read?.text ?? "" }));
      const { id } = await create({ brief: brief.trim() || "Make a presentation from the material.", sources, model: chosen?.id ?? "", search });
      const assets: Asset[] = [];
      const images = good.flatMap((f) => f.read?.images ?? []);
      for (const [n, image] of images.entries()) {
        setBusy(`Storing image ${n + 1} of ${images.length}`);
        const stored = await storeImage(id, image.blob, image.name, image.from ? { from: image.from } : {}).catch(() => null);
        if (stored) assets.push(stored);
      }
      if (assets.length) await api.patch(`/decks/${id}`, { baseRev: 1, meta: { assets } });
      go(`/d/${id}`);
    } catch (e) {
      setProblem(messageOf(e));
      setBusy("");
    }
  };
  const blank = async () => {
    setBusy("Starting");
    try {
      const { id } = await create({ model: chosen?.id ?? "" });
      const slide = blankSlide({ html: '<div data-piece="text" data-id="title" style="position:absolute;left:96px;top:280px;width:1088px;height:auto;margin:0;font-size:72px;font-weight:700;line-height:1.1;font-family:var(--font-head)">Your title</div>', title: "Your title" });
      await api.patch(`/decks/${id}`, { baseRev: 1, slides: [slide], order: [slide.id] });
      go(`/d/${id}`);
    } catch (e) {
      setProblem(messageOf(e));
      setBusy("");
    }
  };

  const quota = session?.quota;
  return (
    <div className="home" onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={(e) => e.currentTarget === e.target && setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}>
      <header className="home-head">
        <a href="/" aria-label="CUNY AI Lab tools"><picture><source srcSet={logoDark} media="(prefers-color-scheme: dark)" /><img src={logo} alt="CUNY AI Lab" height="36" /></picture></a>
        <span className="app-name">Slides</span><span className="chip">Beta</span>
        <span className="grow" />
        {quota && <span className="quiet-text">{dollars(quota.remaining).replace("about ", "")} of your allowance left</span>}
      </header>
      <main>
        <h1>What is the presentation?</h1>
        <form className={`composer ${over ? "over" : ""}`} onSubmit={(e) => { e.preventDefault(); void start(); }}>
          <label className="sr" htmlFor="brief">Describe the presentation</label>
          <textarea id="brief" rows={6} value={brief} onChange={(e) => setBrief(e.target.value)} placeholder={importing ? "Anything to keep in mind? You can leave this empty." : "Say what it is about, who will be in the room and how long you have. Or paste an outline, a draft or your notes."} />
          {files.length > 0 && (
            <ul className="files">
              {files.map((f) => (
                <li key={f.key} className={f.problem ? "bad" : ""}>
                  <span>{f.file.name}</span>
                  <small>{f.problem ?? (f.read ? "" : "Reading…")}</small>
                  <Button icon="close" kind="quiet" label={`Remove ${f.file.name}`} onClick={() => setFiles(files.filter((x) => x.key !== f.key))} />
                </li>
              ))}
            </ul>
          )}
          {decks.length === 1 && (
            <fieldset className="choice">
              <legend>What should happen to {decks[0]?.file.name}?</legend>
              {([["redesign", "Redesign it", "Same words, numbers and images, in a new design. You can keep any original slide."], ["edit", "Open it as it is", "Your slides, close to how they look now, ready to edit."], ["material", "Use it as material", "Read it, and make a new presentation from it."]] as const).map(([v, name, what]) => (
                <label key={v}><input type="radio" name="use" checked={use === v} onChange={() => setUse(v)} /><span><strong>{name}</strong>{what}</span></label>
              ))}
            </fieldset>
          )}
          <div className="composer-row">
            <input ref={pick} type="file" multiple accept={ACCEPT} hidden onChange={(e) => { add(e.target.files ?? []); e.target.value = ""; }} />
            <Button icon="plus" onClick={() => pick.current?.click()}>Add files</Button>
            {models.length > 1 && (
              <label className="inline">Model
                <select value={chosen?.id ?? ""} onChange={(e) => setModel(e.target.value)}>
                  {models.map((m) => <option key={m.id} value={m.id}>{m.name}{m.note ? ` (${m.note})` : ""}</option>)}
                </select>
              </label>
            )}
            {!importing && !files.length && <label className="inline check"><input type="checkbox" checked={search} onChange={(e) => setSearch(e.target.checked)} />Look things up on the web</label>}
            <span className="grow" />
            <Button kind="main" type="submit" disabled={Boolean(busy) || reading || (!brief.trim() && !files.some((f) => f.read)) || (!session && !(importing && use === "edit"))}>{importing ? (use === "redesign" ? "Redesign it" : "Open it") : "Plan the slides"}</Button>
          </div>
          {busy && <Working>{busy}…</Working>}
          {problem && <Problem>{problem}</Problem>}
        </form>
        <p className="quiet-text">PDF, Word, PowerPoint, text and images. Files are read on your computer. What you write, the text, and small copies of images go to an open model that keeps no record of them. Please do not add student records or other confidential information. <button type="button" className="link" disabled={Boolean(busy)} onClick={() => void blank()}>Start with an empty slide instead</button></p>
        <Decks />
      </main>
    </div>
  );
}

function Decks() {
  const [decks, setDecks] = useState<DeckRow[] | null>(null);
  const [problem, setProblem] = useState("");
  const [gone, setGone] = useState<DeckRow | null>(null);
  const load = () => api.get<{ decks: DeckRow[] }>("/decks").then((r) => setDecks(r.decks), (e: unknown) => setProblem(messageOf(e)));
  useEffect(() => void load(), []);
  if (problem) return <Problem>{problem}</Problem>;
  if (!decks?.length) return null;
  const soon = (d: DeckRow) => d.deleteAfter - Date.now() < 45 * 86_400_000;
  return (
    <section className="decks" aria-labelledby="decks">
      <h2 id="decks">Your presentations</h2>
      <ul>
        {decks.map((d) => (
          <li key={d.id}>
            <a href={`/slides/d/${d.id}`} onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go(`/d/${d.id}`); }}>{d.title}</a>
            <span className="quiet-text">{d.slideCount} {d.slideCount === 1 ? "slide" : "slides"}, {soon(d) ? <strong>deleted on {dateText(d.deleteAfter)} unless you open it</strong> : `opened ${dateText(d.lastActiveAt)}`}</span>
            {d.publicId && <a className="chip" href={`/slides/p/${d.publicId}`} target="_blank" rel="noopener">Public</a>}
            <Button icon="trash" kind="quiet" label={`Delete ${d.title}`} onClick={() => setGone(d)} />
          </li>
        ))}
      </ul>
      {gone && (
        <Dialog title="Delete this presentation?" onClose={() => setGone(null)}>
          <p>“{gone.title}” and its images will be deleted for good{gone.publicId ? ", and its public page will stop working" : ""}.</p>
          <div className="row end"><Button onClick={() => setGone(null)}>Keep it</Button><Button kind="danger" onClick={() => void api.del(`/decks/${gone.id}`).then(load, (e: unknown) => setProblem(messageOf(e))).finally(() => setGone(null))}>Delete it</Button></div>
        </Dialog>
      )}
    </section>
  );
}
