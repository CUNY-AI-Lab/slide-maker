// The public page of a published deck. Anyone can open it; it knows nothing but the published copy.
import "./stale";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { PublicDeck } from "../../shared/types";
import "./styles.css";
import { Show } from "./view/Show";

const base = `/slides/p/${location.pathname.split("/")[3] ?? ""}`;
const assetUrl = (id: string) => `${base}/a/${id}`;
function Public() {
  const [deck, setDeck] = useState<PublicDeck | null | "gone" | "failed">(null);
  const [at, setAt] = useState(() => Math.max(0, (parseInt(location.hash.slice(1), 10) || 1) - 1));
  useEffect(() => {
    fetch(`${base}/deck.json`).then(async (r) => {
      if (!r.ok) return setDeck(r.status === 404 ? "gone" : "failed");
      const d = (await r.json()) as PublicDeck;
      document.title = d.title;
      setAt((n) => Math.min(n, d.slides.length - 1));
      setDeck(d);
    }).catch(() => setDeck("failed"));
  }, []);
  useEffect(() => {
    const hash = () => setAt(Math.max(0, (parseInt(location.hash.slice(1), 10) || 1) - 1));
    addEventListener("hashchange", hash);
    return () => removeEventListener("hashchange", hash);
  }, []);
  const go = (n: number) => { setAt(n); history.replaceState(null, "", `#${n + 1}`); };
  if (!deck) return <p className="public-note" role="status">Opening the slides…</p>;
  if (deck === "gone") return <div className="public-note"><h1>These slides are not public</h1><p>The link may be wrong, or the person who made them has stopped sharing them.</p></div>;
  if (deck === "failed") return <div className="public-note"><h1>The slides did not load</h1><p>Check your connection and reload the page.</p></div>;
  return (
    <>
      <h1 className="sr">{deck.title}</h1>
      <Show deck={deck} assetUrl={assetUrl} at={Math.min(at, deck.slides.length - 1)} go={go} ask bar />
      <footer className="public-foot">Made by a person at CUNY with CAIL Slides, a tool of the <a href="https://ailab.gc.cuny.edu">CUNY AI Lab</a>. The Lab does not review what people publish.</footer>
    </>
  );
}
createRoot(document.getElementById("root") as HTMLElement).render(<Public />);
