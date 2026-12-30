import { Fragment, useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Pencil, Plus, Trash2, Undo2 } from "lucide-react";
import ConfirmModal from "../../ui/ConfirmModal";
import {
  useChangeLineQuantity,
  useRemoveBillLine,
  useRemoveBillPackage,
  useSetLineDiscount,
  useSetLinePrice,
  useSetPackageDiscount,
} from "../../../queries/hooks/useBilling";
import useAuthStore from "../../../stores/authStore";
import { CAPABILITIES, REFUND_CAPABILITY, hasCapability } from "../../../../shared/permissions.js";
import {
  NOTE_REQUIRED_CANCEL_REASON,
  ORDERING_CANCEL_REASONS,
} from "../../../../shared/testCancelReasons.js";
import { errorOf, fromPaise, moneyTyped } from "../format";
import { ORDER_STATE_NOTE, orderStateText, paymentRuleText } from "./lineText";
import { ITEM_SEARCH_ID } from "./AddItems";
import { useGoneLine } from "./useGoneLine";
import { discountNote, discountText, packageTarget } from "./ManualDiscountFields";
import TeamNote from "../../giniflow/TeamNote";
import RefundForDiscount, { takenAbove } from "./RefundForDiscount";
import CounterSelect, { CounterSelectField } from "./CounterSelect";
import TextArea from "../../ui/TextArea.jsx";

const REFUND_INSTEAD = ["taken_above_bill", "line_credited"];

const LINE_DISCOUNT_KINDS = [
  { value: "percent", label: "%" },
  { value: "flat", label: "₹" },
];

function QuantityCell({ bill, line, locked, onBill, onError }) {
  const change = useChangeLineQuantity();
  const [value, setValue] = useState(String(line.quantity));

  useEffect(() => setValue(String(line.quantity)), [line.quantity]);

  if (!bill.editable || !line.allow_quantity || locked)
    return (
      <td data-label="Qty" className="bc-num">
        {line.quantity}
      </td>
    );

  const commit = async () => {
    const quantity = Number(value);
    if (!Number.isInteger(quantity) || quantity === line.quantity) {
      setValue(String(line.quantity));
      return;
    }
    try {
      onBill(
        await change.mutateAsync({
          billId: bill.id,
          visitId: bill.visit_id,
          lineId: line.id,
          quantity,
        }),
      );
    } catch (e) {
      setValue(String(line.quantity));
      onError(errorOf(e, "That quantity could not be changed"));
    }
  };

  return (
    <td data-label="Qty" className="bc-num">
      <span className="sr-only">{line.quantity}</span>
      <input
        className="bc-qty"
        type="number"
        min="1"
        max={line.max_quantity ?? undefined}
        value={value}
        aria-label={`Quantity for ${line.bill_name}`}
        disabled={change.isPending}
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      />
    </td>
  );
}

function priceNoteText(line) {
  if (line.no_charge) return "No charge";
  if (line.agreed_rate === null) {
    return line.rate > 0 ? "Category rate for this patient" : "Needs this patient's price";
  }
  if (!line.agreed_by) return "Price from HealthRay bill";
  return `Price for this patient${line.agreed_by_name ? ` · set by ${line.agreed_by_name}` : ""}`;
}

const typedValue = (discount) => (discount ? String(discount.value) : "");

function DiscountCell({ bill, line, ...rest }) {
  const save = useSetLineDiscount();
  return (
    <ManualDiscountCell
      bill={bill}
      line={line}
      target={line.id}
      pending={save.isPending}
      save={(kind, value) =>
        save.mutateAsync({ billId: bill.id, visitId: bill.visit_id, lineId: line.id, kind, value })
      }
      {...rest}
    />
  );
}

function PackageDiscountCell({ bill, pkg, ...rest }) {
  const save = useSetPackageDiscount();
  return (
    <ManualDiscountCell
      bill={bill}
      line={pkg.line}
      target={packageTarget(pkg.id)}
      pending={save.isPending}
      save={(kind, value) =>
        save.mutateAsync({
          billId: bill.id,
          visitId: bill.visit_id,
          packageItemId: pkg.id,
          kind,
          value,
        })
      }
      {...rest}
    />
  );
}

function ManualDiscountCell({
  bill,
  line,
  target,
  pending,
  save,
  onBill,
  onError,
  waiting,
  onStart,
  onRefused,
  onSettled,
}) {
  const shown = waiting[target] ?? line.manual_discount;
  const [kind, setKind] = useState(shown?.kind ?? "percent");
  const [value, setValue] = useState(typedValue(shown));
  const showAgain = () => {
    setKind(shown?.kind ?? "percent");
    setValue(typedValue(shown));
  };

  useEffect(showAgain, [shown?.kind, shown?.value]);

  if (!bill.editable) {
    return (
      <td data-label="Discount" className="bc-num">
        {fromPaise(line.discount)}
      </td>
    );
  }

  const commit = async (nextKind, nextValue) => {
    const number = Number(nextValue || 0);
    const matches = (discount) =>
      discount ? discount.kind === nextKind && discount.value === number : number === 0;
    if (matches(shown)) return;
    if (matches(line.manual_discount)) {
      onSettled(target);
      return;
    }
    if (!Number.isFinite(number) || number < 0 || (nextKind === "percent" && number > 100)) {
      onError(
        nextKind === "percent"
          ? "A percent discount must be between 0 and 100"
          : "Enter the discount in ₹",
      );
      showAgain();
      return;
    }
    onStart(target, line.patient_payable);
    try {
      const saved = await save(nextKind, number);
      onSettled(target);
      onBill(saved);
    } catch (e) {
      const over = takenAbove(e, bill);
      if (over) {
        onRefused(target, {
          kind: nextKind,
          value: number,
          payable: line.patient_payable - (bill.totals.payable - over.wanted_payable),
          collected: over.collected,
        });
        return;
      }
      showAgain();
      onError(errorOf(e, "That discount could not be saved"));
    }
  };

  return (
    <td data-label="Discount" className="bc-num">
      <div className="bc-ldisc">
        <CounterSelect
          className="bc-ldisc__kind"
          ariaLabel={`Discount type for ${line.bill_name}`}
          value={kind}
          disabled={pending}
          options={LINE_DISCOUNT_KINDS}
          onChange={(next) => {
            setKind(next);
            if (value.trim()) commit(next, value);
          }}
        />
        <input
          className="bc-ldisc__value"
          inputMode="decimal"
          placeholder="0"
          aria-label={`Discount for ${line.bill_name}`}
          value={value}
          disabled={pending}
          onChange={(e) => setValue(moneyTyped(e.target.value))}
          onBlur={() => commit(kind, value)}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
      </div>
      {!waiting[target] && line.discount > 0 && (
        <span className="bc-ldisc__taken">−{fromPaise(line.discount)}</span>
      )}
    </td>
  );
}

function PriceNote({ line }) {
  if (!line.no_charge && !line.price_per_patient && line.agreed_rate === null) return null;
  return <div className="bc-hint bc-line-price">{priceNoteText(line)}</div>;
}

const RADIOLOGY = /radio|x-?ray|ultra|usg|scan|echo|imaging/i;

function categoryOf(line) {
  if (line.item_kind === "consultation")
    return { tone: "cons", label: "Consultation", noun: "consultation" };
  if (line.item_kind === "test") {
    return RADIOLOGY.test(line.group_name || "")
      ? { tone: "rad", label: "Radiology", noun: "radiology test" }
      : { tone: "lab", label: "Lab", noun: "lab test" };
  }
  if (line.item_kind === "procedure")
    return { tone: "proc", label: "Procedure", noun: "procedure" };
  return { tone: "other", label: "Other", noun: "other item" };
}

const sumOf = (lines, key) => lines.reduce((sum, line) => sum + line[key], 0);

function packageManual(parts) {
  const manuals = parts.map((line) => line.manual_discount).filter(Boolean);
  if (!manuals.length) return null;
  if (manuals[0].kind === "percent") return manuals[0];
  return {
    ...manuals[0],
    value: Math.round(manuals.reduce((sum, manual) => sum + manual.value, 0) * 100) / 100,
  };
}

function withPackages(lines) {
  const packages = new Map();
  const entries = [];
  for (const line of lines) {
    if (!line.package_item_id) {
      entries.push({ key: line.id, line });
      continue;
    }
    const known = packages.get(line.package_item_id);
    if (known) {
      known.parts.push(line);
      continue;
    }
    const pkg = { id: line.package_item_id, name: line.package_name, parts: [line] };
    packages.set(line.package_item_id, pkg);
    entries.push({ key: `package-${line.package_item_id}`, pkg });
  }
  for (const pkg of packages.values()) {
    pkg.line = {
      ...pkg.parts[0],
      id: `package-${pkg.id}`,
      bill_name: pkg.name,
      quantity: 1,
      rate: pkg.parts.reduce((sum, line) => sum + line.rate * line.quantity, 0),
      discount: sumOf(pkg.parts, "discount"),
      patient_payable: sumOf(pkg.parts, "patient_payable"),
      manual_discount: packageManual(pkg.parts),
      source: pkg.parts.some((line) => line.source === "ordered") ? "ordered" : pkg.parts[0].source,
    };
  }
  return entries;
}

function discountsToGive(entries, starts, waiting) {
  return entries.flatMap(({ line, pkg }) => {
    const target = pkg ? packageTarget(pkg.id) : line.id;
    const row = pkg ? pkg.line : line;
    const refused = waiting[target];
    const discount = refused ?? row.manual_discount;
    if (starts[target] === undefined || !discount) return [];
    const off = starts[target] - (refused ? refused.payable : row.patient_payable);
    if (off <= 0) return [];
    return [
      {
        target,
        kind: discount.kind,
        value: String(discount.kind === "percent" ? discount.value : off / 100),
        reason: "",
        by: `${discountText(discount)} off ${row.bill_name}`,
        off,
        waiting: Boolean(refused),
        short: refused ? row.patient_payable - refused.payable : 0,
      },
    ];
  });
}

const without = (target) => (was) =>
  Object.fromEntries(Object.entries(was).filter(([key]) => key !== target));

const counted = (count, noun) => `${count} ${noun}${count === 1 ? "" : "s"}`;

const clock = (value) =>
  new Date(value).toLocaleTimeString("en-IN", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });

function AfterConsultHeading({ lines }) {
  const total = lines.reduce((sum, line) => sum + line.patient_payable, 0);
  const orderedBy = [
    ...new Set(lines.map((line) => line.after_consult.ordered_by_name).filter(Boolean)),
  ];
  const first = lines.map((line) => line.after_consult.ordered_at).sort()[0];
  return (
    <tr className="bc-later">
      <th colSpan={8} scope="colgroup">
        <span className="bc-later__title">New tests after the consultation</span>
        <span className="bc-later__meta">
          {[
            counted(lines.length, "test"),
            fromPaise(total),
            orderedBy.length && `ordered by ${orderedBy.join(", ")}`,
            first && `from ${clock(first)}`,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </th>
    </tr>
  );
}

function includesText(lines) {
  const counts = new Map();
  for (const line of lines) {
    const { noun } = categoryOf(line);
    counts.set(noun, (counts.get(noun) || 0) + 1);
  }
  const parts = [...counts].map(([noun, count]) => counted(count, noun));
  const listed =
    parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
  return `This bill includes ${listed}.`;
}

function LineActions({ actions }) {
  return (
    <div className="bc-line-acts">
      {actions.map((action) => (
        <button
          key={action.label}
          type="button"
          className={action.danger ? "bc-icon-btn bc-icon-btn--danger" : "bc-icon-btn"}
          aria-label={action.aria}
          title={action.label}
          onClick={action.run}
        >
          <action.Icon size={16} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}

const focusItemSearch = () => {
  const input = document.getElementById(ITEM_SEARCH_ID);
  input?.scrollIntoView({ block: "center", behavior: "smooth" });
  input?.focus({ preventScroll: true });
};

const openItemSearch = (form) => {
  form.set("addOpen", true);
  requestAnimationFrame(() => requestAnimationFrame(focusItemSearch));
};

export default function BillLinesTable({ bill, onBill, form, onRefundDiscount }) {
  const remove = useRemoveBillLine();
  const removeGroup = useRemoveBillPackage();
  const reloadIfGone = useGoneLine({ billId: bill.id, onBill });
  const setPrice = useSetLinePrice();
  const [expanded, setExpanded] = useState(() => new Set());
  const me = useAuthStore((st) => st.currentDoctor);
  const admin = hasCapability(me?.role, CAPABILITIES.ADMIN);
  const [pricing, setPricing] = useState(null);
  const mayChangePrice = (line) =>
    line.agreed_rate === null || !line.agreed_by || line.agreed_by === me?.id || admin;
  const mayRemove = (line) => line.source !== "ordered" || line.added_by === me?.id || admin;
  const ordered = (line) => line?.source === "ordered";
  const fromDoctorOrder = (line) =>
    !goingPackage && bill.status === "draft" && line?.source === "lab_order";
  const removing = form.value.removing;
  const laterTests = bill.lines.filter((line) => line.after_consult);
  const rows = [...bill.lines.filter((line) => !line.after_consult), ...laterTests];
  const entries = withPackages(rows);
  const goingPackage = removing?.packageId
    ? entries.find((entry) => entry.pkg?.id === removing.packageId)?.pkg || null
    : null;
  const going = goingPackage
    ? goingPackage.line
    : removing
      ? bill.lines.find((line) => line.id === removing.lineId) || null
      : null;
  const reason = going ? removing.reason : "";
  const setReason = (next) => form.set("removing", (was) => was && { ...was, reason: next });
  const cancelReason = going ? removing.cancelReason || "" : "";
  const setCancelReason = (next) =>
    form.set("removing", (was) => was && { ...was, cancelReason: next });
  const cancelsOrder = fromDoctorOrder(going);
  const reasonRequired =
    ordered(going) || (cancelsOrder && cancelReason === NOTE_REQUIRED_CANCEL_REASON);
  const [error, setError] = useState(null);
  const [starts, setStarts] = useState({});
  const [waiting, setWaiting] = useState({});
  useEffect(() => {
    setStarts({});
    setWaiting({});
  }, [bill.id, Boolean(bill.editing)]);
  const toGive = discountsToGive(entries, starts, waiting);
  const refused = toGive.filter((item) => item.waiting);
  const overPaid = refused.length
    ? {
        items: toGive,
        collected: waiting[refused[0].target].collected,
        back:
          waiting[refused[0].target].collected -
          bill.totals.payable +
          refused.reduce((sum, item) => sum + item.short, 0),
      }
    : null;
  const discountCells = {
    waiting,
    onStart: (target, payable) =>
      setStarts((was) => (target in was ? was : { ...was, [target]: payable })),
    onRefused: (target, discount) => {
      setError(null);
      setWaiting((was) => ({ ...was, [target]: discount }));
    },
    onSettled: (target) => {
      setError(null);
      setWaiting(without(target));
    },
  };
  const [paidLine, setPaidLine] = useState(null);
  const swapping = bill.editing ? form.value.swapping : [];
  const swapsOut = (line) => swapping.includes(line.id);
  const refundsInstead = Boolean(going) && !goingPackage && paidLine === going.id;
  const maySwap = (line) =>
    Boolean(bill.editing) &&
    line.item_kind !== "consultation" &&
    hasCapability(me?.role, REFUND_CAPABILITY);
  const swapOut = () => {
    form.set("swapping", (was) => [...new Set([...was, going.id])]);
    form.drop("removing");
    setPaidLine(null);
  };
  const keepLine = (line) => form.set("swapping", (was) => was.filter((id) => id !== line.id));
  const final = bill.status !== "draft";
  const atReception = final ? bill.lines.filter((line) => line.order_state) : [];
  const toggle = (id) =>
    setExpanded((was) => {
      const next = new Set(was);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const savePrice = async () => {
    setError(null);
    try {
      onBill(
        await setPrice.mutateAsync({
          billId: bill.id,
          visitId: bill.visit_id,
          lineId: pricing.line.id,
          agreed_rate: pricing.rate.trim(),
          reason: pricing.reason.trim(),
        }),
      );
      setPricing(null);
    } catch (e) {
      setError(errorOf(e, "That price could not be saved"));
    }
  };

  const drop = async () => {
    setError(null);
    try {
      onBill(
        goingPackage
          ? await removeGroup.mutateAsync({
              billId: bill.id,
              visitId: bill.visit_id,
              packageItemId: goingPackage.id,
              reason: reason.trim(),
            })
          : await remove.mutateAsync({
              billId: bill.id,
              visitId: bill.visit_id,
              lineId: going.id,
              reason: reason.trim(),
              ...(cancelsOrder ? { cancel_reason: cancelReason } : {}),
            }),
      );
      form.drop("removing");
    } catch (e) {
      if (!goingPackage && maySwap(going) && REFUND_INSTEAD.includes(e?.response?.data?.code)) {
        setPaidLine(going.id);
        return;
      }
      if (await reloadIfGone(e)) {
        form.drop("removing");
        return;
      }
      setError(errorOf(e, "That line could not be removed"));
    }
  };

  const packageActions = (pkg) =>
    !bill.editable || !pkg.parts.every(mayRemove)
      ? []
      : [
          {
            label: "Remove package",
            Icon: Trash2,
            aria: `Remove ${pkg.name}`,
            danger: true,
            run: () => {
              setError(null);
              form.set("removing", { packageId: pkg.id, reason: "" });
            },
          },
        ];

  const actionsFor = (line, { inPackage = false } = {}) =>
    !bill.editable
      ? []
      : swapsOut(line)
        ? [
            {
              label: "Keep on bill",
              Icon: Undo2,
              aria: `Keep ${line.bill_name} on the bill`,
              run: () => keepLine(line),
            },
          ]
        : [
            !inPackage &&
              (line.price_per_patient || line.agreed_rate !== null) &&
              mayChangePrice(line) && {
                label: "Change price",
                Icon: Pencil,
                aria: `Change price of ${line.bill_name}`,
                run: () => {
                  setError(null);
                  setPricing({
                    line,
                    rate: line.agreed_rate === null ? "" : String(line.agreed_rate / 100),
                    reason: "",
                  });
                },
              },
            mayRemove(line) && {
              label: "Remove",
              Icon: Trash2,
              aria: `Remove ${line.bill_name}`,
              danger: true,
              run: () => {
                setError(null);
                form.set("removing", { lineId: line.id, reason: "" });
              },
            },
          ].filter(Boolean);

  return (
    <section className="bc-card bc-items" aria-label="Bill lines">
      <div className="bc-card__bar">
        <h3 className="bc-card__heading">
          Bill Items
          <span className="bc-card__sub">{bill.bill_no || "Draft"}</span>
        </h3>
        {bill.editable && (
          <button type="button" className="bc-addbtn" onClick={() => openItemSearch(form)}>
            <Plus size={15} aria-hidden="true" />
            Add Service/Test
          </button>
        )}
      </div>
      {!bill.lines.length ? (
        <div className="empty-note">Nothing on this bill yet.</div>
      ) : (
        <>
          <div className="ltablewrap bc-stack">
            <table className="ltable bc-itable" aria-label="Bill lines">
              <thead>
                <tr>
                  <th className="bc-lineno">#</th>
                  <th>Service / Test</th>
                  <th>Category</th>
                  <th className="bc-num">Qty</th>
                  <th className="bc-num">Rate (₹)</th>
                  <th className="bc-num">Discount</th>
                  <th className="bc-num">Patient Pays (₹)</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry, index) => {
                  const line = entry.pkg ? entry.pkg.line : entry.line;
                  const lines = entry.pkg ? entry.pkg.parts : [entry.line];
                  const category = categoryOf(line);
                  const open = entry.pkg && expanded.has(entry.pkg.id);
                  return (
                    <Fragment key={entry.key}>
                      {lines.includes(laterTests[0]) && <AfterConsultHeading lines={laterTests} />}
                      <tr className={line.after_consult ? "bc-later-line" : undefined}>
                        <th scope="row" className="bc-lineno">
                          {index + 1}
                        </th>
                        <td data-label="Service / Test">
                          {entry.pkg ? (
                            <button
                              type="button"
                              className="bc-pkg__toggle"
                              aria-expanded={open}
                              aria-controls={entry.pkg.parts
                                .map((part) => `bc-pkg-part-${part.id}`)
                                .join(" ")}
                              onClick={() => toggle(entry.pkg.id)}
                            >
                              {open ? (
                                <ChevronDown size={15} aria-hidden="true" />
                              ) : (
                                <ChevronRight size={15} aria-hidden="true" />
                              )}
                              <span className="bc-item__name">{line.bill_name}</span>
                            </button>
                          ) : (
                            <div className="bc-item__name">{line.bill_name}</div>
                          )}
                          <div className="bc-item__sub">
                            {entry.pkg
                              ? `Package · ${entry.pkg.parts.map((part) => part.bill_name).join(", ")}`
                              : [
                                  line.bill_code,
                                  line.payment_rule &&
                                    line.payment_rule !== "full" &&
                                    paymentRuleText(line.payment_rule),
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                          </div>
                          {lines.filter(swapsOut).map((part) => (
                            <span className="badge b-amb" key={`swap-${part.id}`}>
                              {entry.pkg ? `${part.bill_name}: ` : ""}
                              Wrong item — refund when saved
                            </span>
                          ))}
                          {line.is_outsourced && <span className="badge b-pu">Outsourced</span>}
                          {line.membership_benefit && (
                            <span className="badge b-grn">
                              Covered by membership
                              {line.membership_benefit === "dietitian" ? " (dietitian)" : ""}
                            </span>
                          )}
                          {line.source === "lab_case" && (
                            <span className="badge b-blu">from lab report</span>
                          )}
                          {final &&
                            lines
                              .filter((part) => part.order_state)
                              .map((part) => (
                                <span className="badge b-amb" key={part.id}>
                                  {entry.pkg ? `${part.bill_name}: ` : ""}
                                  {orderStateText(part.order_state)}
                                </span>
                              ))}
                          {ordered(line) && (
                            <span className="badge b-blu">
                              ordered{line.added_by_name ? ` by ${line.added_by_name}` : ""}
                            </span>
                          )}
                          {!entry.pkg && <PriceNote line={line} />}
                          {lines
                            .filter((part) => part.team_note)
                            .map((part) => (
                              <TeamNote note={part.team_note} key={part.id} />
                            ))}
                          {line.manual_discount && (
                            <div className="bc-hint bc-line-price">
                              Discount {discountNote(line.manual_discount)}
                            </div>
                          )}
                        </td>
                        <td data-label="Category">
                          <span className={`bc-cat bc-cat--${category.tone}`}>
                            {category.label}
                          </span>
                        </td>
                        {entry.pkg ? (
                          <td data-label="Qty" className="bc-num">
                            1
                          </td>
                        ) : (
                          <QuantityCell
                            bill={bill}
                            line={line}
                            locked={!mayRemove(line)}
                            onBill={onBill}
                            onError={setError}
                          />
                        )}
                        <td data-label="Rate" className="bc-num">
                          {fromPaise(line.rate)}
                        </td>
                        {entry.pkg ? (
                          <PackageDiscountCell
                            bill={bill}
                            pkg={entry.pkg}
                            onBill={onBill}
                            onError={setError}
                            {...discountCells}
                          />
                        ) : (
                          <DiscountCell
                            bill={bill}
                            line={line}
                            onBill={onBill}
                            onError={setError}
                            {...discountCells}
                          />
                        )}
                        <td data-label="Patient pays" className="bc-num bc-num--strong">
                          {fromPaise(line.patient_payable)}
                        </td>
                        <td data-label="" className="bc-cell-actions">
                          <LineActions
                            actions={entry.pkg ? packageActions(entry.pkg) : actionsFor(line)}
                          />
                        </td>
                      </tr>
                      {open &&
                        entry.pkg.parts.map((part) => (
                          <tr key={part.id} id={`bc-pkg-part-${part.id}`} className="bc-pkg__part">
                            <th scope="row" className="bc-lineno">
                              <span className="sr-only">Part of {entry.pkg.name}</span>
                            </th>
                            <td data-label="Service / Test">
                              <div className="bc-item__name">{part.bill_name}</div>
                              <div className="bc-item__sub">Part of {entry.pkg.name}</div>
                            </td>
                            <td data-label="Category">
                              <span className={`bc-cat bc-cat--${categoryOf(part).tone}`}>
                                {categoryOf(part).label}
                              </span>
                            </td>
                            <td data-label="Qty" className="bc-num">
                              {part.quantity}
                            </td>
                            <td data-label="Rate" className="bc-num">
                              {fromPaise(part.rate)}
                            </td>
                            <td data-label="Discount" className="bc-num">
                              {part.discount > 0 ? `−${fromPaise(part.discount)}` : "—"}
                            </td>
                            <td data-label="Patient pays" className="bc-num">
                              {fromPaise(part.patient_payable)}
                            </td>
                            <td data-label="" className="bc-cell-actions">
                              <LineActions actions={actionsFor(part, { inPackage: true })} />
                            </td>
                          </tr>
                        ))}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="bc-items__info">{includesText(bill.lines)}</p>
          <div className="bc-items__total">
            <span>Total (Patient Payable)</span>
            <strong>{fromPaise(bill.totals.payable)}</strong>
          </div>
        </>
      )}
      {atReception.map((line) => (
        <div className="bc-hint" role="note" key={line.id}>
          {line.bill_name} {ORDER_STATE_NOTE[line.order_state]} — cancel this bill and bill it again
          without it.
        </div>
      ))}
      {error && <div className="bc-err">{error}</div>}
      {overPaid && (
        <RefundForDiscount
          bill={bill}
          overPaid={overPaid}
          onBill={onBill}
          onRefund={onRefundDiscount}
          onRemove={(target) => setWaiting(without(target))}
          onKeep={() => setWaiting({})}
          keepLabel={refused.length > 1 ? "Remove all" : "Remove discount"}
        />
      )}

      <ConfirmModal
        open={!!going}
        title={going ? `Remove ${going.bill_name}?` : ""}
        confirmLabel={
          refundsInstead
            ? "Refund when saved"
            : goingPackage
              ? "Remove package"
              : cancelsOrder
                ? "Remove and cancel test"
                : "Remove line"
        }
        busy={remove.isPending || removeGroup.isPending}
        error={error}
        message={
          <>
            {refundsInstead && (
              <p className="bc-hint" role="status">
                {going.bill_name} ({fromPaise(going.patient_payable)}) is already paid. It can be
                refunded on this same bill: add the correct item, then save. Only the difference
                goes back to the patient.
              </p>
            )}
            {cancelsOrder && (
              <>
                <p className="bc-hint" role="note">
                  The doctor ordered {going.bill_name}. Removing it also cancels it on the order, so
                  the lab will not run it and it leaves the pending list.
                </p>
                <CounterSelectField
                  label="Why is the test being cancelled? (required)"
                  placeholder="Choose a reason"
                  value={cancelReason}
                  options={ORDERING_CANCEL_REASONS}
                  onChange={setCancelReason}
                />
              </>
            )}
            <label className="bc-field">
              <span className="bc-field__lbl">
                {goingPackage
                  ? `This removes ${goingPackage.parts.map((part) => part.bill_name).join(", ")}. Why is it being removed?`
                  : cancelsOrder
                    ? "Note"
                    : "Why is this line being removed?"}{" "}
                {reasonRequired ? "(required)" : "(optional)"}
              </span>
              <TextArea
                className="bc-field__in"
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
          </>
        }
        confirmDisabled={(reasonRequired && !reason.trim()) || (cancelsOrder && !cancelReason)}
        onConfirm={refundsInstead ? swapOut : drop}
        onCancel={() => {
          setPaidLine(null);
          form.drop("removing");
        }}
      />

      <ConfirmModal
        open={!!pricing}
        title={pricing ? `Price of ${pricing.line.bill_name} for this patient` : ""}
        confirmLabel="Save price"
        variant="brand"
        busy={setPrice.isPending}
        error={error}
        confirmDisabled={!pricing?.rate.trim() || !pricing?.reason.trim()}
        message={
          pricing && (
            <>
              <label className="bc-field">
                <span className="bc-field__lbl">Price ₹</span>
                <input
                  className="bc-field__in"
                  inputMode="decimal"
                  value={pricing.rate}
                  onChange={(e) => setPricing({ ...pricing, rate: moneyTyped(e.target.value) })}
                />
              </label>
              <label className="bc-field">
                <span className="bc-field__lbl">Why is the price changing?</span>
                <TextArea
                  className="bc-field__in"
                  rows={2}
                  value={pricing.reason}
                  onChange={(e) => setPricing({ ...pricing, reason: e.target.value })}
                />
              </label>
            </>
          )
        }
        onConfirm={savePrice}
        onCancel={() => setPricing(null)}
      />
    </section>
  );
}
