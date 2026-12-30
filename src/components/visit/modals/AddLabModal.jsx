import { memo, useState } from "react";
import DatePicker from "../../DatePicker.jsx";

const AddLabModal = memo(function AddLabModal({ onClose, onSubmit, existingLab = null }) {
  const isEdit = !!existingLab?.id;
  const [form, setForm] = useState({
    test_name: existingLab?.test_name || "",
    result: existingLab?.result != null ? String(existingLab.result) : "",
    unit: existingLab?.unit || "",
    test_date: existingLab?.test_date ? String(existingLab.test_date).slice(0, 10) : "",
  });
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <div className="mo open" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mbox">
        <div className="mttl">{isEdit ? "🧪 Edit Lab Value" : "🧪 Add Lab Value"}</div>
        <div className="g2">
          <div className="mf">
            <label className="ml">Test name *</label>
            <input
              className="mi"
              placeholder="e.g. TSH, Uric Acid"
              value={form.test_name}
              onChange={(e) => set("test_name", e.target.value)}
            />
          </div>
          <div className="mf">
            <label className="ml">Value *</label>
            <input
              className="mi"
              type="number"
              step="any"
              placeholder="e.g. 6.4"
              value={form.result}
              onChange={(e) => set("result", e.target.value)}
            />
          </div>
        </div>
        <div className="g2">
          <div className="mf">
            <label className="ml">Unit</label>
            <input
              className="mi"
              placeholder="e.g. µIU/mL"
              value={form.unit}
              onChange={(e) => set("unit", e.target.value)}
            />
          </div>
          <div className="mf">
            <label className="ml">Date of test</label>
            <DatePicker
              className="mi"
              value={form.test_date}
              onChange={(day) => set("test_date", day)}
              ariaLabel="Date of test"
              yearNav
            />
          </div>
        </div>
        <div className="macts">
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn-p"
            disabled={!form.test_name || !form.result}
            onClick={() => onSubmit(form, existingLab)}
          >
            {isEdit ? "Save" : "Add Value"}
          </button>
        </div>
      </div>
    </div>
  );
});

export default AddLabModal;
