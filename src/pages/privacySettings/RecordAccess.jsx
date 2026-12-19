import Dropdown from "../../components/ui/Dropdown";
import FormField from "../../components/ui/FormField";
import SearchBox from "../../components/ui/SearchBox";
import { useRecordAccess } from "../../queries/hooks/usePrivacy";
import { ACCESS_SECTIONS, accessSectionLabel } from "../../../shared/patientAccess";
import PrivacyTable, { whenText } from "./PrivacyTable";
import useDebounced from "../../hooks/useDebounced";
import useListState from "./useListState";

const BLANK = { patient: "", staff: "", section: "", from: "", to: "" };
const COLUMNS = ["When", "Staff", "Patient", "Opened", "IP address"];

export default function RecordAccess() {
  const list = useListState(BLANK);
  const { filters, setFilter, page, pageSize } = list;
  const patient = useDebounced(filters.patient.trim());
  const staff = useDebounced(filters.staff.trim());
  const query = useRecordAccess({ ...filters, patient, staff, page, limit: pageSize });

  return (
    <div className="flow-card">
      <h2 className="priv__title">Record access</h2>
      <p className="priv__note">
        Who opened a patient&apos;s record, searched for patients or exported data. Repeats within
        10 minutes count once, and entries are kept for one year.
      </p>
      <div className="priv__filters">
        <SearchBox
          alwaysOpen
          value={filters.patient}
          onChange={(v) => setFilter("patient", v)}
          label="Search by patient"
          placeholder="Patient name, file no or phone"
        />
        <SearchBox
          alwaysOpen
          value={filters.staff}
          onChange={(v) => setFilter("staff", v)}
          label="Search by staff"
          placeholder="Staff name"
        />
        <Dropdown
          value={filters.section}
          options={[{ value: "", label: "All sections" }, ...ACCESS_SECTIONS]}
          onChange={(v) => setFilter("section", v)}
          ariaLabel="Section"
        />
        <FormField label="From">
          <input
            type="date"
            className="priv__input"
            value={filters.from}
            max={filters.to || undefined}
            onChange={(e) => setFilter("from", e.target.value)}
          />
        </FormField>
        <FormField label="To">
          <input
            type="date"
            className="priv__input"
            value={filters.to}
            min={filters.from || undefined}
            onChange={(e) => setFilter("to", e.target.value)}
          />
        </FormField>
      </div>
      <PrivacyTable
        query={query}
        columns={COLUMNS}
        label="Record access entries"
        unit="entries"
        page={page}
        pageSize={pageSize}
        onPage={list.setPage}
        onPageSize={list.setPageSize}
        filtered={list.filtered}
        onClear={list.clear}
        empty="No record has been opened since this log was switched on."
      >
        {(row) => (
          <tr key={row.id}>
            <td>{whenText(row.at)}</td>
            <td>
              {row.staff_name || `Staff #${row.doctor_id}`}
              <span className="priv__sub">{row.role}</span>
            </td>
            <td>
              {row.patient_id ? row.patient_name || `Patient #${row.patient_id}` : "Many patients"}
              <span className="priv__sub">{row.file_no}</span>
            </td>
            <td>
              {accessSectionLabel(row.section)}
              <span className="priv__sub">{row.detail}</span>
            </td>
            <td>{row.ip || "—"}</td>
          </tr>
        )}
      </PrivacyTable>
    </div>
  );
}
