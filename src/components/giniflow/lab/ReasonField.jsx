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
      <textarea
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
