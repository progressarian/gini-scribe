import { moActions } from "../../src/lib/moActions.js";

let failed = 0;
const check = (label, got, want) => {
  const ok = Object.entries(want).every(([k, v]) => got[k] === v);
  if (!ok) failed++;
  console.log(
    `${ok ? "PASS" : "FAIL"}  ${label}\n      want ${JSON.stringify(want)}\n      got  ${JSON.stringify(got)}`,
  );
};

console.log("MO desk");
check("hand over and close offered without a plan", moActions(), {
  showHandOver: true,
  closeDisabled: false,
  note: null,
});
check("own-prescription desk -> finalize only", moActions({ finalizeHere: true }), {
  showHandOver: false,
  closeDisabled: false,
  note: null,
});

console.log("\nNext visit");
check("no next visit -> close disabled, told why", moActions({ hasNextVisit: false }), {
  closeDisabled: true,
  note: "Set the next visit before closing this patient",
});
check(
  "no next visit at own-prescription desk -> finalize wording",
  moActions({ finalizeHere: true, hasNextVisit: false }),
  { closeDisabled: true, note: "Set the next visit before finalizing" },
);

console.log(failed ? `\n${failed} FAILED` : "\nAll passed");
process.exit(failed ? 1 : 0);
