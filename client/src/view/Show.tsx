// Full-window showing: used to present, and as the public page.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PublicDeck } from "../../../shared/types";
import { formatValue, parseChart } from "../engine/charts";
import { cleanFragment } from "../engine/clean";
import { parseEmbed } from "../engine/embeds";
import { H, W } from "../engine/slide";
import { Button } from "../ui/bits";
import { fit, SlideView, useSize } from "../ui/SlideView";
import { Embeds } from "./Embeds";

/** Reflow the words at the reader's text size, without slide CSS or private notes. */
export function SlideText({ slide, assets }: { slide: PublicDeck["slides"][number]; assets: PublicDeck["assets"] }) {
  const text = useMemo(() => {
    const fragment = cleanFragment(slide.html);
    for (const image of fragment.querySelectorAll("img")) {
      image.replaceWith(image.alt || assets.find((a) => a.id === image.dataset.asset)?.alt || "");
    }
    for (const piece of fragment.querySelectorAll("[data-chart]")) {
      const chart = parseChart(piece.getAttribute("data-chart"));
      if (chart) piece.textContent = chart.labels.map((label, i) =>
        [label, ...chart.series.map((s) => `${s.name} ${formatValue(s.values[i] ?? 0, chart.unit)}`.trim())].join(" · ")
      ).join("\n");
    }
    for (const piece of fragment.querySelectorAll("[data-embed]")) {
      const embed = parseEmbed(piece.getAttribute("data-embed"));
      if (embed) piece.textContent = `${embed.title} ${embed.url}`;
    }
    for (const part of fragment.querySelectorAll("br, div, p, h1, h2, h3, h4, h5, h6, li, tr, text, figcaption, [data-piece]")) part.after("\n");
    for (const cell of fragment.querySelectorAll("th, td")) cell.after("\t");
    return fragment.textContent?.replace(/\n{3,}/gu, "\n\n").trim() || slide.title || "This slide has no text.";
  }, [slide, assets]);
  return <p className="slide-text">{text}</p>;
}

interface Props { deck: PublicDeck; assetUrl: (id: string) => string; at: number; go: (n: number) => void; onExit?: () => void; ask: boolean; bar?: boolean }
export function Show({ deck, assetUrl, at, go, onExit, ask, bar = false }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [stage, size] = useSize<HTMLDivElement>();
  const [previews, gridSize] = useSize<HTMLElement>();
  const [grid, setGrid] = useState(false);
  const [reading, setReading] = useState(false);
  const reader = useRef<HTMLElement>(null);
  const slide = deck.slides[at];
  const width = fit(size.width, size.height);
  const last = deck.slides.length - 1;
  const move = useCallback((d: number) => go(Math.max(0, Math.min(last, at + d))), [at, go, last]);
  const full = () => (document.fullscreenElement ? document.exitFullscreen() : box.current?.requestFullscreen?.())?.catch(() => undefined);
  const title = `Slide ${at + 1} of ${last + 1}. ${slide?.title ?? ""}`;
  const wasGrid = useRef(false);
  useLayoutEffect(() => {
    if (grid) box.current?.querySelector<HTMLElement>(".show-grid [aria-current=true]")?.focus();
    else if (reading) reader.current?.focus();
    else if (wasGrid.current) box.current?.querySelector<HTMLElement>(".toggle-grid")?.focus();
    wasGrid.current = grid;
  }, [grid, reading]);
  useLayoutEffect(() => {
    if (reader.current) reader.current.scrollTop = 0;
  }, [slide?.id]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.defaultPrevented) return;
      const target = e.composedPath()[0] as HTMLElement;
      const button = target.closest?.("button, a");
      if (e.key === "Escape") grid ? setGrid(false) : onExit?.();
      else if (e.key === "g") setGrid((g) => !g);
      else if (e.key === "f") void full();
      else if (grid) {
        const items = Array.from(box.current?.querySelectorAll<HTMLButtonElement>(".show-grid button") ?? []);
        const current = items.indexOf(document.activeElement as HTMLButtonElement);
        const n = current < 0 ? at : current;
        const cols = items.filter((item) => item.offsetTop === items[0]?.offsetTop).length;
        const next = { ArrowRight: n + 1, ArrowLeft: n - 1, ArrowUp: n - cols, ArrowDown: n + cols, Home: 0, End: last }[e.key];
        if (next === undefined) return;
        items[Math.max(0, Math.min(last, next))]?.focus();
      } else if (reading && target.closest?.(".show-text") && !["ArrowRight", "ArrowLeft"].includes(e.key)) return;
      else if (["ArrowRight", "ArrowDown", "PageDown"].includes(e.key) || (e.key === " " && !button)) move(1);
      else if (["ArrowLeft", "ArrowUp", "PageUp"].includes(e.key)) move(-1);
      else if (e.key === "Home") go(0);
      else if (e.key === "End") go(last);
      else return;
      e.preventDefault();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [move, go, last, onExit, grid, at, reading]);
  const touch = useRef<{ x: number; y: number } | null>(null);
  return (
    <div ref={box} className={`show ${bar ? "with-bar" : ""}`}>
      {grid ? (
        <main className="show-grid" aria-label="All slides" ref={previews}>
          {deck.slides.map((s, i) => (
            <button type="button" key={s.id} aria-current={i === at} onClick={() => { go(i); setGrid(false); }}>
              <div inert aria-hidden="true"><SlideView look={deck} slide={s} assets={deck.assets} assetUrl={assetUrl} width={Math.min(280, gridSize.width || 280)} /></div>
              <span>Slide {i + 1}. {s.title}</span>
            </button>
          ))}
        </main>
      ) : reading && slide ? (
        <main ref={reader} className="show-text" tabIndex={0} aria-label={title}>
          <SlideText slide={slide} assets={deck.assets} />
        </main>
      ) : (
        <div ref={stage} className="show-stage"
          onPointerDown={(e) => { touch.current = e.isPrimary && e.button === 0 ? { x: e.clientX, y: e.clientY } : null; }}
          onPointerCancel={() => { touch.current = null; }}
          onPointerUp={(e) => {
            const from = touch.current;
            touch.current = null;
            if (!from || getSelection()?.toString() || (e.nativeEvent.composedPath() as HTMLElement[]).some((el) => el.localName === "a" || el.localName === "button")) return;
            const dx = e.clientX - from.x, dy = e.clientY - from.y;
            if (e.pointerType === "touch" && Math.abs(dx) > Math.max(50, Math.abs(dy))) move(dx < 0 ? 1 : -1);
            else if (e.pointerType === "mouse" && Math.hypot(dx, dy) < 5) move(e.clientX < innerWidth / 3 ? -1 : 1);
          }}>
          {slide && size.width > 0 && (
            <main key={slide.id} className="show-slide" style={{ width, height: (width * H) / W }} aria-label={title}>
              <SlideView look={deck} slide={slide} assets={deck.assets} assetUrl={assetUrl} width={width} />
              <Embeds html={slide.html} width={width} ask={ask} />
            </main>
          )}
        </div>
      )}
      <nav className="show-bar" aria-label="Slides">
        <Button icon="back" kind="quiet" label="Previous slide" disabled={at === 0} onClick={() => move(-1)} />
        <span role="status" aria-atomic="true"><span className="sr">Slide </span>{at + 1} of {last + 1}<span className="sr">. {slide?.title}</span></span>
        <Button icon="back" className="flip" kind="quiet" label="Next slide" disabled={at === last} onClick={() => move(1)} />
        <span className="grow show-title">{deck.title}</span>
        <Button kind="quiet" className="toggle-grid" onClick={() => setGrid(!grid)}>{grid ? "One slide" : "All slides"}</Button>
        <Button icon="text" kind="quiet" label="Text view" className="toggle-text" on={reading && !grid} onClick={() => { setReading(grid || !reading); setGrid(false); }}><span>Text<span> view</span></span></Button>
        {onExit ? <Button icon="close" kind="quiet" label="Exit presentation" onClick={onExit} />
          : document.fullscreenEnabled && <Button icon="full" kind="quiet" label="Toggle full screen" onClick={() => void full()} />}
      </nav>
    </div>
  );
}
