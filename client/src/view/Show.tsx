// Full-window showing: used to present, and as the public page.
import { useCallback, useEffect, useRef, useState } from "react";
import type { PublicDeck } from "../../../shared/types";
import { H, W } from "../engine/slide";
import { Button } from "../ui/bits";
import { fit, SlideView, useSize } from "../ui/SlideView";
import { Embeds } from "./Embeds";

interface Props { deck: PublicDeck; assetUrl: (id: string) => string; at: number; go: (n: number) => void; onExit?: () => void; ask: boolean; bar?: boolean }
export function Show({ deck, assetUrl, at, go, onExit, ask, bar = false }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [stage, size] = useSize<HTMLDivElement>();
  const [grid, setGrid] = useState(false);
  const slide = deck.slides[at];
  const width = fit(size.width, size.height);
  const last = deck.slides.length - 1;
  const move = useCallback((d: number) => go(Math.max(0, Math.min(last, at + d))), [at, go, last]);
  const full = () => (document.fullscreenElement ? document.exitFullscreen() : box.current?.requestFullscreen?.())?.catch(() => undefined);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const button = (e.target as HTMLElement).closest?.("button, a");
      if (["ArrowRight", "ArrowDown", "PageDown"].includes(e.key) || (e.key === " " && !button)) move(1);
      else if (["ArrowLeft", "ArrowUp", "PageUp"].includes(e.key)) move(-1);
      else if (e.key === "Home") go(0);
      else if (e.key === "End") go(last);
      else if (e.key === "f") void full();
      else if (e.key === "g") setGrid((g) => !g);
      else if (e.key === "Escape") grid ? setGrid(false) : onExit?.();
      else return;
      e.preventDefault();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [move, go, last, onExit, grid]);
  const touch = useRef<number | null>(null);
  return (
    <div ref={box} className={`show ${bar ? "with-bar" : ""}`}>
      {grid ? (
        <div className="show-grid">
          {deck.slides.map((s, i) => (
            <button type="button" key={s.id} aria-current={i === at} onClick={() => { go(i); setGrid(false); }}>
              <SlideView look={deck} slide={s} assets={deck.assets} assetUrl={assetUrl} width={280} label={`Slide ${i + 1}: ${s.title}`} />
            </button>
          ))}
        </div>
      ) : (
        <div ref={stage} className="show-stage" onPointerDown={(e) => { touch.current = e.clientX; }} onPointerUp={(e) => {
          const from = touch.current;
          touch.current = null;
          if (from === null || (e.nativeEvent.composedPath() as HTMLElement[]).some((el) => el.localName === "a" || el.localName === "button")) return;
          const d = e.clientX - from;
          if (Math.abs(d) > 50) move(d < 0 ? 1 : -1);
          else if (e.pointerType === "mouse" && Math.abs(d) < 5 && !getSelection()?.toString()) move(e.clientX < innerWidth / 3 ? -1 : 1);
        }}>
          {slide && size.width > 0 && (
            <main key={slide.id} className="show-slide" style={{ width, height: (width * H) / W }} aria-label={`Slide ${at + 1} of ${last + 1}: ${slide.title}`}>
              <SlideView look={deck} slide={slide} assets={deck.assets} assetUrl={assetUrl} width={width} />
              <Embeds html={slide.html} width={width} ask={ask} />
            </main>
          )}
        </div>
      )}
      {bar && (
        <nav className="show-bar" aria-label="Slides">
          <Button icon="back" kind="quiet" label="Previous slide" disabled={at === 0} onClick={() => move(-1)} />
          <span aria-live="polite">{at + 1} of {last + 1}</span>
          <Button icon="back" className="flip" kind="quiet" label="Next slide" disabled={at === last} onClick={() => move(1)} />
          <span className="grow show-title">{deck.title}</span>
          <Button kind="quiet" onClick={() => setGrid(!grid)}>{grid ? "One slide" : "All slides"}</Button>
          <Button icon="full" kind="quiet" label="Full screen" onClick={() => void full()} />
        </nav>
      )}
    </div>
  );
}
