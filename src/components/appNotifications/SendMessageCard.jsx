import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Bell, CalendarClock, Send } from "lucide-react";
import {
  APP_PAGES,
  CAMPAIGN_CATEGORIES,
  appPageLabel,
  categoryLabel,
  defaultPage,
} from "../../../shared/patientNotifications.js";
import useDebounced from "../../hooks/useDebounced";
import {
  useAudienceOptions,
  useAudiencePreview,
  useSendCampaign,
} from "../../queries/hooks/useAppNotifications";
import { toast } from "../../stores/uiStore";
import { requestErrorOf } from "../billing/format";
import { todayInIndia } from "../billing/RequestFilters";
import ConfirmModal from "../ui/ConfirmModal";
import Dropdown from "../ui/Dropdown";
import FormField from "../ui/FormField";
import InfoTip from "../ui/InfoTip.jsx";
import OptionCards from "../ui/OptionCards";
import TimePicker from "../ui/TimePicker";
import AudienceFilters from "./AudienceFilters";
import PatientPicker from "./PatientPicker";
import {
  AUDIENCE_MODES,
  BLANK_AUDIENCE,
  audienceProblem,
  audienceText,
  filtersOf,
} from "./audience";
import { patientCount, whenText } from "./text";
import TextArea from "../ui/TextArea.jsx";
import DatePicker from "../DatePicker.jsx";

const BLANK = {
  category: "general",
  page: "",
  title: "",
  message: "",
  timing: "now",
  date: "",
  time: "",
};
// Follows the category until staff pick a page themselves.
const pageOf = (form) => form.page || defaultPage(form.category);
const TIMINGS = [
  { value: "now", label: "Send now", description: "Goes out within a few seconds" },
  { value: "later", label: "Send later", description: "Pick a day and time. You can cancel it" },
];

const scheduledAt = (form) =>
  form.timing === "later" && form.date && form.time
    ? new Date(`${form.date}T${form.time}:00+05:30`).toISOString()
    : null;

function formProblem(form) {
  if (!form.title.trim()) return "Write a title";
  if (!form.message.trim()) return "Write the message";
  if (form.timing !== "later") return "";
  const at = scheduledAt(form);
  if (!at) return "Choose the day and time";
  return new Date(at) <= new Date() ? "Choose a time in the future" : "";
}

export default function SendMessageCard() {
  const navigate = useNavigate();
  const [form, setForm] = useState(BLANK);
  const [audience, setAudience] = useState(BLANK_AUDIENCE);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  // Kept until the send succeeds, so pressing Send again after a lost answer
  // returns the first message instead of sending a second one.
  const requestKey = useRef(crypto.randomUUID());
  const { data: options } = useAudienceOptions();
  const send = useSendCampaign();

  const change = (patch) => {
    requestKey.current = crypto.randomUUID();
    setForm((f) => ({ ...f, ...patch }));
  };
  const changeAudience = (patch) => {
    requestKey.current = crypto.randomUUID();
    setAudience((a) => ({ ...a, ...patch }));
  };

  const whoProblem = audienceProblem(audience);
  const wanted = whoProblem
    ? null
    : JSON.stringify({ category: form.category, filters: filtersOf(audience) });
  const settled = useDebounced(wanted, 400);
  const preview = useAudiencePreview(settled ? JSON.parse(settled) : null);
  const current = Boolean(wanted) && settled === wanted && !preview.isFetching;
  const counts = current ? preview.data : null;
  const off = counts?.category_enabled === false;
  const problem =
    formProblem(form) ||
    whoProblem ||
    (off ? `${categoryLabel(form.category)} is switched off in Notification categories` : "");
  const at = scheduledAt(form);

  const submit = async () => {
    setError("");
    try {
      await send.mutateAsync({
        request_key: requestKey.current,
        category: form.category,
        title: form.title.trim(),
        message: form.message.trim(),
        open_page: pageOf(form),
        filters: filtersOf(audience),
        scheduled_at: at,
      });
      toast(at ? "Message scheduled" : "Message is on its way", "success");
      navigate("/settings/app/notify-history");
    } catch (e) {
      setError(requestErrorOf(e, "Could not send the message"));
    }
  };

  return (
    <div className="flow-card bill-stack appn-send">
      <div className="fset__cardhead">
        <h2 className="flow-sec-title">Send a message</h2>
        <InfoTip label="sending a message">
          The message shows on the Notifications page of the app. The phone also gets an alert if
          the patient allows it.
        </InfoTip>
      </div>

      <div className="appn-compose">
        <div className="bill-form">
          <FormField
            label="Category"
            hint={
              form.category === "offer"
                ? "Phones get an alert only if the patient turned Offers on."
                : undefined
            }
          >
            <Dropdown
              value={form.category}
              options={CAMPAIGN_CATEGORIES.map(({ value, label }) => ({ value, label }))}
              onChange={(category) => change({ category })}
            />
          </FormField>
          <FormField label="Opens page" hint="The page the app shows when the patient taps it.">
            <Dropdown
              value={pageOf(form)}
              options={APP_PAGES}
              onChange={(page) => change({ page })}
            />
          </FormField>
          <FormField label="Title" required className="appn-wide">
            <input
              className="jb-assign"
              maxLength={80}
              placeholder="e.g. Hospital closed on Friday"
              value={form.title}
              onChange={(e) => change({ title: e.target.value })}
            />
          </FormField>
          <FormField
            label="Message"
            required
            className="appn-wide"
            hint={`${form.message.length}/500. It can show on a locked phone, so leave out health details.`}
          >
            <TextArea
              className="jb-assign"
              rows={4}
              maxLength={500}
              value={form.message}
              onChange={(e) => change({ message: e.target.value })}
            />
          </FormField>
        </div>
        <figure className="appn-phone">
          <figcaption>On the phone</figcaption>
          <div className="appn-phone__alert">
            <Bell size={16} aria-hidden="true" />
            <div>
              <strong>{form.title.trim() || "Title"}</strong>
              <p>{form.message.trim() || "Your message"}</p>
            </div>
          </div>
        </figure>
      </div>

      <OptionCards
        legend="Who gets it"
        options={AUDIENCE_MODES}
        value={audience.mode}
        onSelect={(mode) => changeAudience({ mode })}
      />
      {audience.mode === "patients" ? (
        <PatientPicker
          chosen={audience.patients}
          onChange={(patients) => changeAudience({ patients })}
        />
      ) : null}
      {audience.mode === "filters" ? (
        <AudienceFilters value={audience} options={options} onChange={changeAudience} />
      ) : null}

      <OptionCards
        legend="When"
        options={TIMINGS}
        value={form.timing}
        onSelect={(timing) => change({ timing })}
      />
      {form.timing === "later" ? (
        <div className="bill-form">
          <FormField label="Day" required>
            <DatePicker
              className="jb-assign"
              minDate={todayInIndia()}
              value={form.date}
              onChange={(day) => change({ date: day })}
              ariaLabel="Day"
              yearNav
            />
          </FormField>
          <div className="fset__field">
            <span>Time</span>
            <TimePicker
              value={form.time}
              ariaLabel="Time"
              placeholder="Choose a time"
              onChange={(time) => change({ time })}
            />
          </div>
        </div>
      ) : null}

      <div className="appn-foot">
        <div className="appn-foot__count" aria-live="polite">
          {whoProblem ? (
            whoProblem
          ) : preview.isError && settled === wanted ? (
            <>
              Could not count the patients.{" "}
              <button
                type="button"
                className="flow-btn flow-btn-ghost flow-btn-mini"
                onClick={() => preview.refetch()}
              >
                Try again
              </button>
            </>
          ) : counts ? (
            <>
              <strong>
                {patientCount(counts.matched)} {counts.matched === 1 ? "matches" : "match"}
              </strong>
              <span>{patientCount(counts.alerts)} will get a phone alert</span>
            </>
          ) : (
            "Counting patients…"
          )}
        </div>
        {problem && problem !== whoProblem ? (
          <span className="appn-foot__problem">{problem}</span>
        ) : null}
        <button
          type="button"
          className="flow-btn flow-btn-primary"
          disabled={Boolean(problem) || !counts || (!counts.matched && !at)}
          onClick={() => {
            setError("");
            setConfirming(true);
          }}
        >
          {at ? (
            <CalendarClock size={15} aria-hidden="true" />
          ) : (
            <Send size={15} aria-hidden="true" />
          )}
          Review and send
        </button>
      </div>

      <ConfirmModal
        open={confirming}
        variant="brand"
        title={at ? "Schedule this message?" : "Send this message now?"}
        confirmLabel={
          send.isPending
            ? "Saving…"
            : at
              ? "Schedule"
              : `Send to ${patientCount(counts?.matched ?? 0)}`
        }
        busy={send.isPending}
        confirmDisabled={!counts}
        error={error}
        onConfirm={submit}
        onCancel={() => setConfirming(false)}
        message={
          <dl className="appn-review">
            <dt>Message</dt>
            <dd>
              <strong>{form.title}</strong>
              <br />
              {form.message}
            </dd>
            <dt>Opens</dt>
            <dd>{appPageLabel(pageOf(form))}</dd>
            <dt>Who</dt>
            <dd>
              {audienceText(filtersOf(audience), options)}
              <br />
              {patientCount(counts?.matched ?? 0)}, {patientCount(counts?.alerts ?? 0)} with a phone
              alert
              {counts?.names.length ? (
                <>
                  <br />
                  {counts.names.map((p) => p.name).join(", ")}
                  {counts.matched > counts.names.length
                    ? ` and ${counts.matched - counts.names.length} more`
                    : ""}
                </>
              ) : null}
            </dd>
            <dt>When</dt>
            <dd>
              {at
                ? `${whenText(at)}. The patients are picked again at that time, so the number can change.`
                : "Now. It cannot be taken back."}
            </dd>
          </dl>
        }
      />
    </div>
  );
}
