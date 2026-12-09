import { useCallback, useEffect, useRef, useState } from "react";

const START_DISTANCE = 4;
const INTERACTIVE = "button, a, input, select, textarea, label, [contenteditable='true']";

const targetIndex = (rects, from, dy) => {
  const center = rects[from].top + rects[from].height / 2 + dy;
  let to = from;
  for (let i = from + 1; i < rects.length; i += 1) {
    if (center > rects[i].top + rects[i].height / 2) to = i;
  }
  for (let i = from - 1; i >= 0; i -= 1) {
    if (center < rects[i].top + rects[i].height / 2) to = i;
  }
  return to;
};

export default function useSortableRows(ids, onMove, enabled = true) {
  const [drag, setDrag] = useState(null);
  const press = useRef(null);
  const nodes = useRef(new Map());
  const idsRef = useRef(ids);
  const onMoveRef = useRef(onMove);
  idsRef.current = ids;
  onMoveRef.current = onMove;

  const rowRef = useCallback(
    (id) => (node) => {
      if (node) nodes.current.set(id, node);
      else nodes.current.delete(id);
    },
    [],
  );

  const onPointerDown = (id) => (e) => {
    if (!enabled || e.button !== 0 || e.target.closest(INTERACTIVE)) return;
    const from = idsRef.current.indexOf(id);
    if (from < 0) return;
    press.current = { id, from, to: from, startY: e.clientY, rects: null, shift: 0 };
    setDrag({ id, from, to: from, dy: 0, shift: 0, lifted: false });
  };

  const active = !!drag;
  useEffect(() => {
    if (!active) return undefined;
    const finish = (commit) => {
      const p = press.current;
      press.current = null;
      document.body.classList.remove("is-sorting-rows");
      setDrag(null);
      if (commit && p?.rects && p.to !== p.from) {
        const order = idsRef.current;
        onMoveRef.current(order[p.from], order[p.to], p.from, p.to);
      }
    };
    const onPointerMove = (e) => {
      const p = press.current;
      if (!p) return;
      const dy = e.clientY - p.startY;
      if (!p.rects) {
        if (Math.abs(dy) < START_DISTANCE) return;
        p.rects = idsRef.current.map((rowId) => nodes.current.get(rowId)?.getBoundingClientRect());
        if (p.rects.some((r) => !r)) return finish(false);
        const next = p.rects[p.from + 1] || p.rects[p.from - 1];
        const gap = next
          ? Math.max(
              0,
              next.top > p.rects[p.from].top
                ? next.top - p.rects[p.from].bottom
                : p.rects[p.from].top - next.bottom,
            )
          : 0;
        p.shift = p.rects[p.from].height + gap;
        document.body.classList.add("is-sorting-rows");
      }
      e.preventDefault();
      p.to = targetIndex(p.rects, p.from, dy);
      setDrag({ id: p.id, from: p.from, to: p.to, dy, shift: p.shift, lifted: true });
    };
    const onPointerUp = () => finish(true);
    const onCancel = () => finish(false);
    const onKeyDown = (e) => {
      if (e.key === "Escape") finish(false);
    };
    window.addEventListener("pointermove", onPointerMove, { passive: false });
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", onCancel);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onCancel);
      document.body.classList.remove("is-sorting-rows");
    };
  }, [active]);

  const rowState = (index) => {
    if (!drag) return { pressed: false, lifted: false, style: undefined };
    const self = ids[index] === drag.id;
    if (!drag.lifted) return { pressed: self, lifted: false, style: undefined };
    if (self)
      return { pressed: false, lifted: true, style: { transform: `translateY(${drag.dy}px)` } };
    const { from, to, shift } = drag;
    const offset =
      from < to && index > from && index <= to
        ? -shift
        : to < from && index >= to && index < from
          ? shift
          : 0;
    return { pressed: false, lifted: false, style: { transform: `translateY(${offset}px)` } };
  };

  return { sorting: !!drag?.lifted, rowRef, onPointerDown, rowState };
}
