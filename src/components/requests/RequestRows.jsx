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

// The loading, error and empty rows every request table shows.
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
      <tr>
        <td colSpan={columns} className="docmgmt-empty" role="alert">
          <strong>Could not load the requests.</strong>{" "}
          <button
            type="button"
            className="docmgmt-secondary docmgmt-small"
            onClick={() => list.refetch()}
          >
            Try again
          </button>
        </td>
      </tr>
    );
  if (list.isSuccess && !list.data?.items?.length)
    return (
      <tr>
        <td colSpan={columns} className="docmgmt-empty">
          {empty}
        </td>
      </tr>
    );
  return null;
}
