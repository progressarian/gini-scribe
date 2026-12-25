import TextArea from "../ui/TextArea.jsx";

export default function RxField({ label, value, onChange, multiline = false, ...input }) {
  const Control = multiline ? TextArea : "input";
  return (
    <label className="rxf__field">
      <span className="rxf__label">{label}</span>
      <Control
        className={`rxf__input${multiline ? " rxf__input--multiline" : ""}`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        {...input}
      />
    </label>
  );
}
