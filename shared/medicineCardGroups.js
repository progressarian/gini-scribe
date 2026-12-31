import { MED_SLOTS, SLOT_ORDER, UNSLOTTED, WHEN_TO_TAKE_SLOT } from "./giniflowMedTiming.js";

const CARD_SLOTS = {
  fasting: { label: "Empty Stomach", icon: "sunrise" },
  before_breakfast: { label: "Before Breakfast", icon: "sunrise" },
  with_breakfast: { label: "With Breakfast", icon: "coffee" },
  after_breakfast: { label: "After Breakfast", icon: "coffee" },
  before_lunch: { label: "Before Lunch", icon: "utensils" },
  with_lunch: { label: "With Lunch", icon: "utensils" },
  after_lunch: { label: "After Lunch", icon: "utensils" },
  evening: { label: "Evening", icon: "sun" },
  before_dinner: { label: "Before Dinner", icon: "moon" },
  with_dinner: { label: "With Dinner", icon: "sunset" },
  after_dinner: { label: "After Dinner", icon: "sunset" },
  bedtime: { label: "Bedtime", icon: "moon" },
  with_meals: { label: "With Meals", icon: "utensils" },
  any_time: { label: "Anytime", icon: "clock" },
  weekly: { label: "Weekly", icon: "calendar" },
  fortnightly: { label: "Once in 14 days", icon: "calendar" },
  sos: { label: "As Needed", icon: "bell" },
  [UNSLOTTED.key]: { label: "Timing not set", icon: "alarm" },
};

const WEEKLY = /^\s*(once\s+(weekly|a\s+week)|weekly)\b/i;
const FORTNIGHTLY = /^\s*(once\s+)?(fortnightly|in\s+14\s+days|every\s+14\s+days)\b/i;

const repeatSlot = (frequency) => {
  const text = String(frequency || "");
  if (FORTNIGHTLY.test(text)) return "fortnightly";
  if (WEEKLY.test(text)) return "weekly";
  return null;
};

function timeSlotsFor(medicine) {
  const values = Array.isArray(medicine.whenToTake)
    ? medicine.whenToTake
    : medicine.whenToTake
      ? [medicine.whenToTake]
      : [];
  const slots = [
    ...new Set(
      values
        .map((v) =>
          WHEN_TO_TAKE_SLOT.get(
            String(v || "")
              .trim()
              .toLowerCase(),
          ),
        )
        .filter((k) => SLOT_ORDER.has(k)),
    ),
  ];
  if (slots.length) return slots;
  if (SLOT_ORDER.has(medicine.timingCategory)) return [medicine.timingCategory];
  return [UNSLOTTED.key];
}

export function slotsFor(medicine) {
  const repeat = repeatSlot(medicine.frequency);
  return repeat ? [repeat] : timeSlotsFor(medicine);
}

export const takeAt = (medicine) => {
  if (!repeatSlot(medicine.frequency)) return null;
  const labels = timeSlotsFor(medicine)
    .filter((k) => !["any_time", "weekly", "fortnightly", UNSLOTTED.key].includes(k))
    .map((k) => CARD_SLOTS[k]?.label)
    .filter(Boolean);
  return labels.length ? labels.join(", ") : null;
};

export function groupMedicineCard(card) {
  const seen = new Set();
  const medicines = (card?.groups || [])
    .flatMap((g) => g.medicines)
    .filter((m) => {
      const id = m.medicationId ?? `${m.name}|${m.dose}`;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  const bySlot = new Map();
  for (const medicine of medicines) {
    for (const slot of slotsFor(medicine)) {
      if (!bySlot.has(slot)) bySlot.set(slot, []);
      bySlot.get(slot).push(medicine);
    }
  }
  return [...MED_SLOTS, UNSLOTTED]
    .filter((slot) => bySlot.has(slot.key))
    .map((slot) => ({
      key: slot.key,
      label: CARD_SLOTS[slot.key].label,
      icon: CARD_SLOTS[slot.key].icon,
      medicines: bySlot.get(slot.key),
    }));
}
