import { useState } from "react";
import { ArrowLeftRight, FlaskConical, Send, TriangleAlert } from "lucide-react";
import { LAB_SIDE, LAB_SIDE_LABEL, otherSide } from "../../../../shared/labRoute.js";
import { useSwitchLabRoute } from "../../../queries/hooks/useGiniflowLab";
import Checkbox from "../../ui/Checkbox";
import ConfirmModal from "../../ui/ConfirmModal";
import OptionCards from "../../ui/OptionCards";
import Ico from "../Ico";
import DialogPatient from "./DialogPatient";
import ReasonField from "./ReasonField";
import { countOf, shortDate } from "./labDisplay";
import "./labDialogs.css";

const MIN_REASON = 3;

const SIDE_OPTIONS = [
  {
    value: LAB_SIDE.INHOUSE,
    label: LAB_SIDE_LABEL[LAB_SIDE.INHOUSE],
    description: "Our lab runs the test",
    icon: FlaskConical,
  },
  {
    value: LAB_SIDE.OUTSIDE,
    label: LAB_SIDE_LABEL[LAB_SIDE.OUTSIDE],
    description: "We send the sample out and upload the report later",
    icon: Send,
  },
];

const warningsFor = (side, visitDate) => [
  ...(side === LAB_SIDE.OUTSIDE
    ? [
        "Our lab stops working on this and will not wait for its result.",
        "Mark it sent in Outside reports pending when the sample leaves.",
      ]
    : [
        `It returns to the lab queue of ${visitDate ? shortDate(visitDate) : "the visit day"}.`,
        "If it was already sent or reported, it reopens as “sample collected” and the patient may have to wait for results again.",
      ]),
  "Reports already uploaded are kept. The bill and price do not change.",
];

const startingSide = (tests) =>
  otherSide(
    tests.every((test) => test.side === LAB_SIDE.OUTSIDE) ? LAB_SIDE.OUTSIDE : LAB_SIDE.INHOUSE,
  );

export default function LabRouteDialog({ target, onClose, onDone }) {
  const { kind, patient, tests, testId, visitDate } = target;
  const byTest = kind === "order" && tests.length > 1;
  const asked = tests.find((test) => test.id === testId);
  const eligible = (side) => tests.filter((test) => test.side !== side);
  const preselect = (side) => {
    const movable = eligible(side);
    if (asked && asked.side !== side) return new Set([asked.id]);
    return new Set(movable.length === 1 ? [movable[0].id] : []);
  };
  const [side, setSide] = useState(() => (asked ? otherSide(asked.side) : startingSide(tests)));
  const [picked, setPicked] = useState(() => preselect(side));
  const [reason, setReason] = useState("");
  const move = useSwitchLabRoute();

  const movable = eligible(side);
  const moving = byTest ? movable.filter((test) => picked.has(test.id)) : movable;
  const allPicked = movable.length > 0 && moving.length === movable.length;

  const chooseSide = (next) => {
    setSide(next);
    setPicked(preselect(next));
    move.reset();
  };
  const toggle = (id, on) =>
    setPicked((was) => {
      const next = new Set(was);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const submit = () =>
    move.mutate(
      {
        kind,
        ref: target.ref,
        side,
        reason: reason.trim(),
        ...(byTest ? { testIds: moving.map((test) => test.id) } : {}),
      },
      {
        onSuccess: (result) => {
          onDone(
            `${patient.name}: ${result.tests.join(", ")} moved to the ${LAB_SIDE_LABEL[side].toLowerCase()}`,
          );
          onClose();
        },
      },
    );

  return (
    <ConfirmModal
      open
      width={560}
      variant="brand"
      icon={ArrowLeftRight}
      title="Change where the test is done"
      confirmLabel={
        move.isPending
          ? "Changing…"
          : side === LAB_SIDE.OUTSIDE
            ? "Move to outside lab"
            : "Move to in-house lab"
      }
      confirmDisabled={!moving.length || reason.trim().length < MIN_REASON}
      busy={move.isPending}
      error={
        move.error
          ? move.error?.response?.data?.error || "Could not change the lab. Nothing was changed."
          : null
      }
      onConfirm={submit}
      onCancel={() => !move.isPending && onClose()}
      message={
        <div className="gf gf-layer lab-dlg">
          <DialogPatient patient={patient} visitDate={visitDate} />
          <OptionCards
            legend="Do this test at"
            options={SIDE_OPTIONS}
            value={side}
            onSelect={chooseSide}
          />
          {byTest ? (
            <fieldset className="lab-dlg__tests">
              <legend>
                Tests to move ({moving.length} of {movable.length})
              </legend>
              {movable.length > 1 && (
                <label className="lab-dlg__test">
                  <Checkbox
                    checked={allPicked}
                    indeterminate={moving.length > 0 && !allPicked}
                    onChange={(on) => setPicked(new Set(on ? movable.map((test) => test.id) : []))}
                  />
                  <strong>All {countOf(movable.length, "test")}</strong>
                </label>
              )}
              {movable.map((test) => (
                <label className="lab-dlg__test" key={test.id}>
                  <Checkbox checked={picked.has(test.id)} onChange={(on) => toggle(test.id, on)} />
                  <span>{test.name}</span>
                </label>
              ))}
              {!movable.length && (
                <p className="lab-dlg__hint">
                  Every test is already with the {LAB_SIDE_LABEL[side].toLowerCase()}.
                </p>
              )}
            </fieldset>
          ) : (
            <p className="lab-dlg__line">
              <strong>{tests.length > 1 ? "Tests" : "Test"}:</strong>{" "}
              {tests.map((test) => test.name).join(", ") || "—"}
            </p>
          )}
          <ReasonField
            label="Reason (required)"
            value={reason}
            onChange={setReason}
            placeholder="For example: machine is busy today"
          />
          <div className="lab-dlg__warn" role="note">
            <Ico as={TriangleAlert} />
            <ul>
              {warningsFor(side, visitDate).map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          </div>
        </div>
      }
    />
  );
}
