import { useId, useState } from "react";
import {
  DEFAULT_RX_BAND_COLOR,
  RX_COLOR_PATTERN,
  rxBandColors,
} from "../../../shared/rxLetterhead.js";
import TubeHexInput from "../labLabels/TubeHexInput.jsx";

export default function RxColorField({ label, value, onChange }) {
  const id = useId();
  const [typing, setTyping] = useState(null);

  const change = (next) => {
    const valid = RX_COLOR_PATTERN.test(next);
    setTyping(valid ? null : next);
    if (valid) onChange(next);
  };

  return (
    <div className="rxf__field">
      <label className="rxf__label" htmlFor={id}>
        {label}
      </label>
      <div className="rxf__colorRow">
        <TubeHexInput
          id={id}
          value={typing ?? value}
          onChange={change}
          onBlur={() => setTyping(null)}
          pickerLabel={`Pick the ${label.toLowerCase()}`}
          codeClass="rxf__input"
          placeholder={DEFAULT_RX_BAND_COLOR}
          aria-describedby={`${id}-hint`}
        />
        <button
          type="button"
          className="rxf__reset"
          disabled={value === DEFAULT_RX_BAND_COLOR && typing === null}
          onClick={() => change(DEFAULT_RX_BAND_COLOR)}
        >
          Reset to navy
        </button>
      </div>
      <p className="rxf__hint" id={`${id}-hint`}>
        {typing === null
          ? "Click the colour box to open the picker, or type a code. Text turns light or dark to stay readable."
          : "Finish the code, for example #0E2240. An incomplete code is not used."}
      </p>
      {rxBandColors(value).darkText && (
        <p className="rxf__warn">
          This colour prints with dark text. The built-in logo has white lettering, so check it in
          the preview or upload a darker logo.
        </p>
      )}
    </div>
  );
}
