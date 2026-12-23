const FOCUSABLE = "button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])";

const focusablesIn = (box) =>
  [...(box?.querySelectorAll(FOCUSABLE) ?? [])].filter(
    (el) => !el.matches(":disabled") && el.getClientRects().length > 0,
  );

export const focusFirst = (box) => focusablesIn(box)[0]?.focus();

export function keepTabInside(box, e) {
  if (e.key !== "Tab") return;
  const list = focusablesIn(box);
  if (!list.length) return;
  const first = list[0];
  const last = list[list.length - 1];
  const active = document.activeElement;
  const outside = !box.contains(active);
  if (e.shiftKey ? active === first || outside : active === last || outside) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  }
}
