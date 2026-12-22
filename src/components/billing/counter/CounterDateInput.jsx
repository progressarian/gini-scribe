import DatePicker from "../../DatePicker";

const DATE_STYLE = {
  height: 32,
  padding: "0 28px 0 32px",
  borderRadius: 6,
  borderColor: "var(--bd2)",
  fontSize: 12.5,
  color: "var(--ink)",
};

export default function CounterDateInput({ clearable = false, ...props }) {
  return (
    <DatePicker
      yearNav
      clearable={clearable}
      placeholder="Choose a date"
      style={clearable ? DATE_STYLE : { ...DATE_STYLE, padding: "0 8px 0 32px" }}
      {...props}
    />
  );
}
