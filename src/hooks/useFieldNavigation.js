import { useCallback } from "react";

export default function useFieldNavigation(rootRef, { stops, end, invalid }) {
  const focusOn = useCallback((element) => {
    if (!element) return false;
    element.focus();
    if (element.tagName === "INPUT") element.select();
    return true;
  }, []);

  const focusFirst = useCallback(
    (selector) => focusOn(rootRef.current?.querySelector(selector)),
    [rootRef, focusOn],
  );

  const move = useCallback(
    (from, step = 1) => {
      const list = [...(rootRef.current?.querySelectorAll(stops) || [])].filter(
        (el) => el === from || (!el.disabled && el.tabIndex !== -1),
      );
      const at = list.indexOf(from);
      if (at >= 0 && focusOn(list[at + step])) return true;
      return step > 0 && focusFirst(invalid);
    },
    [rootRef, stops, invalid, focusOn, focusFirst],
  );

  const onKeyDown = useCallback(
    (e) => {
      if (e.key !== "Enter" || e.defaultPrevented || e.nativeEvent.isComposing) return;
      if (!e.target.matches(stops)) return;
      if (e.repeat) {
        e.preventDefault();
        return;
      }
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        if (!focusFirst(`${end}:not(:disabled)`)) focusFirst(invalid);
        return;
      }
      if (e.target.tagName === "BUTTON") return;
      e.preventDefault();
      move(e.target, e.shiftKey ? -1 : 1);
    },
    [stops, end, invalid, move, focusFirst],
  );

  const onWheel = useCallback((e) => {
    if (e.target.type === "number" && document.activeElement === e.target) e.target.blur();
  }, []);

  return { onKeyDown, onWheel, move, focusFirst };
}
