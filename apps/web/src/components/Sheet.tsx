import { useEffect, useRef, useState, type ReactNode, type TouchEvent } from "react";

interface Props {
  label: string;
  onClose: () => void;
  /** Pinned below the scrolling part, e.g. the "Got it" button. */
  footer: ReactNode;
  children: ReactNode;
}

const CLOSE_DISTANCE = 120; // px pulled down
const FLICK_SPEED = 0.6; // px per ms

/**
 * A bottom sheet: scrolls when its content is long (with a hint that there's more),
 * keeps its footer in view, and can be pulled down to close.
 */
export function Sheet({ label, onClose, footer, children }: Props) {
  const body = useRef<HTMLDivElement>(null);
  const gesture = useRef<{ y: number; t: number; active: boolean } | null>(null);
  const dragRef = useRef(0);
  const [drag, setDrag] = useState(0);
  const [animate, setAnimate] = useState(false);
  const [closing, setClosing] = useState(false);
  const [more, setMore] = useState(false);

  const updateMore = () => {
    const el = body.current;
    if (el) setMore(el.scrollTop + el.clientHeight < el.scrollHeight - 8);
  };

  useEffect(() => {
    updateMore();
    window.addEventListener("resize", updateMore);
    return () => window.removeEventListener("resize", updateMore);
  }, []);

  const setDragTo = (px: number) => {
    dragRef.current = px;
    setDrag(px);
  };

  const close = () => {
    setAnimate(true);
    setClosing(true);
    setTimeout(onClose, 200);
  };

  const onTouchStart = (e: TouchEvent) => {
    const fromHandle = (e.target as HTMLElement).closest(".sheet-grabber") !== null;
    const atTop = (body.current?.scrollTop ?? 0) <= 0;
    gesture.current = { y: e.touches[0]!.clientY, t: performance.now(), active: fromHandle || atTop };
    setAnimate(false);
  };

  const onTouchMove = (e: TouchEvent) => {
    const g = gesture.current;
    if (!g?.active) return;
    const dy = e.touches[0]!.clientY - g.y;
    // Scrolling the content up: hand the gesture to the scroll instead.
    if (dragRef.current === 0 && dy < 0) {
      g.active = false;
      return;
    }
    setDragTo(Math.max(0, dy));
  };

  const onTouchEnd = () => {
    const g = gesture.current;
    gesture.current = null;
    if (!g?.active || dragRef.current === 0) return;
    const speed = dragRef.current / Math.max(1, performance.now() - g.t);
    if (dragRef.current > CLOSE_DISTANCE || (dragRef.current > 40 && speed > FLICK_SPEED)) {
      close();
    } else {
      setAnimate(true);
      setDragTo(0);
    }
  };

  const offset = closing ? "100%" : `${drag}px`;

  return (
    <div
      className="sheet-backdrop"
      style={{ opacity: closing ? 0 : 1 - Math.min(drag / 600, 0.6), transition: animate ? "opacity 0.2s" : "none" }}
      onClick={close}
    >
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={label}
        style={{ transform: `translateY(${offset})`, transition: animate ? "transform 0.2s ease-out" : "none" }}
        onClick={(e) => e.stopPropagation()}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
      >
        <div className="sheet-grabber" aria-hidden="true" />
        <div className="sheet-scroll">
          <div className="sheet-body" ref={body} onScroll={updateMore}>
            {children}
          </div>
          <div className={`sheet-fade${more ? " visible" : ""}`} aria-hidden="true" />
          {more && (
            <button
              type="button"
              className="sheet-more"
              onClick={() => body.current?.scrollBy({ top: body.current.clientHeight * 0.7, behavior: "smooth" })}
            >
              More
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M6 9l6 6 6-6" />
              </svg>
            </button>
          )}
        </div>
        <div className="sheet-footer">{footer}</div>
      </div>
    </div>
  );
}
