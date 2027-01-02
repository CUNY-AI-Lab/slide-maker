// The speaker's window: notes, clock and the next slide, kept in step with the audience's window.
import { useEffect, useRef, useState } from "react";
import type { Deck } from "../../../shared/types";
import { api, messageOf } from "../api";
import { Button, Problem, Working } from "../ui/bits";
import { fit, SlideView, useSize } from "../ui/SlideView";

export default function Speaker({ id }: { id: string }) {
  const [deck, setDeck] = useState<Deck | null>(null);
  const [error, setError] = useState("");
  const [at, setAt] = useState(0);
  const [start, setStart] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const channel = useRef<BroadcastChannel | null>(null);
  const [box, size] = useSize<HTMLDivElement>();
  const [nextBox, nextSize] = useSize<HTMLDivElement>();
  useEffect(() => {
    api.get<Deck>(`/decks/${id}`).then(setDeck, (e: unknown) => setError(messageOf(e)));
    const c = channel.current = new BroadcastChannel(`slides-${id}`);
    c.onmessage = (e: MessageEvent<{ at?: number }>) => typeof e.data.at === "number" && setAt(e.data.at);
    c.postMessage({ hello: true });
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => { clearInterval(tick); c.close(); };
  }, [id]);
  const slides = deck?.slides.filter((s) => s.state === "ready") ?? [];
  const move = (n: number) => {
    const to = Math.max(0, Math.min(slides.length - 1, n));
    setAt(to);
    channel.current?.postMessage({ at: to });
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const target = e.composedPath()[0] as HTMLElement;
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (target.closest?.(".speaker-notes") && !["ArrowRight", "ArrowLeft"].includes(e.key)) return;
      if (["ArrowRight", "ArrowDown", "PageDown"].includes(e.key) || (e.key === " " && !target.closest?.("button, a"))) move(at + 1);
      else if (["ArrowLeft", "ArrowUp", "PageUp"].includes(e.key)) move(at - 1);
      else return;
      e.preventDefault();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  });
  if (error) return <Problem>{error}</Problem>;
  if (!deck) return <Working>Opening your notes…</Working>;
  const seconds = Math.max(0, Math.floor((now - start) / 1000));
  const url = (a: string) => `/slides/api/decks/${id}/assets/${a}`;
  const view = (n: number, width: number) => slides[n] && <SlideView look={deck} slide={slides[n]} assets={deck.assets} assetUrl={url} width={width} label={slides[n].title} />;
  return (
    <main className="speaker" aria-label="Speaker view">
      <div className="speaker-now" ref={box}>{size.width > 0 && view(at, fit(size.width, size.height))}</div>
      <aside aria-label="Timer and next slide">
        <div className="row"><strong className="clock">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</strong><Button kind="quiet" onClick={() => setStart(Date.now())}>Restart the clock</Button></div>
        <p>Next</p>
        <div ref={nextBox} className="speaker-next">{slides[at + 1] ? nextSize.width > 0 && view(at + 1, Math.min(nextSize.width, 300)) : <p className="quiet-text">This is the last slide.</p>}</div>
      </aside>
      <div className="speaker-notes" role="region" aria-label="Notes for this slide" tabIndex={0}>{slides[at]?.notes || "No notes for this slide."}</div>
      <nav className="row" aria-label="Slides"><Button onClick={() => move(at - 1)} disabled={!at}>Previous</Button><span role="status">{at + 1} of {slides.length}<span className="sr">. {slides[at]?.title}</span></span><Button kind="main" onClick={() => move(at + 1)} disabled={at >= slides.length - 1}>Next</Button></nav>
    </main>
  );
}
