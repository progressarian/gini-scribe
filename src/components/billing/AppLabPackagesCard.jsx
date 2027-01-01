import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import {
  useAppLabPackages,
  useDeleteAppLabPackage,
  useUpdateAppLabPackage,
} from "../../queries/hooks/useAppLabPackages";
import { toast } from "../../stores/uiStore";
import AppLabPackageForm, { testsTotal } from "./AppLabPackageForm";
import AppDeleteDialog from "./AppDeleteDialog";
import { AppListEmpty, AppListError, AppListSkeleton } from "./AppListStates";
import InfoTip from "../ui/InfoTip.jsx";
import ToggleSwitch from "../ui/ToggleSwitch";
import { requestErrorOf, rupees } from "./format";
import TableLoading from "../ui/TableLoading";

function hiddenNote(pack) {
  if (!pack.is_active) return null;
  const off = pack.tests.filter((t) => !t.is_active).map((t) => t.name);
  if (off.length) return `Hidden: ${off.join(", ")} switched off in the billing master`;
  return pack.tests.length < 2 ? "Hidden: needs at least 2 tests" : null;
}

function PackageRow({ pack, onEdit }) {
  const [confirming, setConfirming] = useState(false);
  const update = useUpdateAppLabPackage();
  const remove = useDeleteAppLabPackage();
  const note = hiddenNote(pack);
  const total = testsTotal(pack.tests);
  const change = async (body, message) => {
    try {
      await update.mutateAsync({ id: pack.id, ...body });
      toast(message, "success");
    } catch (err) {
      toast(requestErrorOf(err, "Could not change the package"), "error", 7000);
    }
  };
  return (
    <tr className={pack.is_active && !note ? "" : "fset__row--off"}>
      <td data-label="Position">{pack.sort_order}</td>
      <td data-label="Package">
        <strong>{pack.name}</strong>
        <div className="flow-muted">{pack.tests.map((t) => t.name).join(", ")}</div>
        {note ? <div className="app-row__note">{note}</div> : null}
      </td>
      <td data-label="Price" className="disc-value">
        {rupees(pack.price)}
        {total > pack.price ? <div className="flow-muted">{rupees(total)} one by one</div> : null}
      </td>
      <td data-label="App offers">
        <ToggleSwitch
          className="app-switch"
          checked={pack.allow_offers}
          label={pack.allow_offers ? "Allowed" : "Not allowed"}
          hint={`Allow app offers on ${pack.name}`}
          disabled={update.isPending}
          onChange={(on) =>
            change(
              { allow_offers: on },
              on ? `Offers can be used on ${pack.name}` : `Offers can't be used on ${pack.name}`,
            )
          }
        />
      </td>
      <td data-label="Show in app">
        <ToggleSwitch
          className="app-switch"
          checked={pack.is_active}
          label={pack.is_active ? "On" : "Off"}
          hint={`Show ${pack.name} in the app`}
          disabled={update.isPending}
          onChange={(on) =>
            change(
              { is_active: on },
              on ? `${pack.name} is switched on` : `${pack.name} is hidden from the app`,
            )
          }
        />
      </td>
      <td data-label="" className="bill-items__actions">
        <button
          type="button"
          className="bill-icon-btn"
          aria-label={`Edit package ${pack.name}`}
          title="Edit"
          onClick={onEdit}
        >
          <Pencil size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="bill-icon-btn bill-icon-btn--danger"
          aria-label={`Delete package ${pack.name}`}
          title="Delete"
          onClick={() => setConfirming(true)}
        >
          <Trash2 size={15} aria-hidden="true" />
        </button>
        {confirming ? (
          <AppDeleteDialog
            title="Delete this package?"
            subtitle={pack.name}
            onClose={() => setConfirming(false)}
            onDelete={() => remove.mutateAsync(pack.id)}
            busy={remove.isPending}
            done={`Deleted package ${pack.name}`}
          >
            Requests patients already sent keep its name and price. To hide it for now, switch it
            off instead.
          </AppDeleteDialog>
        ) : null}
      </td>
    </tr>
  );
}

export default function AppLabPackagesCard() {
  const [editing, setEditing] = useState(null);
  const { data: packages = [], isLoading, isFetching, isError, refetch } = useAppLabPackages();
  const close = (message) => {
    setEditing(null);
    if (message) toast(message, "success");
  };

  return (
    <>
      <div className="flow-card bill-stack">
        <div className="fset__cardhead">
          <h2 className="flow-sec-title">Test packages</h2>
          <InfoTip label="test packages">
            Several lab tests for one price, shown at the top when patients book a lab test in the
            app. A patient whose category already pays less for the tests one by one does not see
            the package. These do not change counter bills.
          </InfoTip>
          <span className="fset__count">{packages.length}</span>
          <button
            type="button"
            className="flow-btn flow-btn-primary bill-tree__headbtn"
            onClick={() => setEditing("new")}
          >
            <Plus size={14} aria-hidden="true" /> Add package
          </button>
        </div>
        {isLoading ? (
          <AppListSkeleton />
        ) : isError ? (
          <AppListError what="the packages" onRetry={refetch} />
        ) : packages.length ? (
          <div className="fset__scroll fset__scroll--wide disc-list">
            <TableLoading loading={isFetching} />
            <table className="flow-table" aria-label="Test packages">
              <thead>
                <tr>
                  <th>Position</th>
                  <th>Package</th>
                  <th>Price</th>
                  <th>App offers</th>
                  <th>Show in app</th>
                  <th className="bill-items__actions-head">Actions</th>
                </tr>
              </thead>
              <tbody>
                {packages.map((pack) => (
                  <PackageRow key={pack.id} pack={pack} onEdit={() => setEditing(pack)} />
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <AppListEmpty title="No packages yet">
            Add one to show it at the top of the app&apos;s lab booking.
          </AppListEmpty>
        )}
      </div>
      {editing ? (
        <AppLabPackageForm
          key={editing === "new" ? "new" : editing.id}
          pack={editing === "new" ? null : editing}
          onClose={close}
        />
      ) : null}
    </>
  );
}
