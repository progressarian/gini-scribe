import TextArea from "../../ui/TextArea.jsx";

export default function ReasonField({
  label,
  value,
  onChange,
  placeholder,
  maxLength = 300,
  children,
}) {
  return (
    <label className="arv-reason">
      {label}
      <TextArea
        value={value}
        maxLength={maxLength}
        rows={2}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
      />
      {children}
    </label>
  );
}
