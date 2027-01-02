import { useEffect, useRef } from "react";
import type { Deck, Slide } from "../../../shared/types";
import { openClaims } from "../engine/facts";
import { Button, Icon, Menu } from "../ui/bits";
import { SlideView } from "../ui/SlideView";

interface Props {
  deck: Deck;
  index: number;
  busy: Record<string, string>;
  locked: boolean;
  assetUrl: (id: string) => string;
  open: (id: string) => void;
  move: (id: string, to: number) => void;
  copy: (s: Slide) => void;
  remove: (s: Slide) => void;
  add: () => void;
  drop: (files: File[], id: string) => void;
}

export function SlideNav({ deck, index, busy, locked, assetUrl, open, move, copy, remove, add, drop }: Props) {
  const { slides } = deck;
  const current = slides[index]!;
  const rail = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const item = rail.current?.children[index] as HTMLElement | undefined;
    const panel = rail.current?.parentElement;
    if (!item || !panel?.clientHeight) return;
    const a = item.getBoundingClientRect(), b = panel.getBoundingClientRect();
    if (a.top < b.top || a.bottom > b.bottom) panel.scrollTop += a.top - b.top - 8;
  }, [index, current.id]);

  const status = (s: Slide) => busy[s.id] ?? (s.state === "failed" ? "Failed" : s.state !== "ready" ? "Unfinished" : openClaims(s.html) || s.flags.length ? "Review needed" : "");
  const label = (s: Slide, i: number) => [`Slide ${i + 1}`, s.title, status(s)].filter(Boolean).join(", ");
  const moveBy = (by: number) => move(current.id, Math.max(0, Math.min(slides.length - 1, index + by)));
  return (
    <nav className="rail" aria-label="Slides">
      <div className="compact-nav">
        <Button icon="back" kind="quiet" label="Previous slide" disabled={index === 0} onClick={() => open(slides[index - 1]!.id)} />
        <select aria-label="Go to slide" value={current.id} onChange={(e) => open(e.target.value)}>
          {slides.map((s, i) => <option key={s.id} value={s.id}>{label(s, i)}</option>)}
        </select>
        <Button icon="back" className="flip" kind="quiet" label="Next slide" disabled={index === slides.length - 1} onClick={() => open(slides[index + 1]!.id)} />
        <Button icon="plus" label="Add slide" disabled={locked} onClick={add} />
        <Menu label="Slide actions" kind="quiet" trigger={<Icon name="dots" />}>
          <button type="button" disabled={locked || !index} onClick={() => moveBy(-1)}>Move slide earlier</button>
          <button type="button" disabled={locked || index === slides.length - 1} onClick={() => moveBy(1)}>Move slide later</button>
          <button type="button" disabled={locked} onClick={() => copy(current)}>Duplicate slide</button>
          <button type="button" disabled={locked} onClick={() => remove(current)}>Delete slide</button>
        </Menu>
      </div>
      <ol ref={rail}>
        {slides.map((s, i) => (
          <li key={s.id} className={i === index ? "on" : ""} draggable={!locked}
            onDragStart={(e) => e.dataTransfer.setData("text/x-slide", s.id)}
            onDragOver={(e) => { e.preventDefault(); e.currentTarget.classList.add("over"); }} onDragLeave={(e) => e.currentTarget.classList.remove("over")}
            onDrop={(e) => {
              e.preventDefault(); e.currentTarget.classList.remove("over");
              const id = e.dataTransfer.getData("text/x-slide");
              if (id && !locked) move(id, i);
              else if (!id && s.state === "ready") drop([...e.dataTransfer.files].filter((f) => f.type.startsWith("image/")), s.id);
            }}>
            <button type="button" className="thumb" aria-current={i === index ? "true" : undefined} onClick={() => open(s.id)}
              onKeyDown={(e) => {
                if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                e.preventDefault();
                const to = i + (e.key === "ArrowUp" ? -1 : 1);
                const target = slides[to];
                if (!target) return;
                if (e.altKey) { if (!locked) move(s.id, to); }
                else { open(target.id); rail.current?.querySelectorAll<HTMLButtonElement>(".thumb")[to]?.focus(); }
              }}>
              <span className="num"><span className="sr">Slide </span>{i + 1}</span>
              {s.html ? <><span className="sr">{s.title}{!busy[s.id] && status(s) ? `, ${status(s)}` : ""}</span>
                <div inert><SlideView look={deck} slide={s} assets={deck.assets} assetUrl={assetUrl} width={148} /></div></>
                : <span className={`todo ${s.state}`}>{s.state === "failed" ? "Slide failed" : s.title || "Empty"}</span>}
              {busy[s.id] && <span className="tag">{busy[s.id]}</span>}
              {!busy[s.id] && s.state === "ready" && status(s) && <span className="dot" title="Something to check" />}
            </button>
            {i === index && <span className="thumb-tools">
              <Button icon="up" kind="quiet" label="Move slide earlier" disabled={locked || !i} onClick={() => moveBy(-1)} />
              <Button icon="down" kind="quiet" label="Move slide later" disabled={locked || i === slides.length - 1} onClick={() => moveBy(1)} />
              <Button icon="copy" kind="quiet" label="Duplicate slide" disabled={locked} onClick={() => copy(s)} />
              <Button icon="trash" kind="quiet" label="Delete slide" disabled={locked} onClick={() => remove(s)} />
            </span>}
          </li>
        ))}
      </ol>
      <Button icon="plus" disabled={locked} onClick={add}>Add slide</Button>
    </nav>
  );
}
