import { useEffect, useId, useRef, useState } from "react";
import {
  Boxes,
  History as HistoryIcon,
  IndianRupee,
  Package,
  PackageX,
  SearchX,
  Unlink,
  Upload,
  Wallet,
} from "lucide-react";
import LoadingRows from "../giniflow/LoadingRows";
import useAuthStore from "../../stores/authStore";
import { CAPABILITIES, hasCapability } from "../../../shared/permissions";
import { rupees, requestErrorOf } from "../../components/billing/format";
import { when } from "../../components/billing/importText";
import StockUploadPreview from "../../components/pharmacy/StockUploadPreview";
import StockLinkDialog from "../../components/pharmacy/StockLinkDialog";
import Pagination from "../../components/ui/Pagination";
import PillGroup from "./Pills";
import useUrlState, { useUrlSearch, asNumber } from "../../hooks/useUrlState";
import {
  useCreateStockUpload,
  useStockList,
  useStockSummary,
  useStockUploads,
} from "../../queries/hooks/usePharmacyStock";
import "../../styles/flow.css";
import "../../pages/flow/FlowSettings.css";
import "../../pages/billing/billing.css";
import "../../pages/billing/billingUi.css";
import "../../pages/pharmacy/pharmacyStock.css";
import CardTitle from "./CardTitle";
import SearchBox from "../ui/SearchBox";
import { ListEmpty, ListFailed, ListLoading } from "./ListStates";
import SummaryTiles from "./SummaryTiles";
import InfoTip from "../ui/InfoTip";
import TableLoading from "../ui/TableLoading";

const XLSX_ACCEPT = ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const FILTERS = [
  { key: "all", label: "All" },
  { key: "in_stock", label: "In stock" },
  { key: "out_of_stock", label: "Out of stock" },
  { key: "not_linked", label: "Not linked" },
];

const realLinks = (links) => links.filter((l) => l.status !== "identity");

const qty = (n) => (n === null || n === undefined ? "—" : Number(n).toLocaleString("en-IN"));

function Summary({ summary, withRates }) {
  if (!summary) return null;
  const tiles = [
    { icon: Package, label: "Items in stock", value: qty(summary.inStock) },
    { icon: PackageX, label: "Out of stock", value: qty(summary.outOfStock) },
    { icon: Boxes, label: "Total units", value: qty(summary.totalUnits) },
    { icon: IndianRupee, label: "Sale value", value: rupees(summary.saleValue) },
    ...(withRates
      ? [
          { icon: Wallet, label: "Purchase value", value: rupees(summary.purchaseValue) },
          { icon: Unlink, label: "Not linked to prescriptions", value: qty(summary.notLinked) },
        ]
      : []),
  ];
  return <SummaryTiles tiles={tiles} />;
}

function History({ data, isLoading, isError, isFetching, onReview, paging }) {
  const uploads = data?.uploads ?? [];
  return (
    <section className="flow-card" aria-labelledby="phs-history-title">
      <div className="fset__cardhead">
        <CardTitle icon={HistoryIcon} id="phs-history-title">
          Upload history
        </CardTitle>
        {data ? <span className="fset__count">{data.total}</span> : null}
      </div>
      {isError ? (
        <p className="fset__cardsub">Could not load the upload history.</p>
      ) : isLoading ? (
        <LoadingRows label="Loading the upload history…" type="table" rows={4} />
      ) : !uploads.length ? (
        <p className="fset__cardsub">No stock report has been uploaded yet.</p>
      ) : (
        <div className="fset__scroll">
          <TableLoading loading={isFetching} />
          <table className="flow-table" aria-label="Past stock uploads">
            <thead>
              <tr>
                <th>File</th>
                <th>Report generated</th>
                <th>Uploaded by</th>
                <th>Status</th>
                <th className="phs-num">Items</th>
                <th className="phs-num">Units</th>
              </tr>
            </thead>
            <tbody>
              {uploads.map((u) => (
                <tr key={u.id}>
                  <td data-label="File">{u.fileName}</td>
                  <td data-label="Report generated">
                    {u.reportGeneratedAt ? when(u.reportGeneratedAt) : "—"}
                  </td>
                  <td data-label="Uploaded by">
                    {u.uploadedBy ?? "—"} · {when(u.uploadedAt)}
                  </td>
                  <td data-label="Status">
                    <span
                      className={`bill-status phs-badge phs-badge--${u.status === "committed" ? "ok" : "review"}`}
                    >
                      {u.status === "committed" ? "Applied" : "Waiting to apply"}
                    </span>
                    {u.status === "preview" ? (
                      <button
                        type="button"
                        className="flow-btn flow-btn-ghost flow-btn-mini phs-review"
                        onClick={() => onReview(u.id)}
                      >
                        Review
                      </button>
                    ) : null}
                  </td>
                  <td data-label="Items" className="phs-num">
                    {qty(u.itemCount)}
                  </td>
                  <td data-label="Units" className="phs-num">
                    {qty(u.totalUnits)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pagination
        page={paging.page}
        pageSize={paging.pageSize}
        total={data?.total ?? 0}
        onChange={paging.setPage}
        onPageSizeChange={paging.setPageSize}
        disabled={isFetching}
        unit="uploads"
      />
    </section>
  );
}

export default function StockReportPanel() {
  const role = useAuthStore((s) => s.currentDoctor?.role);
  const canUpload = hasCapability(role, CAPABILITIES.PHARMACY_STOCK_UPLOAD);
  const pickerId = useId();
  const picker = useRef(null);
  const panel = useRef(null);
  const { search, setSearch, q, clear: clearSearch } = useUrlSearch("d_q", () => setPage(1));
  const [filter, setFilter] = useUrlState("d_filter", "all");
  const [page, setPage] = useUrlState("d_page", 1, asNumber);
  const [pageSize, setPageSize] = useUrlState("d_size", 50, asNumber);
  const [uploadId, setUploadId] = useState(null);
  const [linking, setLinking] = useState(null);
  const [uploadError, setUploadError] = useState("");
  const [dismissedId, setDismissedId] = useState(null);
  const [historyPage, setHistoryPage] = useState(1);
  const [historySize, setHistorySize] = useState(10);
  const uploads = useStockUploads(canUpload, {
    limit: historySize,
    offset: (historyPage - 1) * historySize,
  });
  const pendingId = uploads.data?.uploads.find((u) => u.status === "preview")?.id ?? null;

  useEffect(() => {
    if (!uploadId && pendingId && pendingId !== dismissedId) setUploadId(pendingId);
  }, [uploadId, pendingId, dismissedId]);

  const review = (id) => {
    setDismissedId(null);
    setUploadId(id);
    panel.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const { data: summary } = useStockSummary();
  const list = useStockList({
    ...(q ? { q } : {}),
    filter,
    limit: pageSize,
    offset: (page - 1) * pageSize,
  });
  const create = useCreateStockUpload();
  const items = list.data?.items ?? [];
  const total = list.data?.total ?? 0;
  const last = summary?.lastUpload;

  const choose = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploadError("");
    try {
      const upload = await create.mutateAsync(file);
      setUploadId(upload.id);
    } catch (err) {
      setUploadError(requestErrorOf(err, "Could not read the stock report"));
    }
  };

  const clearFilters = () => {
    clearSearch();
    setFilter("all");
    setPage(1);
  };

  return (
    <div ref={panel} className="phs-panel">
      <header className="phs-head">
        <div>
          <div className="info-tip-row">
            <h2 className="phs-title phs-title--sub">Stock report</h2>
            {canUpload ? (
              <InfoTip label="the stock report">
                Export <strong>Item Wise Stock Report</strong> as .xlsx and upload it here. You will
                see what changes before anything is applied.
              </InfoTip>
            ) : null}
          </div>
          <p className="phs-sub">
            {last
              ? `Updated ${when(last.committedAt)} from ${last.fileName}${last.committedBy ? ` by ${last.committedBy}` : ""}${last.reportGeneratedAt ? ` · report generated ${when(last.reportGeneratedAt)}` : ""}`
              : "No stock report uploaded yet"}
          </p>
        </div>
        {canUpload ? (
          <div className="phs-head__acts">
            <button
              type="button"
              className="flow-btn flow-btn-primary phs-upload"
              disabled={create.isPending}
              onClick={() => picker.current?.click()}
            >
              <Upload size={15} aria-hidden="true" />
              {create.isPending ? "Reading file…" : "Upload stock sheet"}
            </button>
            <input
              id={pickerId}
              ref={picker}
              type="file"
              accept={XLSX_ACCEPT}
              className="sr-only"
              tabIndex={-1}
              aria-label="Stock report file"
              disabled={create.isPending}
              onChange={choose}
            />
          </div>
        ) : null}
      </header>

      {uploadError ? (
        <p className="bill-dialog__error phs-error" role="alert">
          {uploadError}
        </p>
      ) : null}

      {uploadId ? (
        <StockUploadPreview
          key={uploadId}
          id={uploadId}
          onDone={() => {
            setDismissedId(uploadId);
            setUploadId(null);
          }}
        />
      ) : null}

      <Summary summary={summary} withRates={canUpload} />

      <section className="flow-card" aria-labelledby="phs-list-title">
        <div className="fset__cardhead">
          <CardTitle icon={Package} id="phs-list-title">
            Stock items
          </CardTitle>
          <span className="fset__count">{total}</span>
        </div>
        <div className="phs-filters">
          <SearchBox
            label="Search stock"
            placeholder="Search by item, company or generic name"
            value={search}
            onChange={setSearch}
            alwaysOpen
          />
          <PillGroup
            label="Filter stock"
            value={filter}
            options={FILTERS.filter((f) => canUpload || f.key !== "not_linked")}
            onChange={(key) => {
              setFilter(key);
              setPage(1);
            }}
          />
        </div>

        {list.isError ? (
          <ListFailed onRetry={list.refetch}>Unable to load stock.</ListFailed>
        ) : list.isLoading ? (
          <ListLoading>Loading stock…</ListLoading>
        ) : !items.length ? (
          q || filter !== "all" ? (
            <ListEmpty icon={SearchX} action={{ label: "Clear filters", onClick: clearFilters }}>
              No stock items match the current filters.
            </ListEmpty>
          ) : (
            <ListEmpty>
              No stock uploaded yet.
              {canUpload
                ? " Upload the Item Wise Stock Report to start."
                : " Ask the pharmacy admin to upload the stock report."}
            </ListEmpty>
          )
        ) : (
          <>
            <div className="fset__scroll">
              <TableLoading loading={list.isFetching} />
              <table className="flow-table phs-table" aria-label="Stock items">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th className="phs-num">Qty</th>
                    <th className="phs-num">Sale price / unit</th>
                    <th>Category</th>
                    {canUpload ? (
                      <>
                        <th className="phs-num">Purchase total</th>
                        <th className="phs-num">Margin</th>
                        <th>Prescription names</th>
                      </>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {items.map((i) => (
                    <tr key={i.itemKey} className={i.qty <= 0 ? "phs-row--out" : ""}>
                      <td data-label="Item">
                        <span className="phs-item">{i.itemName}</span>
                        {i.company ? <span className="phs-meta">{i.company}</span> : null}
                      </td>
                      <td data-label="Qty" className="phs-num">
                        {i.qty <= 0 ? (
                          <span className="bill-status phs-badge phs-badge--out">Out of stock</span>
                        ) : (
                          qty(i.qty)
                        )}
                      </td>
                      <td data-label="Sale price / unit" className="phs-num">
                        {i.unitSalePrice === null ? "—" : rupees(i.unitSalePrice)}
                      </td>
                      <td data-label="Category">{i.category ?? "—"}</td>
                      {canUpload ? (
                        <>
                          <td data-label="Purchase total" className="phs-num">
                            {i.purchaseTotal === null ? "—" : rupees(i.purchaseTotal)}
                          </td>
                          <td data-label="Margin" className="phs-num">
                            {i.margin === null ? "—" : rupees(i.margin)}
                          </td>
                          <td data-label="Prescription names">
                            <button
                              type="button"
                              className={`phs-links${realLinks(i.links).length ? "" : " phs-links--none"}`}
                              onClick={() => setLinking(i.itemKey)}
                              aria-label={`Edit prescription names for ${i.itemName}`}
                            >
                              {realLinks(i.links).length
                                ? `${realLinks(i.links).length} linked`
                                : "Not linked — link now"}
                            </button>
                          </td>
                        </>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              page={page}
              pageSize={pageSize}
              total={total}
              onChange={setPage}
              onPageSizeChange={setPageSize}
              disabled={list.isFetching}
              unit="items"
            />
          </>
        )}
      </section>

      {canUpload ? (
        <History
          data={uploads.data}
          isLoading={uploads.isLoading}
          isError={uploads.isError}
          isFetching={uploads.isFetching}
          onReview={review}
          paging={{
            page: historyPage,
            pageSize: historySize,
            setPage: setHistoryPage,
            setPageSize: setHistorySize,
          }}
        />
      ) : null}

      <StockLinkDialog itemKey={linking} onClose={() => setLinking(null)} />
    </div>
  );
}
