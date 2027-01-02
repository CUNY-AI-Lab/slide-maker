import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from "react";

const PATHS: Record<string, string> = {
  back: "M15 5l-7 7 7 7", undo: "M9 7L4 12l5 5M4 12h10a6 6 0 0 1 0 12", redo: "M15 7l5 5-5 5M20 12H10a6 6 0 0 0 0 12",
  text: "M5 6V4h14v2M12 4v16M9 20h6", image: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01", chart: "M4 20V4M4 20h16M8 16v-5M12 16V8M16 16v-3", shape: "M4 4h10v10H4zM15 9a6 6 0 1 1-6 6",
  embed: "M4 5h16v14H4zM10 9l5 3-5 3z", plus: "M12 5v14M5 12h14", close: "M6 6l12 12M18 6L6 18", trash: "M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13", copy: "M8 8h12v12H8zM4 16V4h12",
  play: "M7 5l12 7-12 7z", share: "M12 15V4M8 8l4-4 4 4M5 13v7h14v-7", download: "M12 4v11M8 11l4 4 4-4M5 20h14", left: "M4 6h16M4 12h10M4 18h13", center: "M4 6h16M7 12h10M5 18h14", right: "M4 6h16M10 12h10M7 18h13",
  front: "M12 20V8M7 13l5-5 5 5M5 4h14", behind: "M12 4v12M7 11l5 5 5-5M5 20h14", up: "M6 15l6-6 6 6", down: "M6 9l6 6 6-6", full: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5", notes: "M5 4h14v16H5zM9 9h6M9 13h6", check: "M5 12l5 5 9-10", dots: "M5 12h.01M12 12h.01M19 12h.01",
};
export const Icon = ({ name }: { name: string }) => (
  <svg className="icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={PATHS[name]} />
  </svg>
);

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { icon?: string; kind?: "main" | "plain" | "quiet" | "danger"; label?: string; on?: boolean };
export function Button({ icon, kind = "plain", label, on, children, className = "", ...rest }: ButtonProps) {
  return (
    <button type="button" className={`btn ${kind} ${children ? "" : "only-icon"} ${className}`} {...(label ? { "aria-label": label, title: label } : {})} {...(on !== undefined ? { "aria-pressed": on } : {})} {...rest}>
      {icon && <Icon name={icon} />}
      {children}
    </button>
  );
}

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog ref={ref} className={wide ? "dialog wide" : "dialog"} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose(); }} onMouseDown={(e) => e.target === ref.current && onClose()}>
      <div className="dialog-body">
        <header>
          <h2 id={id}>{title}</h2>
          <Button icon="close" kind="quiet" label="Close" onClick={onClose} />
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function Menu({ label, icon, children, kind = "plain" }: { label: string; icon?: string; children: ReactNode; kind?: ButtonProps["kind"] }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const away = (e: Event) => ref.current && !e.composedPath().includes(ref.current) && (ref.current.open = false);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !ref.current?.open) return;
      ref.current.open = false;
      ref.current.querySelector("summary")?.focus();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, []);
  return (
    <details ref={ref} className="menu">
      <summary className={`btn ${kind}`}>{icon && <Icon name={icon} />}{label}</summary>
      <div className="menu-list" onClick={(e) => (e.target as HTMLElement).closest("button") && ref.current && (ref.current.open = false)}>{children}</div>
    </details>
  );
}

export const Problem = ({ children }: { children: ReactNode }) => <p className="problem" role="alert">{children}</p>;
export const Working = ({ children }: { children: ReactNode }) => <p className="working" role="status"><span className="spin" aria-hidden="true" />{children}</p>;
export const dollars = (n: number) => (n < 0.005 ? "less than 1¢" : n < 1 ? `about ${Math.round(n * 100)}¢` : `about $${n.toFixed(2)}`);
export const dateText = (ms: number) => new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
