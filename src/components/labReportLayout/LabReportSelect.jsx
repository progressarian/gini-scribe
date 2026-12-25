import { useId } from "react";
import Dropdown from "../ui/Dropdown.jsx";

export default function LabReportSelect({ label, ...dropdown }) {
  const id = useId();
  return (
    <div className="rxf__field">
      <label className="rxf__label" htmlFor={id} id={`${id}-label`}>
        {label}
      </label>
      <Dropdown id={id} {...dropdown} />
    </div>
  );
}
