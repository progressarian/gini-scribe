import { useEffect, useRef } from "react";
import "./Checkbox.css";

export default function Checkbox({ checked, indeterminate = false, onChange, ...rest }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current.indeterminate = indeterminate;
  }, [indeterminate, checked]);
  return (
    <input
      {...rest}
      ref={ref}
      type="checkbox"
      className="ui-check"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
    />
  );
}
