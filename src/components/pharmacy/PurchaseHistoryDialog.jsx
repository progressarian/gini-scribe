import useDialog from "../billing/useDialog";
import BillDialogLayer from "../billing/BillDialogLayer";
import { inr, localDate, showDate } from "./format";
import { useMedicinePurchaseHistory } from "../../queries/hooks/usePharmacyPurchases";

const asText = (v) => (v === null || v === undefined ? "" : String(v));
const asNumber = (v) => (v === null || v === undefined || v === "" ? "" : String(Number(v)));

const expired = (row) => Boolean(row.expiry_date) && row.expiry_date <= localDate();

export const receivedOn = (row) =>
  row.posted_at
    ? new Date(row.posted_at).toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : "";

export const valuesFromHistory = (row) => ({
  batch_no: asText(row.batch_no),
  expiry_date: expired(row) ? "" : asText(row.expiry_date),
  purchase_rate: asNumber(row.purchase_rate),
  discount_pct: asNumber(row.discount_pct) || "0",
  gst_rate_pct: asNumber(row.gst_rate_pct),
  mrp: asNumber(row.mrp),
  sale_rate: asNumber(row.sale_rate),
  rack_no: asText(row.rack_no),
  prefill: { id: row.id, receipt_no: row.receipt_no, received: receivedOn(row) },
});

export default function PurchaseHistoryDialog({ line, onUse, onClose }) {
  const ref = useDialog(true, onClose);
  const history = useMedicinePurchaseHistory(line.medicine.id);
  const rows = history.data?.rows ?? [];

  return (
    <BillDialogLayer>
      <div className="flow-dialog-backdrop" onClick={onClose} role="presentation">
        <div
          ref={ref}
          className="flow-card bill-dialog bill-dialog--wide phv-dialog pur-history"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ph-title"
          onClick={(e) => e.stopPropagation()}
        >
          <h2 id="ph-title" className="bill-dialog__title">
            Past purchases · {line.medicine.name}
          </h2>
          <p className="flow-muted">
            Batches received on earlier posted receipts, newest first. Choose one to copy its batch,
            expiry, rates and rack into this line. Enter the quantity from the invoice.
          </p>
          {history.isError ? (
            <div className="phs-empty" role="alert">
              <p>Unable to load past purchases.</p>
              <button
                type="button"
                className="flow-btn flow-btn-ghost"
                onClick={() => history.refetch()}
              >
                Try again
              </button>
            </div>
          ) : history.isLoading ? (
            <p className="phs-empty" role="status">
              Loading past purchases…
            </p>
          ) : !rows.length ? (
            <p className="phs-empty">
              No earlier receipt has this medicine yet. Fill the line from the invoice.
            </p>
          ) : (
            <div className="fset__scroll">
              <table
                className="flow-table phs-table"
                aria-label={`Past purchases of ${line.medicine.name}`}
              >
                <thead>
                  <tr>
                    <th>Received</th>
                    <th>Batch</th>
                    <th>Expiry</th>
                    <th className="phs-num">Qty + free = total</th>
                    <th className="phs-num">Purchase rate</th>
                    <th className="phs-num">Disc %</th>
                    <th className="phs-num">GST %</th>
                    <th className="phs-num">MRP</th>
                    <th className="phs-num">Sale rate</th>
                    <th>Rack</th>
                    <th>
                      <span className="sr-only">Use</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const inUse = line.prefill?.id === r.id;
                    return (
                      <tr key={r.id}>
                        <td data-label="Received" className="pur-history__received">
                          <span className="phs-item">{receivedOn(r)}</span>
                          <span className="phs-meta">
                            {r.receipt_no}
                            {r.kind === "opening"
                              ? " · Opening stock"
                              : `${r.vendor_name ? ` · ${r.vendor_name}` : ""}${r.invoice_no ? `, inv ${r.invoice_no}` : ""}`}
                          </span>
                        </td>
                        <td data-label="Batch">{r.batch_no}</td>
                        <td data-label="Expiry">
                          {showDate(r.expiry_date)}
                          {expired(r) ? <span className="phs-meta">Expired</span> : null}
                        </td>
                        <td data-label="Qty + free = total" className="phs-num">
                          {r.qty_packs} + {r.free_packs} = {r.qty_packs + r.free_packs}
                        </td>
                        <td data-label="Purchase rate" className="phs-num">
                          {inr(r.purchase_rate)}
                        </td>
                        <td data-label="Disc %" className="phs-num">
                          {Number(r.discount_pct)}
                        </td>
                        <td data-label="GST %" className="phs-num">
                          {Number(r.gst_rate_pct)}
                        </td>
                        <td data-label="MRP" className="phs-num">
                          {inr(r.mrp)}
                        </td>
                        <td data-label="Sale rate" className="phs-num">
                          {inr(r.sale_rate)}
                        </td>
                        <td data-label="Rack">{r.rack_no ?? "—"}</td>
                        <td>
                          <button
                            type="button"
                            className="flow-btn flow-btn-ghost flow-btn-mini"
                            disabled={inUse}
                            aria-label={`Use batch ${r.batch_no} from ${r.receipt_no}`}
                            onClick={() => onUse(r)}
                          >
                            {inUse ? "In use" : "Use"}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="bill-dialog__actions">
            <button type="button" className="flow-btn flow-btn-ghost" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      </div>
    </BillDialogLayer>
  );
}
