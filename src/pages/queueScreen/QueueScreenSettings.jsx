import { useEffect, useId, useRef, useState } from "react";
import { Minus, Plus, RotateCcw, Settings, X } from "lucide-react";
import Ico from "../../components/giniflow/Ico";
import {
  QUEUE_COLUMN_CHOICES,
  QUEUE_SCREEN_DEFAULTS,
  QUEUE_SCREEN_LIMITS,
  QUEUE_SCREEN_PARTS,
} from "../../hooks/useQueueScreenSettings";

function Slider({ label, unit, hint, less, more, value, limits, onChange }) {
  const id = useId();
  return (
    <div className="qs-set__group">
      <div className="qs-set__label">
        <label htmlFor={id}>{label}</label>
        <output htmlFor={id}>
          {value} {unit}
        </output>
      </div>
      <div className="qs-set__slide">
        <button
          type="button"
          aria-label={less}
          disabled={value <= limits.min}
          onClick={() => onChange(value - limits.step)}
        >
          <Ico as={Minus} size={16} />
        </button>
        <input
          id={id}
          type="range"
          {...limits}
          value={value}
          aria-valuetext={`${value} ${unit}`}
          style={{ "--fill": `${((value - limits.min) / (limits.max - limits.min)) * 100}%` }}
          onChange={(e) => onChange(Number(e.target.value))}
        />
        <button
          type="button"
          aria-label={more}
          disabled={value >= limits.max}
          onClick={() => onChange(value + limits.step)}
        >
          <Ico as={Plus} size={16} />
        </button>
      </div>
      {hint && <p>{hint}</p>}
    </div>
  );
}

function Choices({ legend, hint, options, value, onChange }) {
  const name = useId();
  return (
    <fieldset className="qs-set__group">
      <legend>{legend}</legend>
      <div className="qs-set__choices" style={{ "--choices": options.length }}>
        {options.map((option) => (
          <label key={option.label}>
            <input
              type="radio"
              name={name}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
      {hint && <p>{hint}</p>}
    </fieldset>
  );
}

const COLUMN_OPTIONS = QUEUE_COLUMN_CHOICES.map((value) => ({ value, label: value || "Auto" }));
const PAGE_OPTIONS = [
  { value: true, label: "Automatic" },
  { value: false, label: "By hand" },
];

export default function QueueScreenSettings({ settings, onChange }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const panelId = useId();

  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (e) => !rootRef.current?.contains(e.target) && setOpen(false);
    const onKeyDown = (e) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="qs-set" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="qs-tool"
        aria-label="Screen settings"
        title="Screen settings"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
      >
        <Ico as={Settings} size={18} />
      </button>
      {open && (
        <section id={panelId} className="qs-set__panel" aria-label="Screen settings">
          <header>
            <h2>Screen settings</h2>
            <button type="button" aria-label="Close settings" onClick={close}>
              <Ico as={X} size={18} />
            </button>
          </header>
          <div className="qs-set__body">
            <Slider
              label="Patients at a time"
              unit="patients"
              hint="Fewer patients makes the text bigger."
              less="Fewer patients"
              more="More patients"
              value={settings.perScreen}
              limits={QUEUE_SCREEN_LIMITS.perScreen}
              onChange={(perScreen) => onChange({ perScreen })}
            />
            <Choices
              legend="Columns"
              options={COLUMN_OPTIONS}
              value={settings.columns}
              onChange={(columns) => onChange({ columns })}
            />
            <Choices
              legend="Page change"
              hint={
                settings.autoPage
                  ? "Pages change by themselves when all patients do not fit."
                  : "Stays on one page. Use the arrows above the list to change it."
              }
              options={PAGE_OPTIONS}
              value={settings.autoPage}
              onChange={(autoPage) => onChange({ autoPage })}
            />
            {settings.autoPage && (
              <Slider
                label="Change page every"
                unit="seconds"
                less="Change page sooner"
                more="Change page later"
                value={settings.seconds}
                limits={QUEUE_SCREEN_LIMITS.seconds}
                onChange={(seconds) => onChange({ seconds })}
              />
            )}
            <fieldset className="qs-set__group">
              <legend>Show on screen</legend>
              <div className="qs-set__parts">
                {QUEUE_SCREEN_PARTS.map(({ key, label }) => (
                  <label key={key}>
                    <input
                      type="checkbox"
                      checked={settings.show[key]}
                      onChange={(e) =>
                        onChange({ show: { ...settings.show, [key]: e.target.checked } })
                      }
                    />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
          <footer>
            <p>Saved on this screen only</p>
            <button type="button" onClick={() => onChange(QUEUE_SCREEN_DEFAULTS)}>
              <Ico as={RotateCcw} size={14} /> Reset
            </button>
          </footer>
        </section>
      )}
    </div>
  );
}
