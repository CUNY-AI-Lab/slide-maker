// Quick changes to the selected piece.
import { useEffect, useState, type RefObject } from "react";
import { parseColor } from "../engine/check";
import { Button, Menu } from "../ui/bits";
import type { CanvasHandle } from "./Canvas";
import { fontSize, kindOf, setStyle, voice } from "./pieces";

const NAMES: Record<string, string> = { "--ink": "Text color", "--accent": "First accent", "--accent-2": "Second accent", "--muted": "Quiet color", "--bg": "Background", "--panel": "Panel" };
export const toHex = (value: string) => { const c = parseColor(value); return c ? `#${c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}` : "#000000"; };

export function Colors({ label, value, vars, pick }: { label: string; value: string; vars: Record<string, string>; pick: (v: string) => void }) {
  return (
    <Menu label={label} kind="quiet" className="colors" trigger={<i style={{ background: value }} />} closeOnAction={false}>
        <div className="swatches">{Object.entries(NAMES).filter(([k]) => vars[k]).map(([k, name]) => <button key={k} type="button" title={name} aria-label={name} style={{ background: vars[k] }} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(`var(${k})`)} />)}</div>
        <label className="inline">Another color<input type="color" value={value} onChange={(e) => pick(e.target.value)} /></label>
    </Menu>
  );
}

export function Format({ canvas, selected, vars, version }: { canvas: RefObject<CanvasHandle | null>; selected: string | null; vars: Record<string, string>; version: string }) {
  const [look, setLook] = useState<{ kind: string; size: number; bold: boolean; italic: boolean; align: string; color: string; fill: string; svg: boolean } | null>(null);
  useEffect(() => {
    const read = () => {
      const p = canvas.current?.piece();
      if (!p) return setLook(null);
      const s = getComputedStyle(voice(p));
      const own = getComputedStyle(p);
      setLook({ kind: kindOf(p), size: Math.round(fontSize(p)), bold: Number(s.fontWeight) >= 600, italic: s.fontStyle === "italic", align: s.textAlign, color: toHex(s.color), fill: toHex(own.backgroundColor), svg: Boolean(p.querySelector("svg")) });
    };
    const t = requestAnimationFrame(read);
    return () => cancelAnimationFrame(t);
  }, [selected, version]);
  if (!look || !selected) return <div className="format empty"><span className="quiet-text">Select a piece to change it. Choose Edit text or press Enter to write.</span></div>;
  const typing = () => canvas.current?.piece()?.isContentEditable;
  const set = (prop: string, value: string) => canvas.current?.change((p) => setStyle(p, prop, value));
  // While writing, bold and italic apply to the words marked; otherwise to the whole piece.
  const mark = (command: "bold" | "italic", prop: string, value: string) => (typing() ? document.execCommand(command) : set(prop, value));
  const text = look.kind === "text";
  return (
    <div className="format" role="group" aria-label="Change the selected piece">
      {text && <>
        <Button kind="quiet" onClick={() => canvas.current?.edit()}>Edit text</Button>
        <label className="size"><span className="sr">Text size</span><input type="number" min={8} max={400} key={`${selected}${look.size}`} defaultValue={look.size} onBlur={(e) => Number(e.target.value) !== look.size && Number(e.target.value) >= 8 && set("font-size", `${Number(e.target.value)}px`)} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} /></label>
        <Button kind="quiet" className="b" label="Bold" on={look.bold} onMouseDown={(e) => e.preventDefault()} onClick={() => mark("bold", "font-weight", look.bold ? "400" : "700")}>B</Button>
        <Button kind="quiet" className="i" label="Italic" on={look.italic} onMouseDown={(e) => e.preventDefault()} onClick={() => mark("italic", "font-style", look.italic ? "normal" : "italic")}>I</Button>
        {(["left", "center", "right"] as const).map((a) => <Button key={a} icon={a} kind="quiet" label={`Align ${a}`} on={look.align === a || (a === "left" && look.align === "start")} onClick={() => set("text-align", a)} />)}
        <Colors label="Text color" value={look.color} vars={vars} pick={(v) => set("color", v)} />
      </>}
      {look.kind === "shape" && !look.svg && <Colors label="Fill" value={look.fill} vars={vars} pick={(v) => set("background", v)} />}
      <span className="grow" />
      <Button icon="front" kind="quiet" label="Bring to front" onClick={() => canvas.current?.order(true)} />
      <Button icon="behind" kind="quiet" label="Send to back" onClick={() => canvas.current?.order(false)} />
      <Button icon="copy" kind="quiet" label="Duplicate" onClick={() => canvas.current?.duplicate()} />
      <Button icon="trash" kind="quiet" label="Delete" onClick={() => canvas.current?.remove()} />
    </div>
  );
}
