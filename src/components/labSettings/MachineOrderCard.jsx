import { useState } from "react";
import { useMachineOrder, useSaveMachineOrder } from "../../queries/hooks/useLabAnalyzers";
import { toast } from "../../stores/uiStore";
import LoadingRows from "../giniflow/LoadingRows";
import SortableList from "../rxLayout/SortableList";
import "./MachineOrderCard.css";

const idsOf = (machines) => machines.map((machine) => machine.modelId);
const nameOf = ({ vendor, name }) =>
  vendor && !name.toLowerCase().includes(vendor.toLowerCase()) ? `${vendor} ${name}` : name;

export default function MachineOrderCard() {
  const { data, isLoading, refetch } = useMachineOrder();
  const save = useSaveMachineOrder();
  const [draft, setDraft] = useState(null);

  if (isLoading)
    return (
      <div className="flow-card">
        <LoadingRows label="Loading the machine order…" type="lines" rows={4} />
      </div>
    );
  if (!data)
    return (
      <div className="flow-card fset__cardsub" role="alert">
        Could not load the machine order.{" "}
        <button
          type="button"
          className="flow-btn flow-btn-ghost flow-btn-mini"
          onClick={() => refetch()}
        >
          Try again
        </button>
      </div>
    );

  const machines = draft || data.machines;
  const dirty = idsOf(machines).join() !== idsOf(data.machines).join();
  const submit = () =>
    save.mutate(idsOf(machines), {
      onSuccess: () => {
        setDraft(null);
        toast("Machine order saved", "success");
      },
      onError: (e) => {
        setDraft(null);
        toast(e?.response?.data?.error || "Could not save the machine order", "error");
      },
    });

  return (
    <section className="flow-card machine-order" aria-labelledby="machine-order-title">
      <div className="fset__cardhead">
        <h2 className="flow-sec-title" id="machine-order-title">
          Machine order
        </h2>
      </div>
      <p className="fset__cardsub">
        Tests follow this order in the lab results form and on the printed report. Tests with no
        machine come last.
      </p>
      {machines.length ? (
        <SortableList
          items={machines}
          idOf={(machine) => String(machine.modelId)}
          labelOf={nameOf}
          onChange={setDraft}
          renderItem={(machine, index) => (
            <>
              <span className="machine-order__no">{index + 1}</span>
              <span className="machine-order__name">{nameOf(machine)}</span>
            </>
          )}
        />
      ) : (
        <p className="fset__cardsub">No machines yet. Add one under Analyzer models.</p>
      )}
      <div className="bill-ui__acts">
        <button
          type="button"
          className="flow-btn flow-btn-primary"
          disabled={!dirty || save.isPending}
          onClick={submit}
        >
          {save.isPending ? "Saving…" : "Save order"}
        </button>
        <button
          type="button"
          className="flow-btn flow-btn-ghost"
          disabled={!dirty || save.isPending}
          onClick={() => setDraft(null)}
        >
          Discard changes
        </button>
      </div>
    </section>
  );
}
