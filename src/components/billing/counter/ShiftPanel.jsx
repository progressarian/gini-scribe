import { Download } from "lucide-react";
import Shimmer from "../../Shimmer";
import { useShiftCollections, useShiftCollectionsExport } from "../../../queries/hooks/useBilling";
import useAuthStore from "../../../stores/authStore";
import { toast } from "../../../stores/uiStore";
import { CAPABILITIES, hasCapability } from "../../../../shared/permissions.js";
import { errorOf } from "../format";
import { saveBlob } from "../importText";
import CollectionTotals from "./shift/CollectionTotals";
import PatientCollections from "./shift/PatientCollections";
import ReceptionistTable from "./shift/ReceptionistTable";
import ShiftFilters from "./shift/ShiftFilters";
import { useShiftFilters } from "./shift/useShiftFilters";
import "./shift/shift.css";

export default function ShiftPanel() {
  const user = useAuthStore((state) => state.currentDoctor);
  const seesAll = hasCapability(user?.role, CAPABILITIES.BILLING_REPORTS);
  const { filters, update, today, problem } = useShiftFilters();
  const shown = {
    from: filters.from,
    to: filters.to,
    staff: seesAll ? filters.staff : "",
    q: filters.q,
    kind: filters.kind,
  };
  const result = useShiftCollections(
    { ...shown, page: filters.page > 1 ? filters.page : "" },
    { enabled: !problem },
  );
  const download = useShiftCollectionsExport();
  const downloadNow = () =>
    download.mutate(shown, {
      onSuccess: (file) => {
        saveBlob(file);
        toast(`Downloaded ${file.fileName}`, "success");
      },
      onError: (e) => toast(errorOf(e, "Could not download the collections"), "error"),
    });
  const data = problem ? null : result.data;

  return (
    <section className="shc" aria-label="Collections">
      <div className="bc-card">
        <header className="shc-head">
          <div>
            <h2 className="shc-head__title">Collections</h2>
            <p className="shc-head__sub">
              {seesAll
                ? "Money taken at every counter, patient by patient"
                : "Money taken on your login, patient by patient"}
            </p>
          </div>
          <button
            type="button"
            className="st-btn shc-download"
            onClick={downloadNow}
            disabled={!data?.patients.total || result.isPlaceholderData || download.isPending}
          >
            <Download size={14} aria-hidden="true" />
            {download.isPending ? "Preparing…" : "Download Excel"}
          </button>
        </header>
        <ShiftFilters
          filters={filters}
          update={update}
          today={today}
          problem={problem}
          staffChoices={seesAll ? (result.data?.staff_choices ?? []) : null}
        />
        {data ? <CollectionTotals total={data.total} /> : null}
        {!data && result.isLoading ? <Shimmer type="stats" count={4} /> : null}
        {result.isError ? (
          <div className="bc-err" role="alert">
            {errorOf(result.error, "Could not load the collections")}{" "}
            <button type="button" className="bc-linkbtn" onClick={() => result.refetch()}>
              Try again
            </button>
          </div>
        ) : null}
      </div>

      {data ? (
        <>
          <ReceptionistTable
            people={data.by_staff}
            total={data.total}
            onPick={(id) => update({ staff: id })}
          />
          <PatientCollections
            data={data}
            filters={filters}
            busy={result.isPlaceholderData}
            onPage={(page) => update({ page: page > 1 ? page : "" })}
            onClear={() => update({ q: "", kind: "" })}
          />
        </>
      ) : null}
    </section>
  );
}
