import { useCallback, useEffect, useLayoutEffect, useRef } from "react";

const widthNeeded = (bar) => {
  const style = getComputedStyle(bar);
  const children = [...bar.children];
  const content = children.reduce((sum, el) => sum + el.getBoundingClientRect().width, 0);
  const gaps = parseFloat(style.columnGap || 0) * Math.max(children.length - 1, 0);
  return content + gaps + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
};

export default function useTightBar() {
  const ref = useRef(null);

  const measure = useCallback(() => {
    const bar = ref.current;
    if (!bar) return;
    const fits = () => widthNeeded(bar) <= bar.clientWidth;
    bar.removeAttribute("data-tight");
    bar.setAttribute("data-measuring", "");
    if (!fits()) {
      bar.setAttribute("data-tight", "icons");
      if (!fits()) bar.setAttribute("data-tight", "stacked");
    }
    bar.removeAttribute("data-measuring");
  }, []);

  useLayoutEffect(measure);

  useEffect(() => {
    const observer = new ResizeObserver(measure);
    observer.observe(ref.current);
    document.fonts?.ready.then(measure);
    return () => observer.disconnect();
  }, [measure]);

  return ref;
}
