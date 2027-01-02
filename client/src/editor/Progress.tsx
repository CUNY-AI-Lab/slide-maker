import type { Deck } from "../../../shared/types";
import { Button, Icon } from "../ui/bits";

interface Props {
  deck: Deck;
  review: () => void;
  busy: Record<string, string>;
  making: boolean;
  error: string;
  disabled: boolean;
  retry: () => void;
  stop: () => void;
  open: (id: string) => void;
}

/** A saved slide can still be under review. Only an active call can report work in progress. */
export function Progress({ deck, review, busy, making, error, disabled, retry, stop, open }: Props) {
  const { slides } = deck;
  const total = slides.length;
  const ready = slides.filter((s) => s.state === "ready").length;
  const failed = slides.findIndex((s) => s.state === "failed");
  const incomplete = total - ready;
  const active = making && !error;
  const reviewing = active && !incomplete && Object.values(busy).includes("Checking");
  const paused = !active && incomplete > 0;
  const issue = !active && (failed >= 0 || error);
  const headline = issue ? error || `Slide ${failed + 1} failed.`
    : paused ? "Slide creation paused."
    : reviewing ? "Checking the last slides."
    : active && incomplete ? "Making slides." : "";
  const count = `${ready} of ${total} ${total === 1 ? "slide" : "slides"} ready`;
  return (
    <section className={`progress ${issue ? "issue" : paused ? "paused" : active ? "active" : "complete"}`} aria-label="Slide progress">
      <div className="progress-copy">
        {issue && <strong role="alert">{headline}</strong>}
        <p role="status" aria-atomic="true">
          {active ? <span className="spin" aria-hidden="true" /> : !issue && !paused && <Icon name="check" />}
          <span>{!issue && headline && <strong>{headline} </strong>}{count}{paused && `. ${incomplete} unfinished.`}</span>
        </p>
      </div>
      <progress max={total} value={ready} aria-label="Slides ready" />
      {active && <Button onClick={stop}>Stop</Button>}
      {paused && <div className="row">
        {failed >= 0 && <button type="button" className="link" onClick={() => open(slides[failed]!.id)}>View slide {failed + 1}</button>}
        <Button kind="main" disabled={disabled} onClick={retry}>{failed >= 0 ? "Retry unfinished slides" : "Resume"}</Button>
      </div>}
      <button type="button" className="link review-plan" onClick={review} aria-haspopup="dialog">Plan and questions</button>
    </section>
  );
}
