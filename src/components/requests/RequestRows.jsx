import { errorText } from "../../lib/errorText";
import { Check, Inbox, TriangleAlert, X } from "lucide-react";
import { LabEmpty } from "../giniflow/lab/LabSection";

export function PatientCell({ request }) {
  return (
    <>
      <strong>{request.patient_name || "—"}</strong>
      <small className="dcr-sub">
        {request.file_no || "No file no"}
        {request.phone ? ` · ${request.phone}` : ""}
      </small>
    </>
  );
}

export function AcceptButton({ icon: Icon = Check, children, ...props }) {
  return (
    <button type="button" className="docmgmt-primary docmgmt-small" {...props}>
      <Icon size={14} aria-hidden="true" />
      {children}
    </button>
  );
}

export function RejectButton({ children, ...props }) {
  return (
    <button type="button" className="docmgmt-del" {...props}>
      <X size={14} aria-hidden="true" />
      {children}
    </button>
  );
}

export function TableState({ list, columns, empty }) {
  if (list.isLoading)
    return Array.from({ length: 4 }, (_, i) => (
      <tr key={i} className="dcr-skeleton">
        <td colSpan={columns}>
          <span />
          {i === 0 && <span className="docmgmt-visually-hidden">Loading the requests</span>}
        </td>
      </tr>
    ));
  if (list.isError)
    return (
      <tr className="dcr-state">
        <td colSpan={columns}>
          <div role="alert">
            <LabEmpty
              icon={TriangleAlert}
              title="Could not load the requests."
              action={{ label: "Try again", onClick: () => list.refetch() }}
            >
              {errorText(list.error)}
            </LabEmpty>
          </div>
        </td>
      </tr>
    );
  if (list.isSuccess && !list.data?.items?.length)
    return (
      <tr className="dcr-state">
        <td colSpan={columns}>
          <LabEmpty icon={Inbox} title={empty} />
        </td>
      </tr>
    );
  return null;
}
