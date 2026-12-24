import { useCloseShift } from "../../../queries/hooks/useBilling";
import useAuthStore from "../../../stores/authStore";
import { countedProblem, countedWarning } from "../staff/staffText";
import { noteCountTotal, noteCountUsed, SHIFT_FORM, shiftFormKey } from "./counterForm";
import { PAYMENT_MODE_LABEL } from "./lineText";
import { useSavedForm } from "./useSavedForm";

const gapOf = (amount, expected) => Number((amount - expected).toFixed(2));

const TALLY_ASK = {
  card: "Enter the total from the card machine.",
  upi: "Enter the total received in the UPI app.",
};

function tallyRow(mode, typed, expected) {
  const blank = !typed.trim();
  const problem =
    blank && expected <= 0 ? null : countedProblem(typed, { missing: TALLY_ASK[mode] });
  const counted = !blank || expected === 0;
  const amount = Number(typed || 0);
  return {
    mode,
    label: PAYMENT_MODE_LABEL[mode],
    typed,
    expected,
    amount,
    problem,
    difference: problem || !counted ? null : gapOf(amount, expected),
  };
}

export function useCloseShiftForm(shift) {
  const closeShift = useCloseShift();
  const userId = useAuthStore((s) => s.currentDoctor?.id);
  const form = useSavedForm(shiftFormKey(userId), SHIFT_FORM);
  const { counted, card, upi, note } = form.value;
  const notes = form.value.notes ?? {};
  const byNotes = noteCountUsed(notes);
  const expected = Number(shift?.expected_cash ?? 0);
  const countedAmount = byNotes ? noteCountTotal(notes) / 100 : Number(counted || 0);
  const countedError = byNotes ? null : countedProblem(counted);
  const countWarning = countedError
    ? null
    : countedWarning(Math.round(countedAmount * 100), Math.round(expected * 100));

  const rows = [
    {
      mode: "cash",
      label: PAYMENT_MODE_LABEL.cash,
      typed: counted,
      expected,
      amount: countedAmount,
      problem: countedError,
      difference: countedError ? null : gapOf(countedAmount, expected),
    },
    tallyRow("card", card, Number(shift?.tally?.card.expected ?? 0)),
    tallyRow("upi", upi, Number(shift?.tally?.upi.expected ?? 0)),
  ];

  const close = async () => {
    const tallies = Object.fromEntries(
      rows
        .filter((row) => row.mode !== "cash" && row.difference !== null)
        .map((row) => [`counted_${row.mode}`, row.amount.toFixed(2)]),
    );
    const closed = await closeShift.mutateAsync({
      ...(byNotes
        ? {
            counted_cash: countedAmount.toFixed(2),
            denominations: Object.fromEntries(
              Object.entries(notes)
                .filter(([, value]) => Number(value) > 0)
                .map(([key, value]) => [key, key === "coins" ? value : Number(value)]),
            ),
          }
        : { counted_cash: counted.trim() }),
      ...tallies,
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    form.clear();
    return closed;
  };

  return {
    form,
    note,
    byNotes,
    notes,
    rows,
    expected,
    countedAmount,
    countWarning,
    canClose: rows.every((row) => !row.problem) && !closeShift.isPending,
    pending: closeShift.isPending,
    setTyped: (mode, next) => form.set(mode === "cash" ? "counted" : mode, next),
    setNote: (next) => form.set("note", next),
    setNotes: (patch) => form.set("notes", { ...notes, ...patch }),
    clearNotes: () => form.set("notes", {}),
    close,
  };
}
