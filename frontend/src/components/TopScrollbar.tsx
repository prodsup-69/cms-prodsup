import { type RefObject, useEffect, useRef, useState } from 'react';

/**
 * A horizontal scrollbar shown above a scroll box and kept in sync with it,
 * so a wide table can be scrolled sideways without reaching its bottom edge.
 * Hidden while nothing overflows.
 */
export default function TopScrollbar({
  target,
}: {
  target: RefObject<HTMLElement | null>;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [overflows, setOverflows] = useState(false);

  useEffect(() => {
    const box = target.current;
    const top = bar.current;
    if (!box || !top) return;

    const measure = () => {
      // The box's vertical scrollbar narrows its client area; pad the inner
      // width by that much so both bars have the same scroll range.
      setWidth(box.scrollWidth + (box.offsetWidth - box.clientWidth));
      setOverflows(box.scrollWidth > box.clientWidth + 1);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    if (box.firstElementChild) ro.observe(box.firstElementChild);

    // Copying only when the positions differ stops the two from echoing.
    const follow = (from: HTMLElement, to: HTMLElement) => () => {
      if (Math.abs(to.scrollLeft - from.scrollLeft) > 1)
        to.scrollLeft = from.scrollLeft;
    };
    const fromBox = follow(box, top);
    const fromTop = follow(top, box);
    box.addEventListener('scroll', fromBox, { passive: true });
    top.addEventListener('scroll', fromTop, { passive: true });
    return () => {
      ro.disconnect();
      box.removeEventListener('scroll', fromBox);
      top.removeEventListener('scroll', fromTop);
    };
  }, [target]);

  return (
    <div
      ref={bar}
      className={`overflow-x-auto overflow-y-hidden ${overflows ? '' : 'hidden'}`}
      aria-hidden
    >
      <div style={{ width, height: 1 }} />
    </div>
  );
}
