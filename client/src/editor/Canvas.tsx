// The stage. The slide is drawn in its shadow root; handles and guides are drawn over it by the page.
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { Slide } from "../../../shared/types";
import { cleanFragment, fragmentHtml } from "../engine/clean";
import { verifyClaims } from "../engine/facts";
import { boxOf, newId, storedHtml } from "../engine/freeze";
import { findPiece, markHand } from "../engine/merge";
import { checkSlide } from "../engine/check";
import { drawSlide, H, settle, W } from "../engine/slide";
import { useDeck, type DeckStore } from "../store";
import { kindOf, place, type Piece } from "./pieces";

export interface CanvasHandle {
  piece(): Piece | null;
  /** Changes the selected piece and saves. */
  change(work: (piece: Piece, section: HTMLElement) => void, tag?: string): void;
  insert(html: string): void;
  remove(): void;
  duplicate(): void;
  order(front: boolean): void;
  edit(): void;
}
interface Props { store: DeckStore; slide: Slide; width: number; selected: string | null; select: (id: string | null) => void; onFiles: (files: File[]) => void; onDouble: (piece: Piece) => void; locked: boolean }
type Box = { left: number; top: number; width: number; height: number; angle: number };
const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
const CLIP = "application/x-cail-piece";
const NAMES: Record<string, string> = { text: "Text", image: "Image", chart: "Chart", diagram: "Diagram", shape: "Shape", embed: "Embed" };

export const Canvas = forwardRef<CanvasHandle, Props>(function Canvas({ store, slide, width, selected, select, onFiles, onDouble, locked }, ref) {
  const deck = useDeck(store);
  const host = useRef<HTMLDivElement>(null);
  const section = useRef<HTMLElement | null>(null);
  const held = useRef("");
  const editing = useRef<Piece | null>(null);
  // While the pointer is captured for a drag, click events no longer say which piece they are on.
  const pressed = useRef<Piece | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [typing, setTyping] = useState(false);
  const [guides, setGuides] = useState<Array<["x" | "y", number]>>([]);
  const k = width / W;
  const found = useCallback(() => (selected && section.current ? findPiece(section.current, selected) : null), [selected]);
  const measure = useCallback(() => {
    const p = found();
    setBox(p && section.current ? boxOf(p, section.current) : null);
  }, [found]);

  // Redraw when the stored slide is not what is on the stage (undo, a model's change, another slide).
  const key = `${slide.id}|${slide.html}|${slide.css}|${slide.bg}`;
  useLayoutEffect(() => {
    if (!host.current) return;
    const active = host.current.shadowRoot?.activeElement;
    const focusId = active?.getAttribute("data-id");
    if (key !== held.current) editing.current = null;
    held.current = key;
    if (editing.current) return;
    setTyping(false);
    const s = drawSlide(host.current, deck, slide, store.drawOptions(true));
    section.current = s;
    for (const p of s.querySelectorAll<HTMLElement>(":scope > [data-piece]")) {
      p.tabIndex = 0;
      if (p.localName !== "svg" && p.localName !== "img") {
        p.setAttribute("role", "group");
        const hint = kindOf(p) === "text" ? "Enter to edit. " : "";
        p.setAttribute("aria-label", `${NAMES[kindOf(p)] ?? "Piece"}. ${hint}Arrow keys to move.`);
      }
    }
    if (focusId) findPiece(s, focusId)?.focus({ preventScroll: true });
    measure();
    void settle(s).then(() => section.current === s && measure());
  }, [key, deck.css, deck.vars, deck.assets]);
  useLayoutEffect(measure, [measure, width]);

  const commit = useCallback((tag = "") => {
    const s = section.current;
    if (!s) return;
    verifyClaims(s, store.deck.sources);
    const html = storedHtml(s);
    if (html === store.slide(slide.id)?.html) return measure();
    held.current = `${slide.id}|${html}|${slide.css}|${slide.bg}`;
    const heading = [...s.querySelectorAll<HTMLElement>('[data-piece="text"]')].sort((a, b) => parseFloat(getComputedStyle(b).fontSize) - parseFloat(getComputedStyle(a).fontSize))[0]?.textContent?.trim();
    store.patchSlide(slide.id, (old) => ({ html, flags: checkSlide(s), ...(!old.title || !old.plan ? { title: (heading ?? old.title).slice(0, 300) } : {}) }), tag);
    measure();
  }, [slide.id, slide.css, slide.bg, store, measure]);

  const stopTyping = useCallback(() => {
    const p = editing.current;
    if (!p) return;
    editing.current = null;
    p.removeAttribute("contenteditable");
    setTyping(false);
    if (!p.textContent?.trim() && !p.querySelector("img")) {
      store.patchSlide(slide.id, (s) => ({ deleted: [...new Set([...s.deleted, p.dataset.id ?? ""])].slice(-500) }), null);
      p.remove();
      select(null);
    } else markHand(p, "text");
    commit();
  }, [commit, select, slide.id, store]);
  const startTyping = useCallback((p: Piece, point?: { x: number; y: number }) => {
    if (kindOf(p) !== "text" || locked) return onDouble(p);
    editing.current = p;
    if (!p.style.display.includes("flex") && !p.querySelector("table")) p.style.height = "auto";
    p.contentEditable = "true";
    p.spellcheck = true;
    setTyping(true);
    // An element that already has focus gets no caret until it is focused again.
    p.blur();
    p.focus({ preventScroll: true });
    const root = host.current?.shadowRoot;
    const spot = point && root && document.caretPositionFromPoint?.(point.x, point.y, { shadowRoots: [root] });
    const marked = getSelection();
    if (spot && p.contains(spot.offsetNode)) marked?.collapse(spot.offsetNode, spot.offset);
    else marked?.selectAllChildren(p);
  }, [locked, onDouble]);
  useEffect(() => stopTyping, [slide.id]);

  const redraw = () => { held.current = ""; };
  useImperativeHandle(ref, () => ({
    piece: found,
    change(work, tag) {
      const p = found();
      if (!p || !section.current) return;
      work(p, section.current);
      if (!tag) redraw();
      const s = section.current;
      verifyClaims(s, store.deck.sources);
      store.patchSlide(slide.id, { html: storedHtml(s), flags: checkSlide(s) }, tag ?? "");
      measure();
    },
    insert(html) {
      const s = section.current;
      if (!s) return;
      const safe = cleanFragment(html);
      const el = safe.firstElementChild as HTMLElement | null;
      if (!el?.dataset.piece) return;
      stopTyping();
      store.patchSlide(slide.id, (old) => ({ html: old.html + fragmentHtml(safe), state: "ready" }));
      select(el.dataset.id ?? null);
    },
    remove() {
      const p = found();
      if (!p || locked) return;
      p.remove();
      select(null);
      store.patchSlide(slide.id, (s) => ({ html: storedHtml(section.current as HTMLElement), flags: checkSlide(section.current as HTMLElement), deleted: [...s.deleted, p.dataset.id ?? ""].slice(-500) }));
      host.current?.focus();
    },
    duplicate() {
      const p = found();
      if (p) this.insert(copyOf(p));
    },
    order(front) {
      const p = found();
      const s = section.current;
      if (!p || !s) return;
      if (front) s.append(p);
      else s.prepend(p);
      markHand(p, "pos");
      commit();
    },
    edit() {
      const p = found();
      if (p) startTyping(p);
    },
  }), [found, commit, slide.id, store, locked, select, startTyping, stopTyping, measure]);

  const copyOf = (p: Piece) => {
    const c = document.createElement("section");
    c.append(p.cloneNode(true));
    const el = c.firstElementChild as HTMLElement;
    el.dataset.id = newId();
    place(el, { left: parseFloat(p.style.left) + 24, top: parseFloat(p.style.top) + 24 });
    return storedHtml(c);
  };

  /** Edges and centers of the slide and of other pieces that a moving box sticks to. */
  const snap = (b: Box, sides: { x: number[]; y: number[] }) => {
    const lines = { x: [0, W / 2, W], y: [0, H / 2, H] };
    for (const p of section.current?.querySelectorAll<HTMLElement>(":scope > [data-piece]") ?? []) {
      if (p.dataset.id === selected || !section.current) continue;
      const o = boxOf(p, section.current);
      lines.x.push(o.left, o.left + o.width / 2, o.left + o.width);
      lines.y.push(o.top, o.top + o.height / 2, o.top + o.height);
    }
    const best = (axis: "x" | "y", start: number, size: number) => {
      let out: [number, number] | null = null;
      for (const part of sides[axis]) for (const line of lines[axis]) {
        const d = line - (start + size * part);
        if (Math.abs(d) < 6 / k && (!out || Math.abs(d) < Math.abs(out[0]))) out = [d, line];
      }
      return out;
    };
    return { x: best("x", b.left, b.width), y: best("y", b.top, b.height) };
  };

  const drag = (e: React.PointerEvent, p: Piece, handle: (typeof HANDLES)[number] | "move") => {
    if (!section.current || e.button) return;
    const from = boxOf(p, section.current);
    const original = p.style.cssText;
    const hand = p.getAttribute("data-hand");
    const text = kindOf(p) === "text";
    const keep = ["image", "embed"].includes(kindOf(p)) && handle.length === 2;
    const ratio = from.width / from.height;
    let moved = false;
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => {
      const dx = (m.clientX - e.clientX) / k;
      const dy = (m.clientY - e.clientY) / k;
      if (!moved && Math.hypot(dx, dy) < 4 / k) return;
      moved = true;
      const b = { ...from };
      const shown: typeof guides = [];
      if (handle === "move") {
        b.left += m.shiftKey && Math.abs(dx) < Math.abs(dy) ? 0 : dx;
        b.top += m.shiftKey && Math.abs(dx) >= Math.abs(dy) ? 0 : dy;
        const s = m.altKey ? { x: null, y: null } : snap(b, { x: [0, 0.5, 1], y: [0, 0.5, 1] });
        if (s.x) { b.left += s.x[0]; shown.push(["x", s.x[1]]); }
        if (s.y) { b.top += s.y[0]; shown.push(["y", s.y[1]]); }
        place(p, { left: b.left, top: b.top });
      } else {
        if (handle.includes("e")) b.width = Math.max(20, from.width + dx);
        if (handle.includes("s")) b.height = Math.max(8, from.height + dy);
        if (handle.includes("w")) { b.width = Math.max(20, from.width - dx); b.left = from.left + from.width - b.width; }
        if (handle.includes("n")) { b.height = Math.max(8, from.height - dy); b.top = from.top + from.height - b.height; }
        if (keep && !m.shiftKey) {
          b.height = b.width / ratio;
          if (handle.includes("n")) b.top = from.top + from.height - b.height;
        }
        if (text && handle.length === 1 && "ew".includes(handle) && !p.style.display.includes("flex")) {
          place(p, { left: b.left, width: b.width });
          p.style.height = "auto";
        } else place(p, { left: b.left, top: b.top, width: b.width, height: b.height });
      }
      setGuides(shown);
      measure();
    };
    const up = (event: PointerEvent) => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
      target.removeEventListener("pointercancel", up);
      setGuides([]);
      if (!moved) return;
      if (event.type === "pointercancel") {
        if (section.current?.contains(p)) {
          p.style.cssText = original;
          if (hand === null) p.removeAttribute("data-hand");
          else p.setAttribute("data-hand", hand);
          measure();
        }
        return;
      }
      // A chart is drawn for its box, so it is drawn again at the new size.
      if (kindOf(p) === "chart") { redraw(); store.patchSlide(slide.id, { html: storedHtml(section.current as HTMLElement) }); }
      else commit();
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
    target.addEventListener("pointercancel", up);
  };

  const pieceIn = (e: { nativeEvent: Event }) => (e.nativeEvent.composedPath() as HTMLElement[]).find((el) => section.current && el.parentElement === section.current && el.hasAttribute("data-piece")) ?? null;
  const keys = (e: React.KeyboardEvent) => {
    const p = found();
    if (editing.current) {
      if (e.key === "Escape") { const was = editing.current; stopTyping(); was.focus(); e.preventDefault(); }
      e.stopPropagation();
      return;
    }
    if (!p || locked) return;
    const d = e.shiftKey ? 10 : 1;
    const by: Record<string, [number, number]> = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] };
    const step = by[e.key];
    if (step) { place(p, { left: parseFloat(p.style.left) + step[0], top: parseFloat(p.style.top) + step[1] }); commit(`nudge-${p.dataset.id}`); }
    else if (e.key === "Enter") startTyping(p);
    else if (e.key === "Delete" || e.key === "Backspace") { p.remove(); select(null); store.patchSlide(slide.id, (s) => ({ html: storedHtml(section.current as HTMLElement), deleted: [...s.deleted, p.dataset.id ?? ""].slice(-500) })); }
    else if (e.key === "Escape") select(null);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  useEffect(() => {
    const field = (e: Event) => (e.composedPath()[0] as HTMLElement)?.closest?.("input, textarea, select, [contenteditable]");
    const copy = (e: ClipboardEvent) => {
      const p = found();
      // Native selections, including questions and review text outside the canvas, always win.
      if (!getSelection()?.isCollapsed || document.activeElement !== host.current) return;
      if (!p || field(e) || editing.current || !e.clipboardData || document.querySelector("dialog[open]")) return;
      const c = document.createElement("section");
      c.append(p.cloneNode(true));
      e.clipboardData.setData(CLIP, storedHtml(c));
      e.clipboardData.setData("text/plain", p.textContent ?? "");
      e.preventDefault();
      if (e.type === "cut") { p.remove(); select(null); commit(); }
    };
    const paste = (e: ClipboardEvent) => {
      if (!e.clipboardData || document.querySelector("dialog[open]")) return;
      if (editing.current) {
        e.preventDefault();
        document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
        return;
      }
      if (field(e) || locked || (document.activeElement !== host.current && document.activeElement !== document.body)) return;
      const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
      const held = e.clipboardData.getData(CLIP);
      const text = e.clipboardData.getData("text/plain").trim();
      if (files.length) onFiles(files);
      else if (held) {
        const t = document.createElement("template");
        t.innerHTML = held;
        const el = t.content.firstElementChild as HTMLElement | null;
        if (el) (ref as React.RefObject<CanvasHandle | null>).current?.insert(copyOf(el));
      } else if (text) {
        const el = document.createElement("div");
        el.textContent = text;
        const html = `<div data-piece="text" data-id="${newId()}" data-hand="text pos style" style="position:absolute;left:240px;top:200px;width:800px;height:auto;margin:0;font-size:28px;line-height:1.35">${el.innerHTML.replace(/\n/gu, "<br>")}</div>`;
        (ref as React.RefObject<CanvasHandle | null>).current?.insert(html);
      } else return;
      e.preventDefault();
    };
    document.addEventListener("copy", copy);
    document.addEventListener("cut", copy);
    document.addEventListener("paste", paste);
    return () => { document.removeEventListener("copy", copy); document.removeEventListener("cut", copy); document.removeEventListener("paste", paste); };
  });

  return (
    <div className="canvas" style={{ width, height: H * k }} onKeyDown={keys}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); onFiles([...e.dataTransfer.files]); }}>
      <div ref={host} className="canvas-host" style={{ transform: `scale(${k})` }} tabIndex={-1}
        onPointerDown={(e) => {
          const p = (pressed.current = pieceIn(e));
          if (editing.current) { if (p === editing.current) return; stopTyping(); }
          select(p?.dataset.id ?? null);
          // Text under a new selection must not be painted as selected while dragging.
          if (p && !locked) {
            e.preventDefault();
            p.focus({ preventScroll: true });
            // A first touch selects without moving the piece while the page scrolls.
            if (e.pointerType !== "touch" || selected === p.dataset.id) drag(e, p, "move");
          }
        }}
        onDoubleClick={(e) => { const p = pressed.current; if (p && !editing.current) startTyping(p, { x: e.clientX, y: e.clientY }); }}
        onClick={(e) => (e.nativeEvent.composedPath() as HTMLElement[]).some((el) => el.localName === "a") && e.preventDefault()}
        onFocus={(e) => { const p = pieceIn(e); if (p && !editing.current && p.dataset.id !== selected) select(p.dataset.id ?? null); }}
        onInput={() => {
          const p = editing.current;
          if (!p) return;
          markHand(p, "text");
          commit(`write-${slide.id}-${p.dataset.id}`);
        }}
        onBlur={(e) => { if (editing.current && !(e.relatedTarget as HTMLElement | null)?.closest?.(".format")) setTimeout(() => editing.current && host.current?.shadowRoot?.activeElement !== editing.current && !document.activeElement?.closest(".format") && stopTyping(), 0); }}
      />
      {guides.map(([axis, v]) => <i key={axis} className={`guide ${axis}`} style={axis === "x" ? { left: v * k } : { top: v * k }} />)}
      {box && (
        <div className={`frame ${typing ? "typing" : ""}`} style={{ left: box.left * k, top: box.top * k, width: box.width * k, height: box.height * k, rotate: `${box.angle}deg` }}>
          {!typing && !locked && HANDLES.map((h) => <i key={h} className={`handle ${h}`} onPointerDown={(e) => { e.stopPropagation(); e.preventDefault(); const p = found(); if (p) drag(e, p, h); }} />)}
        </div>
      )}
    </div>
  );
});
