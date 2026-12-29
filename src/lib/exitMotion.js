const POPUP =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="tooltip"], [data-popover-layer], [data-motion-exit]';
const OVERLAY_TAGS = new Set(["DIV", "ASIDE", "SECTION"]);
const FRAGILE = "canvas, iframe, video";
const FIELDS = "input, textarea, select";
const ENTER_MS = 220;
const EXIT_MS = 160;
const EASE = "cubic-bezier(0.2, 0, 0, 1)";
const PANEL_FROM = { opacity: 0, scale: "0.9" };
const POPOVER_FROM = { opacity: 0, scale: "0.92", translate: "0 -4px" };
const FADE_FROM = { opacity: 0 };
const SIDE = "[data-motion-side]";
const SIDE_FROM = { opacity: 0, translate: "-16px 0", clipPath: "inset(-32px 100% -32px 0)" };
const SIDE_TO = { clipPath: "inset(-32px -32px -32px 0)" };
const EDGE_FROM = { left: { translate: "-100% 0" }, right: { translate: "100% 0" } };

const tracked = new WeakSet();
const scrolled = new WeakMap();

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const spansViewport = (el) => {
  const rect = el.getBoundingClientRect();
  return rect.width >= window.innerWidth * 0.9 && rect.height >= window.innerHeight * 0.9;
};

const isWide = (el) => el.getBoundingClientRect().width >= window.innerWidth * 0.9;

const edgeOf = (el) => {
  const rect = el.getBoundingClientRect();
  if (rect.height < window.innerHeight * 0.9 || isWide(el)) return null;
  if (rect.left <= 1) return "left";
  if (rect.right >= window.innerWidth - 1) return "right";
  return null;
};

const panelOf = (layer) => {
  const inner = layer.matches(POPUP) ? null : layer.querySelector(POPUP);
  if (inner && !isWide(inner)) return inner;
  return [...layer.children].find((child) => !isWide(child)) || null;
};

const motionParts = (node) => {
  if (node.matches(SIDE)) return [[node, SIDE_FROM, SIDE_TO]];
  if (!spansViewport(node)) {
    const edge = edgeOf(node);
    return [[node, edge ? EDGE_FROM[edge] : POPOVER_FROM, {}]];
  }
  const panel = panelOf(node);
  if (!panel) return [[node, FADE_FROM, {}]];
  const edge = edgeOf(panel);
  return [
    [node, FADE_FROM, {}],
    [panel, edge ? EDGE_FROM[edge] : PANEL_FROM, {}],
  ];
};

const play = (node, reverse) => {
  const timing = {
    duration: reverse ? EXIT_MS : ENTER_MS,
    easing: EASE,
    fill: reverse ? "forwards" : "none",
  };
  return motionParts(node).map(([el, from, to]) =>
    el.animate(reverse ? [to, from] : [from, to], timing),
  );
};

const track = (node) => {
  if (node.nodeType !== 1 || node.hasAttribute("data-motion-ghost")) return;
  const popup = node.matches(POPUP) || node.querySelector(POPUP) !== null;
  if (!popup && !OVERLAY_TAGS.has(node.tagName)) return;
  const style = getComputedStyle(node);
  const floating = style.position === "fixed" || style.position === "absolute";
  if (!floating || (!popup && !spansViewport(node))) return;
  tracked.add(node);
  if (!reducedMotion()) play(node, false);
};

const copyFieldState = (from, to) => {
  const source = from.querySelectorAll(FIELDS);
  const target = to.querySelectorAll(FIELDS);
  source.forEach((field, index) => {
    const copy = target[index];
    if (!copy) return;
    if (field.type === "checkbox" || field.type === "radio") copy.checked = field.checked;
    else if (field.type !== "file") copy.value = field.value;
  });
};

const copyScroll = (from, to) => {
  const source = [from, ...from.querySelectorAll("*")];
  const target = [to, ...to.querySelectorAll("*")];
  source.forEach((el, index) => {
    const at = scrolled.get(el);
    if (!at || !target[index]) return;
    target[index].scrollTop = at.top;
    target[index].scrollLeft = at.left;
  });
};

const fadeOut = (node, parent, before) => {
  if (!tracked.has(node) || node.isConnected || !parent.isConnected) return;
  if (reducedMotion() || node.querySelector(FRAGILE)) return;
  const ghost = node.cloneNode(true);
  ghost.setAttribute("data-motion-ghost", "");
  ghost.setAttribute("aria-hidden", "true");
  ghost.setAttribute("inert", "");
  copyFieldState(node, ghost);
  parent.insertBefore(ghost, before && before.parentNode === parent ? before : null);
  copyScroll(node, ghost);
  const drop = () => ghost.remove();
  play(ghost, true)[0].finished.then(drop, drop);
};

const onMutations = (records) => {
  try {
    records.forEach((record) => {
      record.addedNodes.forEach(track);
      record.removedNodes.forEach((node) => {
        if (node.nodeType === 1) fadeOut(node, record.target, record.nextSibling);
      });
    });
  } catch (error) {
    console.error("Exit motion failed:", error);
  }
};

export function startExitMotion() {
  if (typeof MutationObserver === "undefined" || !Element.prototype.animate) return;
  document.addEventListener(
    "scroll",
    (event) => {
      const el = event.target;
      if (el.nodeType === 1) scrolled.set(el, { top: el.scrollTop, left: el.scrollLeft });
    },
    { capture: true, passive: true },
  );
  new MutationObserver(onMutations).observe(document.body, { childList: true, subtree: true });
}
