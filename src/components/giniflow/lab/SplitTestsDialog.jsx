import { useState } from "react";
import { Split, TriangleAlert } from "lucide-react";
import { useSplitLabOrder } from "../../../queries/hooks/useGiniflowLab";
import Checkbox from "../../ui/Checkbox";
import ConfirmModal from "../../ui/ConfirmModal";
import Ico from "../Ico";
import DialogPatient from "./DialogPatient";
import { countOf } from "./labDisplay";
import "./labDialogs.css";

export default function SplitTestsDialog({ order, room, onClose, onDone }) {
  const [picked, setPicked] = useState(() => new Set());
  const split = useSplitLabOrder();
  const moving = order.tests.filter((test) => picked.has(test.id));
  const allPicked = moving.length === order.tests.length;

  const toggle = (id, on) =>
    setPicked((was) => {
      const next = new Set(was);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const submit = () =>
    split.mutate(
      { orderId: order.orderId, testIds: moving.map((test) => test.id), room },
      {
        onSuccess: (result) => {
          onDone(`${order.name}: ${result.tests.join(", ")} moved to a separate card`);
          onClose();
        },
      },
    );

  return (
    <ConfirmModal
      open
      width={520}
      variant="brand"
      icon={Split}
      title="Split tests to a separate card"
      confirmLabel={split.isPending ? "Splitting…" : "Split to a new card"}
      confirmDisabled={!moving.length || allPicked}
      busy={split.isPending}
      error={
        split.error
          ? split.error?.response?.data?.error || "Could not split the card. Nothing was changed."
          : null
      }
      onConfirm={submit}
      onCancel={() => !split.isPending && onClose()}
      message={
        <div className="gf gf-layer lab-dlg">
          <DialogPatient patient={order} visitDate={order.visitDate} />
          <fieldset className="lab-dlg__tests">
            <legend>
              Tests to collect separately ({moving.length} of {order.tests.length})
            </legend>
            {order.tests.map((test) => (
              <label className="lab-dlg__test" key={test.id}>
                <Checkbox checked={picked.has(test.id)} onChange={(on) => toggle(test.id, on)} />
                <span>{test.name}</span>
              </label>
            ))}
          </fieldset>
          {allPicked && (
            <p className="lab-dlg__hint">
              Leave at least one test on this card. It has {countOf(order.tests.length, "test")}.
            </p>
          )}
          <div className="lab-dlg__warn" role="note">
            <Ico as={TriangleAlert} />
            <ul>
              <li>The picked tests get their own card, so their sample can be taken later.</li>
              <li>The bill and the payment do not change.</li>
              <li>If labels are already printed, print them again for both cards.</li>
            </ul>
          </div>
        </div>
      }
    />
  );
}
