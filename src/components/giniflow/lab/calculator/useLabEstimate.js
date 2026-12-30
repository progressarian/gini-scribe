import { useMemo, useState } from "react";
import { HOME_COLLECTION_CODE } from "../../../../../shared/billingVocab.js";
import { discountProblem } from "../../../billing/counter/ManualDiscountFields";
import { PATIENT_AGE_MAX } from "./estimateLimits";

const EMPTY = {
  tests: [],
  codes: [],
  home: true,
  discount: null,
  category: "",
  age: "",
  gender: "",
};

const sameCode = (a, b) => a.toLowerCase() === b.toLowerCase();

const isAgeValid = (age) => Number(age) <= PATIENT_AGE_MAX;

const bodyOf = ({ tests, codes, home, discount, category, age, gender }) => ({
  lines: tests.map(({ item, quantity, price }) => ({
    item_id: item.id,
    quantity,
    ...(price ? { agreed_rate: price } : {}),
  })),
  codes,
  home_collection: home,
  ...(category ? { category } : {}),
  ...(age && isAgeValid(age) ? { age: Number(age) } : {}),
  ...(gender ? { gender } : {}),
  ...(discount && !discountProblem(discount)
    ? { manual_discount: { kind: discount.kind, value: discount.value.trim() } }
    : {}),
});

export default function useLabEstimate() {
  const [state, setState] = useState(EMPTY);
  const patch = (next) =>
    setState((was) => ({ ...was, ...(typeof next === "function" ? next(was) : next) }));

  const body = useMemo(() => bodyOf(state), [state]);

  return {
    ...state,
    body,
    ageProblem:
      state.age && !isAgeValid(state.age) ? `Enter an age up to ${PATIENT_AGE_MAX}.` : null,
    touched: state !== EMPTY,
    set: patch,
    clear: () => setState(EMPTY),
    addTest: (item, price = "") =>
      patch((was) =>
        was.tests.some((test) => test.item.id === item.id)
          ? {}
          : { tests: [...was.tests, { item, quantity: 1, price }] },
      ),
    removeTest: (id) => patch((was) => ({ tests: was.tests.filter((t) => t.item.id !== id) })),
    setQuantity: (id, quantity) =>
      patch((was) => ({
        tests: was.tests.map((t) => (t.item.id === id ? { ...t, quantity } : t)),
      })),
    addCode: (code) =>
      patch((was) => {
        if (sameCode(code, HOME_COLLECTION_CODE)) return { home: true };
        return was.codes.some((entered) => sameCode(entered, code))
          ? {}
          : { codes: [...was.codes, code] };
      }),
    removeCode: (code) =>
      patch((was) => ({ codes: was.codes.filter((entered) => !sameCode(entered, code)) })),
  };
}
