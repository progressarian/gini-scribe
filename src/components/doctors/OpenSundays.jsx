import { useCallback, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import LoadingRows from "../giniflow/LoadingRows.jsx";
import api from "../../services/api";
import { qk } from "../../queries/keys";
import { FOLLOW_UP_LOAD_KEY } from "../../queries/hooks/useFollowUpLoad";
import { toast } from "../../stores/uiStore";
import ConfirmModal from "../ui/ConfirmModal";
import InfoTip from "../ui/InfoTip.jsx";
import CustomCalendar from "../ui/CustomCalendar";
import useDismissOnOutside from "../../hooks/useDismissOnOutside";
import { doctorLabel } from "../../../shared/labOnly.js";

const dayLabel = (day) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

const errorOf = (e, fallback) => e?.response?.data?.error || fallback;

const isSunday = (day) => new Date(`${day}T00:00:00Z`).getUTCDay() === 0;

export default function OpenSundays({ doctorId, doctor, onEditSchedule }) {
  const queryClient = useQueryClient();
  const [extra, setExtra] = useState("");
  const [extraError, setExtraError] = useState(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const pickerRef = useRef(null);
  const triggerRef = useRef(null);
  const closeCalendar = useCallback(() => setCalendarOpen(false), []);
  useDismissOnOutside(pickerRef, closeCalendar, calendarOpen);
  const [pending, setPending] = useState(null);
  const [closing, setClosing] = useState(null);
  const [actionError, setActionError] = useState(null);

  const key = qk.openSundays.doctor(doctorId);
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: key,
    queryFn: () => api.get(`/api/doctors/${doctorId}/open-sundays`).then((r) => r.data),
  });

  const sundays = data?.sundays ?? [];
  const canOpen = !!data?.hasSundayHours;
  const firstSunday = sundays[0]?.date;
  const doctorName = doctorLabel(doctor?.name) || "this doctor";

  const settle = (result) => {
    queryClient.setQueryData(key, result);
    queryClient.invalidateQueries({ queryKey: qk.ghm.any.availability });
    queryClient.invalidateQueries({ queryKey: FOLLOW_UP_LOAD_KEY });
  };

  const open = async (date) => {
    setPending(date);
    setActionError(null);
    try {
      const { data: result } = await api.post(`/api/doctors/${doctorId}/open-sundays`, { date });
      settle(result);
      toast(`${dayLabel(date)} opened for ${doctorName}.`, "success");
      return true;
    } catch (e) {
      toast(errorOf(e, "Could not open this Sunday. Try again."), "error");
      queryClient.invalidateQueries({ queryKey: key });
      return false;
    } finally {
      setPending(null);
    }
  };

  const close = async () => {
    const date = closing.date;
    setPending(date);
    setActionError(null);
    try {
      const { data: result } = await api.post(
        `/api/doctors/${doctorId}/open-sundays/${date}/close`,
        { confirm: true },
      );
      settle(result);
      setClosing(null);
      toast(`${dayLabel(date)} closed for ${doctorName}.`, "success");
    } catch (e) {
      setActionError(errorOf(e, "Could not close this Sunday. Try again."));
      queryClient.invalidateQueries({ queryKey: key });
    } finally {
      setPending(null);
    }
  };

  const openExtra = async (e) => {
    e.preventDefault();
    if (!extra) return setExtraError("Choose a date.");
    if (!isSunday(extra)) return setExtraError("Choose a Sunday.");
    if (firstSunday && extra < firstSunday) return setExtraError("Choose a Sunday from today on.");
    if (sundays.some((s) => s.date === extra && s.open))
      return setExtraError("This Sunday is already open.");
    setExtraError(null);
    if (await open(extra)) setExtra("");
  };

  return (
    <section className="docmgmt-step" aria-labelledby="open-sundays-title">
      <div className="info-tip-row">
        <h3 className="docmgmt-steptitle" id="open-sundays-title">
          Open Sundays
        </h3>
        <InfoTip label="how opening works">
          Sundays are closed unless opened here. An opened Sunday uses the Sunday hours in the
          weekly schedule, for booking and for follow-up dates.
        </InfoTip>
      </div>

      {data && !canOpen && (
        <p className="docmgmt-note warn" role="status">
          Add Sunday hours in the weekly schedule first.{" "}
          {onEditSchedule && (
            <button type="button" className="docmgmt-linkbtn" onClick={onEditSchedule}>
              Edit weekly schedule
            </button>
          )}
        </p>
      )}

      <table className="docmgmt-list">
        <thead>
          <tr>
            <th scope="col">Sunday</th>
            <th scope="col">Status</th>
            <th scope="col">Booked</th>
            <th scope="col">Opened by</th>
            <th scope="col">
              <span className="docmgmt-visually-hidden">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {isLoading && (
            <tr>
              <td colSpan="5" className="docmgmt-empty">
                <LoadingRows label="Loading Sundays…" type="table" rows={4} />
              </td>
            </tr>
          )}
          {isError && (
            <tr>
              <td colSpan="5" className="docmgmt-empty" role="alert">
                Could not load Sundays.{" "}
                <button
                  type="button"
                  className="docmgmt-secondary docmgmt-small"
                  onClick={() => refetch()}
                >
                  Try again
                </button>
              </td>
            </tr>
          )}
          {sundays.map((s) => (
            <tr key={s.date}>
              <td>{dayLabel(s.date)}</td>
              <td>
                {s.open ? (
                  <span className="docmgmt-badge">Open</span>
                ) : (
                  <span className="docmgmt-hint">Closed</span>
                )}
                {s.note && <small> · {s.note}</small>}
              </td>
              <td>{s.bookings ? plural(s.bookings, "patient") : "—"}</td>
              <td>{s.openedBy || "—"}</td>
              <td className="docmgmt-cell-action">
                {s.open ? (
                  <button
                    type="button"
                    className="docmgmt-secondary docmgmt-small"
                    disabled={!!pending}
                    aria-label={`Close ${dayLabel(s.date)}`}
                    onClick={() => {
                      setActionError(null);
                      setClosing(s);
                    }}
                  >
                    {pending === s.date ? "Closing…" : "Close"}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="docmgmt-primary docmgmt-small"
                    disabled={!canOpen || !!pending}
                    aria-label={`Open ${dayLabel(s.date)}`}
                    onClick={() => open(s.date)}
                  >
                    {pending === s.date ? "Opening…" : "Open"}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {data && (
        <form
          className="docmgmt-form wrap"
          aria-label="Open a later Sunday"
          noValidate
          onSubmit={openExtra}
        >
          <span id="open-sunday-label">Open a later Sunday</span>
          <span
            className="docmgmt-datepick"
            ref={pickerRef}
            onKeyDown={(e) => {
              if (e.key === "Escape" && calendarOpen) {
                e.stopPropagation();
                setCalendarOpen(false);
                triggerRef.current?.focus();
              }
            }}
          >
            <button
              ref={triggerRef}
              type="button"
              className="docmgmt-secondary"
              disabled={!canOpen}
              aria-haspopup="dialog"
              aria-expanded={calendarOpen}
              aria-labelledby="open-sunday-label open-sunday-value"
              aria-invalid={Boolean(extraError) || undefined}
              aria-describedby={extraError ? "open-sunday-date-err" : undefined}
              onClick={() => setCalendarOpen((o) => !o)}
            >
              <span id="open-sunday-value">{extra ? dayLabel(extra) : "Choose a Sunday"}</span>
              <ChevronDown size={14} aria-hidden="true" />
            </button>
            {calendarOpen && (
              <CustomCalendar
                value={extra}
                minDate={firstSunday}
                isDateDisabled={(day) => !isSunday(day)}
                onSelect={(day) => {
                  setExtra(day);
                  setExtraError(null);
                }}
                onClose={() => {
                  setCalendarOpen(false);
                  triggerRef.current?.focus();
                }}
              />
            )}
          </span>
          {extraError && (
            <span className="docmgmt-fielderr" id="open-sunday-date-err">
              {extraError}
            </span>
          )}
          <button
            type="submit"
            className="docmgmt-primary"
            disabled={!canOpen || !extra || !!pending}
          >
            {pending === extra && extra ? "Opening…" : "Open Sunday"}
          </button>
        </form>
      )}

      <ConfirmModal
        open={Boolean(closing)}
        title={closing ? `Close ${dayLabel(closing.date)} for ${doctorName}?` : ""}
        confirmLabel={pending ? "Closing…" : "Close Sunday"}
        cancelLabel="Go back"
        busy={!!pending}
        error={actionError}
        onCancel={() => setClosing(null)}
        onConfirm={close}
        message={
          closing && (
            <>
              <p>
                No new appointments can be booked with {doctorName} on this Sunday, and follow-up
                dates that fall on it move to Monday.
              </p>
              {closing.bookings > 0 && (
                <p>
                  {plural(closing.bookings, "patient")} already booked on this Sunday stay booked.
                  Move or cancel their appointments.
                </p>
              )}
            </>
          )
        }
      />
    </section>
  );
}
