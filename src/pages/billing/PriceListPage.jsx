import { useEffect, useId, useMemo, useState } from "react";
import {
  useBillingGroups,
  useBillingPriceList,
  useRenewBillingPriceList,
  useSaveBillingPriceList,
} from "../../queries/hooks/useBillingMaster";
import { toast } from "../../stores/uiStore";
import Pagination from "../../components/ui/Pagination";
import ConfirmModal from "../../components/ui/ConfirmModal";
import Dropdown from "../../components/ui/Dropdown";
import DatePicker from "../../components/DatePicker";
import { DATE_FIELD_STYLE } from "../../components/billing/ReportFields";
import useDebounced from "../../hooks/useDebounced";
import useViewportFill from "../../hooks/useViewportFill";
import { useIsMobile } from "../../hooks/useIsMobile";
import { errorOf, moneyTyped, rupees } from "../../components/billing/format";
import { financialYearEnd } from "../../../shared/financialYear";
import { ITEM_KINDS, PRICE_LIST_SAVE_MAX } from "../../../shared/billingVocab";
import "../../styles/flow.css";
import "../flow/FlowSettings.css";
import "./billing.css";
import "./billingUi.css";
import "./priceList.css";

const KIND_LABELS = {
  test: "Tests",
  consultation: "Consultations",
  procedure: "Procedures",
  medicine: "Medicines",
  other: "Other",
};

const DATE_STYLE = { ...DATE_FIELD_STYLE, height: 32 };

const keyOf = (code, itemId) => `${code}:${itemId}`;
const ownText = (price) => (price.own_rate === null ? "" : String(price.own_rate));
const isChange = (edit) => edit.value !== "" && Number(edit.value) !== edit.own_rate;
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

const longDate = (isoDate) =>
  isoDate
    ? new Date(`${isoDate}T00:00:00Z`).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : "";

const chunks = (list, size) =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) =>
    list.slice(i * size, (i + 1) * size),
  );

function hintFor(price, parentLabel, changed) {
  if (changed) return "New price";
  if (price.source === "own") return "Own price";
  if (price.source === "parent") return `From ${parentLabel}`;
  return "Base price";
}

function PriceCell({ item, category, parentLabel, price, edit, error, onEdit, onBlur }) {
  const value = edit ? edit.value : ownText(price);
  const changed = edit && isChange(edit);
  return (
    <td
      data-label={category.display_label}
      className={`bill-pl__cell${changed ? " bill-pl__cell--changed" : ""}${error ? " bill-pl__cell--error" : ""}`}
    >
      <input
        className="jb-assign bill-pl__input"
        inputMode="decimal"
        aria-label={`${category.display_label} price for ${item.name}`}
        aria-invalid={error ? true : undefined}
        title={error ?? undefined}
        placeholder={price.source === "own" ? "" : rupees(price.rate)}
        value={value}
        onChange={(e) => onEdit(moneyTyped(e.target.value))}
        onBlur={onBlur}
      />
      <span className="bill-pl__hint">{hintFor(price, parentLabel, changed)}</span>
    </td>
  );
}

function EndingBanner({ ending, busy, onRenew }) {
  if (!ending?.rates || ending.days_left > 30) return null;
  const when =
    ending.days_left === 0
      ? "today"
      : ending.days_left === 1
        ? "tomorrow"
        : `in ${ending.days_left} days`;
  return (
    <div className="flow-card bill-pl__banner" role="status">
      <div>
        <strong>
          {plural(ending.rates, "price")} across{" "}
          {plural(ending.categories, "category", "categories")}{" "}
          {ending.rates === 1 ? "ends" : "end"} {when} ({longDate(ending.end_date)}).
        </strong>
        <div className="fset__cardsub">
          Carry them into {longDate(ending.next.from)} – {longDate(ending.next.to)} unchanged, then
          edit only the prices that change. After they end, new bills use the parent category's
          price or the base price.
        </div>
      </div>
      <button type="button" className="flow-btn flow-btn-primary" disabled={busy} onClick={onRenew}>
        {busy ? "Carrying forward…" : "Carry prices forward"}
      </button>
    </div>
  );
}

export default function PriceListPage() {
  const { data: groups = [] } = useBillingGroups({ activeOnly: true });
  const [kind, setKind] = useState("test");
  const [groupId, setGroupId] = useState("");
  const [q, setQ] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [edits, setEdits] = useState({});
  const [errors, setErrors] = useState({});
  const [progress, setProgress] = useState(null);
  const [outcome, setOutcome] = useState("");
  const [confirmRenew, setConfirmRenew] = useState(false);
  const needle = useDebounced(q.trim(), 300);
  const ids = useId();
  const save = useSaveBillingPriceList();
  const renew = useRenewBillingPriceList();
  const list = useBillingPriceList({
    kind,
    groupId,
    q: needle,
    date: from,
    limit: String(pageSize),
    offset: String((page - 1) * pageSize),
  });
  const data = list.data;
  const today = data?.today ?? "";
  const startsOn = from || today;
  const endsOn = to || (startsOn ? financialYearEnd(startsOn) : "");
  const categories = data?.categories ?? [];
  const items = data?.items ?? [];
  const labelOf = useMemo(
    () => Object.fromEntries(categories.map((c) => [c.code, c.display_label])),
    [categories],
  );
  const changes = Object.values(edits).filter(isChange);
  const cards = useIsMobile();
  const fill = useViewportFill(items.length > 0 && !cards, 240);
  const saving = progress !== null;

  useEffect(() => {
    if (!changes.length) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [changes.length]);

  const pastEnd = !list.isFetching && data && !items.length && page > 1;
  useEffect(() => {
    if (pastEnd) setPage(1);
  }, [pastEnd]);

  const choose = (setter) => (value) => {
    setPage(1);
    setter(value);
  };
  const filter = (setter) => (e) => choose(setter)(e.target.value);
  const kindOptions = useMemo(
    () => [
      ...ITEM_KINDS.map((k) => ({ value: k, label: KIND_LABELS[k] ?? k })),
      { value: "", label: "All items" },
    ],
    [],
  );
  const groupOptions = useMemo(
    () => [
      { value: "", label: "All groups" },
      ...groups.map((g) => ({ value: String(g.id), label: g.name })),
    ],
    [groups],
  );

  const editCell = (item, category, price) => (value) => {
    const key = keyOf(category.code, item.service_item_id);
    setOutcome("");
    setErrors(({ [key]: _, ...rest }) => rest);
    setEdits((all) => {
      if (value === ownText(price)) {
        const { [key]: _, ...rest } = all;
        return rest;
      }
      return {
        ...all,
        [key]: {
          scheme_code: category.code,
          service_item_id: item.service_item_id,
          item_name: item.name,
          own_rate: price.own_rate,
          value,
        },
      };
    });
  };

  const settleBlank = (key) => () =>
    setEdits((all) => {
      if (all[key]?.value !== "") return all;
      const { [key]: _, ...rest } = all;
      return rest;
    });

  const discard = () => {
    setEdits({});
    setErrors({});
    setOutcome("");
  };

  const submit = async () => {
    const pending = changes;
    if (!pending.length) return;
    setOutcome("");
    setErrors({});
    let savedCount = 0;
    const failed = {};
    try {
      for (const batch of chunks(pending, PRICE_LIST_SAVE_MAX)) {
        setProgress({ done: savedCount + Object.keys(failed).length, total: pending.length });
        const result = await save.mutateAsync({
          valid_from: startsOn,
          valid_to: endsOn,
          changes: batch.map((edit) => ({
            scheme_code: edit.scheme_code,
            service_item_id: edit.service_item_id,
            rate: edit.value,
          })),
        });
        const savedKeys = result.saved.map((r) => keyOf(r.scheme_code, r.service_item_id));
        for (const f of result.failed) failed[keyOf(f.scheme_code, f.service_item_id)] = f.error;
        savedCount += savedKeys.length;
        setEdits((all) => {
          const next = { ...all };
          for (const key of savedKeys) delete next[key];
          return next;
        });
      }
    } catch (err) {
      const message = errorOf(err, "Could not save the prices");
      setErrors(failed);
      setProgress(null);
      setOutcome(
        `${savedCount ? `Saved ${plural(savedCount, "price")}. ` : ""}${message}. Your other changes are still here; try saving again.`,
      );
      toast(message, "error");
      return;
    }
    setProgress(null);
    setErrors(failed);
    const failedCount = Object.keys(failed).length;
    const range = `from ${longDate(startsOn)} to ${longDate(endsOn)}`;
    setOutcome(
      failedCount
        ? `Saved ${plural(savedCount, "price")} ${range}. ${plural(failedCount, "price")} could not be saved; see the marked boxes.`
        : `Saved ${plural(savedCount, "price")} ${range}. New bills use them from ${longDate(startsOn)}.`,
    );
    toast(
      failedCount
        ? `Saved ${savedCount}, ${failedCount} need attention`
        : `Saved ${plural(savedCount, "price")}`,
      failedCount ? "warn" : "success",
    );
  };

  const carryForward = async () => {
    setConfirmRenew(false);
    try {
      const result = await renew.mutateAsync({ end_date: data.ending.end_date });
      const message = `Carried ${plural(result.renewed, "price")} into ${longDate(result.valid_from)} – ${longDate(result.valid_to)}.`;
      setOutcome(message);
      toast(message, "success");
    } catch (err) {
      const message = errorOf(err, "Could not carry the prices forward");
      setOutcome(message);
      toast(message, "error");
    }
  };

  const errorList = Object.entries(errors);

  return (
    <div className="flow-root fset bill-ui bill-rates-page bill-pl">
      <div className="flow-card bill-pl__top">
        <div className="fset__cardhead bill-pl__titlebar">
          <h2 className="flow-sec-title">Price list</h2>
          <p className="bill-pl__lede">
            Type new prices and Save; new bills use them from the start date. Grey prices come from
            the parent category or the base price.
          </p>
        </div>
        <div className="bill-form bill-pl__filters">
          <div className="fset__field">
            <label htmlFor={`${ids}-kind`} id={`${ids}-kind-label`}>
              Show
            </label>
            <Dropdown
              id={`${ids}-kind`}
              value={kind}
              options={kindOptions}
              onChange={choose(setKind)}
            />
          </div>
          <div className="fset__field">
            <label htmlFor={`${ids}-group`} id={`${ids}-group-label`}>
              Group
            </label>
            <Dropdown
              id={`${ids}-group`}
              value={String(groupId)}
              options={groupOptions}
              onChange={choose(setGroupId)}
            />
          </div>
          <div className="fset__field">
            <label htmlFor={`${ids}-q`}>Search</label>
            <input
              id={`${ids}-q`}
              type="search"
              className="jb-assign"
              placeholder="Item name or code"
              value={q}
              onChange={filter(setQ)}
            />
          </div>
          <div className="fset__field fset__field--narrow">
            <label htmlFor={`${ids}-from`} id={`${ids}-from-label`}>
              New prices from
            </label>
            <DatePicker
              id={`${ids}-from`}
              value={startsOn}
              minDate={today || undefined}
              disabled={saving}
              clearable={false}
              yearNav
              onChange={choose(setFrom)}
              style={DATE_STYLE}
            />
          </div>
          <div className="fset__field fset__field--narrow">
            <label htmlFor={`${ids}-to`} id={`${ids}-to-label`}>
              Until
            </label>
            <DatePicker
              id={`${ids}-to`}
              value={endsOn}
              minDate={startsOn || undefined}
              disabled={saving}
              clearable={false}
              yearNav
              onChange={setTo}
              style={DATE_STYLE}
            />
          </div>
        </div>
      </div>

      <EndingBanner
        ending={data?.ending}
        busy={renew.isPending}
        onRenew={() => setConfirmRenew(true)}
      />

      {list.isError ? (
        <div className="flow-card bill-rates__empty" role="alert">
          Could not load the price list.{" "}
          <button
            type="button"
            className="flow-btn flow-btn-ghost flow-btn-mini"
            onClick={() => list.refetch()}
          >
            Try again
          </button>
        </div>
      ) : list.isLoading || !data ? (
        <div className="flow-card fset__cardsub" role="status">
          Loading the price list…
        </div>
      ) : (
        <div className="flow-card bill-rates bill-pl__main">
          <div className="fset__cardhead bill-pl__bar">
            <h2 className="flow-sec-title">{kind ? KIND_LABELS[kind] : "All items"}</h2>
            <span className="fset__count">{data.total}</span>
            <span className="flow-muted bill-rates__on">Prices as of {longDate(data.date)}</span>
            <span className="bill-pl__pending" aria-live="polite">
              {saving
                ? `Saving ${progress.done} of ${progress.total}…`
                : changes.length
                  ? `${plural(changes.length, "unsaved change")}`
                  : ""}
            </span>
            <button
              type="button"
              className="flow-btn flow-btn-ghost"
              disabled={!Object.keys(edits).length || saving}
              onClick={discard}
            >
              Discard
            </button>
            <button
              type="button"
              className="flow-btn flow-btn-primary"
              disabled={!changes.length || saving || !startsOn || !endsOn || endsOn < startsOn}
              title={endsOn < startsOn ? "Until can't be before the start date" : undefined}
              onClick={submit}
            >
              {saving
                ? "Saving…"
                : changes.length
                  ? `Save ${plural(changes.length, "change")}`
                  : "Save"}
            </button>
          </div>
          {outcome ? (
            <p className="bill-pl__outcome" role="status">
              {outcome}
            </p>
          ) : null}
          {errorList.length ? (
            <ul className="bill-pl__errors" aria-label="Prices not saved">
              {errorList.map(([key, message]) => {
                const edit = edits[key];
                const [code] = key.split(":");
                return (
                  <li key={key}>
                    <strong>
                      {edit?.item_name ?? "Item"} · {labelOf[code] ?? code}:
                    </strong>{" "}
                    {message}
                  </li>
                );
              })}
            </ul>
          ) : null}
          {!categories.length ? (
            <div className="fset__cardsub">
              No active categories yet. Add one under Categories to price items for it.
            </div>
          ) : !items.length ? (
            <div className="fset__cardsub">
              {needle ? "No item matches that search." : "No active items here."}
            </div>
          ) : (
            <div
              ref={fill.ref}
              className={`fset__scroll fset__scroll--wide bill-pl__scroll${cards ? " bill-pl__scroll--cards" : ""}`}
              style={fill.fitted ? { maxHeight: fill.height } : undefined}
            >
              <table
                className={`flow-table bill-pl__table${cards ? " bill-pl__table--cards" : ""}`}
                aria-label="Price list"
              >
                <thead>
                  <tr>
                    <th scope="col" className="bill-pl__sticky">
                      Item
                    </th>
                    <th scope="col">Base price</th>
                    {categories.map((c) => (
                      <th key={c.code} scope="col" title={c.display_label}>
                        {c.display_label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item.service_item_id}>
                      <th scope="row" className="bill-pl__sticky" data-label="Item">
                        <span className="bill-pl__name">{item.name}</span>
                        <span className="flow-muted bill-items__sub">
                          {item.code} · {item.group_name} › {item.subgroup_name}
                        </span>
                      </th>
                      <td data-label="Base price" className="bill-pl__base">
                        {rupees(item.base_price)}
                      </td>
                      {categories.map((category) => {
                        const key = keyOf(category.code, item.service_item_id);
                        return (
                          <PriceCell
                            key={category.code}
                            item={item}
                            category={category}
                            parentLabel={labelOf[category.parent_code]}
                            price={item.prices[category.code]}
                            edit={edits[key]}
                            error={errors[key]}
                            onEdit={editCell(item, category, item.prices[category.code])}
                            onBlur={settleBlank(key)}
                          />
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pagination
            page={page}
            pageSize={pageSize}
            total={data.total}
            onChange={setPage}
            onPageSizeChange={(size) => {
              setPage(1);
              setPageSize(size);
            }}
            disabled={list.isFetching}
            unit="items"
          />
        </div>
      )}
      <ConfirmModal
        open={confirmRenew}
        variant="primary"
        title="Carry prices into next year?"
        message={
          data?.ending
            ? `${plural(data.ending.rates, "price")} ending on ${longDate(data.ending.end_date)} will continue unchanged from ${longDate(data.ending.next.from)} to ${longDate(data.ending.next.to)}. You can still change any of them afterwards.`
            : ""
        }
        confirmLabel="Carry forward"
        busy={renew.isPending}
        onConfirm={carryForward}
        onCancel={() => setConfirmRenew(false)}
      />
    </div>
  );
}
