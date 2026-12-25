import { Video } from "lucide-react";
import SwitchRow from "./SwitchRow";
import { useId } from "react";
import DatePicker from "../DatePicker.jsx";
import { followUpDueDate } from "../../../shared/followUp.js";
import { useFollowUpLoad } from "../../queries/hooks/useFollowUpLoad.js";
import "./OnlineConsultField.css";
import TextArea from "../ui/TextArea.jsx";

const QUICK = ["1 week", "2 weeks", "1 month"];
const NOTE_MAX = 300;

const todayIst = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const nextDay = (iso) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

export default function OnlineConsultField({ value, onChange, fromDate, visitId, disabled }) {
  const id = useId();
  const date = value?.date || "";
  const note = value?.note || "";
  const on = !!date;
  const from = fromDate || todayIst();
  const today = todayIst();
  const firstBookable = nextDay(from > today ? from : today);

  const load = useFollowUpLoad({
    from: date,
    to: date,
    visitId,
    mode: "online",
    enabled: !disabled && on,
  });
  const booked = date ? load.data?.days?.[date] : undefined;
  const max = load.data?.limits?.maxPerDay;
  const full = booked !== undefined && !!max && booked >= max;

  const toggle = () =>
    onChange(on ? { date: "", note: "" } : { date: followUpDueDate(from, QUICK[0]), note });

  return (
    <div className="online-consult">
      <SwitchRow
        icon={Video}
        title="Online consultation"
        hint="in addition to the clinic visit"
        checked={on}
        onToggle={toggle}
        disabled={disabled}
      />
      {on && (
        <>
          <div className="online-consult-when" role="group" aria-label="Online consultation after">
            {QUICK.map((gap) => {
              const day = followUpDueDate(from, gap);
              return (
                <button
                  type="button"
                  key={gap}
                  className={`btn-sm${day === date ? " is-on" : ""}`}
                  aria-pressed={day === date}
                  disabled={disabled}
                  onClick={() => onChange({ date: day, note })}
                >
                  After {gap}
                </button>
              );
            })}
          </div>
          <div className="lab-plan-date">
            <label htmlFor={`${id}-date`}>
              Online consultation date
              <em className="lab-plan-req" aria-hidden="true">
                {" "}
                *
              </em>
            </label>
            <DatePicker
              id={`${id}-date`}
              value={date}
              minDate={firstBookable}
              disabled={disabled}
              clearable={false}
              placeholder="Choose a date"
              aria-describedby={full ? `${id}-full` : undefined}
              onChange={(day) => day && onChange({ date: day, note })}
            />
          </div>
          {booked !== undefined && !full && (
            <span className="online-consult-load">
              {plural(booked, "other online consultation")} booked that day
            </span>
          )}
          {full && (
            <span id={`${id}-full`} className="lab-plan-need" role="alert">
              This day is full for online consultations ({booked} booked, max {max}). Pick another
              date.
            </span>
          )}
          <label className="cp-lab" htmlFor={`${id}-note`}>
            Instructions for the patient <em>— printed on the prescription</em>
          </label>
          <TextArea
            id={`${id}-note`}
            className="cp-text"
            rows={2}
            maxLength={NOTE_MAX}
            value={note}
            disabled={disabled}
            placeholder="e.g. Keep a fasting glucose chart daily and share it at the online consultation"
            onChange={(e) => onChange({ date, note: e.target.value })}
          />
        </>
      )}
    </div>
  );
}
