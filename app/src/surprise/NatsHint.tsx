import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

export function NatsHint() {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const pinned = useRef(false);
  const [open, setOpen] = useState(false);

  function position() {
    if (!trigger.current || !tip.current?.matches(":popover-open")) return;
    const anchor = trigger.current.getBoundingClientRect();
    const box = tip.current.getBoundingClientRect();
    const gutter = 8;
    const left = Math.max(
      gutter,
      Math.min(anchor.left, document.documentElement.clientWidth - box.width - gutter),
    );
    const top =
      anchor.bottom + box.height + gutter <= window.innerHeight
        ? anchor.bottom
        : Math.max(gutter, anchor.top - box.height);
    tip.current.style.left = left + "px";
    tip.current.style.top = top + "px";
  }

  useEffect(() => {
    if (!open) return;
    window.addEventListener("resize", position);
    document.addEventListener("scroll", position, true);
    return () => {
      window.removeEventListener("resize", position);
      document.removeEventListener("scroll", position, true);
    };
  }, [open]);

  function show() {
    tip.current?.showPopover();
    position();
  }

  function leave(next: EventTarget | null) {
    if (pinned.current || trigger.current?.matches(":focus-visible")) return;
    if (next instanceof Node && (tip.current?.contains(next) || trigger.current?.contains(next)))
      return;
    tip.current?.hidePopover();
  }

  return (
    <>
      <button
        className="nats-term"
        type="button"
        tabIndex={0}
        ref={trigger}
        aria-label="What are nats?"
        aria-describedby={id}
        popoverTarget={id}
        onPointerEnter={(e) => {
          if (e.pointerType === "mouse") show();
        }}
        onPointerLeave={(e) => leave(e.relatedTarget)}
        onFocus={(e) => {
          if (e.currentTarget.matches(":focus-visible")) show();
        }}
        onBlur={() => tip.current?.hidePopover()}
        onClick={(e) => {
          e.preventDefault();
          if (pinned.current && tip.current?.matches(":popover-open")) tip.current.hidePopover();
          else {
            show();
            pinned.current = true;
          }
        }}
      >
        nats
      </button>
      {createPortal(
        <div
          className="nats-tooltip"
          ref={tip}
          id={id}
          role="tooltip"
          popover="auto"
          onBeforeToggle={(e) => {
            if (e.newState === "closed") pinned.current = false;
          }}
          onToggle={(e) => setOpen(e.newState === "open")}
          onPointerLeave={(e) => leave(e.relatedTarget)}
        >
          <strong>Nat</strong> is short for <strong>natural unit of information</strong>. Higher values
          mean the token was less expected. A 10% chance gives <strong>2.30 nats</strong>. A 1% chance
          gives <strong>4.61 nats</strong>.
        </div>,
        document.body,
      )}
    </>
  );
}
