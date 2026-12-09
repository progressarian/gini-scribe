import { useId } from "react";
import { MEDICINE_REMARKS, REMARK_MAX } from "../../config/medicineRemarks";
import { hasRemark, toggleRemark } from "../../lib/medicineRemarks";

export default function RemarksField({ value, onChange }) {
  const headId = useId();

  return (
    <>
      <label className="rx-wide">
        Remarks
        <input
          className="cp-inp"
          maxLength={REMARK_MAX}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
      <div className="rx-timings" role="group" aria-labelledby={headId}>
        <span className="rx-timings__head" id={headId}>
          Quick remarks<em>tap to add or remove</em>
        </span>
        <div className="rx-timings__chips">
          {MEDICINE_REMARKS.map((preset) => {
            const on = hasRemark(value, preset);
            const next = toggleRemark(value, preset);
            return (
              <button
                key={preset}
                type="button"
                aria-pressed={on}
                className={`tst-chip${on ? " on" : ""}`}
                disabled={next.length > REMARK_MAX && !on}
                onClick={() => onChange(next)}
              >
                {preset}
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}
