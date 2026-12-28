import { useId, useState } from "react";
import {
  useCreateAppLabPackage,
  useUpdateAppLabPackage,
} from "../../queries/hooks/useAppLabPackages";
import { requestErrorOf, rupees } from "./format";
import AppDialog, { AppField } from "./AppDialog";
import { ChosenItems } from "./DiscountForm";
import DiscountItemPicker from "./DiscountItemPicker";
import InfoTip from "../ui/InfoTip.jsx";
import ToggleSwitch from "../ui/ToggleSwitch";
import TextArea from "../ui/TextArea.jsx";

const MIN_TESTS = 2;

export const testsTotal = (tests) => tests.reduce((sum, t) => sum + Number(t.base_price || 0), 0);

const formOf = (pack) => ({
  name: pack?.name ?? "",
  description: pack?.description ?? "",
  price: pack ? String(pack.price) : "",
  sort_order: pack ? String(pack.sort_order) : "",
  allow_offers: !!pack?.allow_offers,
  is_active: !!pack?.is_active,
  tests: (pack?.tests ?? []).map((t) => ({
    id: t.service_item_id,
    name: t.is_active ? t.name : `${t.name} (switched off)`,
    base_price: t.base_price,
  })),
});

const bodyOf = (form) => ({
  name: form.name.trim(),
  description: form.description.trim() || null,
  price: Number(form.price),
  allow_offers: form.allow_offers,
  is_active: form.is_active,
  test_ids: form.tests.map((t) => t.id),
  ...(form.sort_order.trim() === "" ? {} : { sort_order: Number(form.sort_order) }),
});

export default function AppLabPackageForm({ pack, onClose }) {
  const editing = Boolean(pack);
  const [initial] = useState(() => formOf(pack));
  const [form, setForm] = useState(initial);
  const [error, setError] = useState("");
  const create = useCreateAppLabPackage();
  const update = useUpdateAppLabPackage();
  const busy = create.isPending || update.isPending;
  const id = useId();
  const total = testsTotal(form.tests);
  const price = Number(form.price) || 0;

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const turn = (key) => (on) => setForm((f) => ({ ...f, [key]: on }));

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    try {
      const body = bodyOf(form);
      if (editing) await update.mutateAsync({ id: pack.id, ...body });
      else await create.mutateAsync(body);
      onClose(editing ? `Saved package ${body.name}` : `Added package ${body.name}`);
    } catch (err) {
      setError(requestErrorOf(err, "Could not save the package"));
    }
  };

  return (
    <AppDialog
      title={editing ? `Edit ${pack.name}` : "Add a package"}
      subtitle="Test packages"
      error={error}
      dirty={form !== initial}
      busy={busy}
      ready={Boolean(form.name.trim() && price > 0 && form.tests.length >= MIN_TESTS)}
      submitLabel={editing ? "Save changes" : "Add package"}
      onSubmit={submit}
      onClose={() => onClose()}
    >
      <AppField id={`${id}-name`} label="Name shown to the patient" required wide>
        <input
          id={`${id}-name`}
          className="jb-assign"
          maxLength={120}
          placeholder="e.g. Diabetes check package"
          value={form.name}
          onChange={set("name")}
          required
        />
      </AppField>

      <div className="app-dialog__block">
        <DiscountItemPicker
          label="Add tests to the package"
          placeholder="Search by test name or code, e.g. HbA1c"
          kind="test"
          chosenIds={form.tests.map((t) => t.id)}
          onPick={({ id: itemId, name, base_price }) =>
            setForm((f) => ({ ...f, tests: [...f.tests, { id: itemId, name, base_price }] }))
          }
        />
        <ChosenItems
          items={form.tests}
          onRemove={(itemId) =>
            setForm((f) => ({ ...f, tests: f.tests.filter((t) => t.id !== itemId) }))
          }
        />
        <p className="fset__hint">
          {form.tests.length < MIN_TESTS
            ? "Choose at least 2 tests."
            : `${form.tests.length} tests, ${rupees(total)} if bought one by one.`}
        </p>
      </div>

      <div className="bill-form">
        <AppField
          id={`${id}-price`}
          label="Package price (₹)"
          required
          hint={
            price > 0 && total > 0
              ? price < total
                ? `Patients save ${rupees(total - price)}.`
                : "Not cheaper than the tests one by one."
              : "What the patient pays for all the tests."
          }
        >
          <input
            id={`${id}-price`}
            className="jb-assign"
            type="number"
            min="1"
            max="1000000"
            step="0.01"
            value={form.price}
            onChange={set("price")}
            aria-describedby={`${id}-price-hint`}
            required
          />
        </AppField>
        <AppField id={`${id}-place`} label="Position" hint="1 is shown first. Blank adds it last.">
          <input
            id={`${id}-place`}
            className="jb-assign"
            type="number"
            min="0"
            max="10000"
            step="1"
            value={form.sort_order}
            onChange={set("sort_order")}
            aria-describedby={`${id}-place-hint`}
          />
        </AppField>
      </div>

      <AppField id={`${id}-desc`} label="Details (optional)" wide>
        <TextArea
          id={`${id}-desc`}
          className="jb-assign"
          maxLength={300}
          rows={2}
          placeholder="e.g. Come fasting for 8 hours"
          value={form.description}
          onChange={set("description")}
        />
      </AppField>

      <div className="app-dialog__switch">
        <div className="info-tip-row">
          <strong>Allow app offers</strong>
          <InfoTip label="app offers on this package">
            On: the discounts under Booking offers also come off this package&apos;s price. Off: the
            patient pays the package price, and offers only count on other tests they add.
          </InfoTip>
        </div>
        <ToggleSwitch
          checked={form.allow_offers}
          label={form.allow_offers ? "On" : "Off"}
          hint="Allow app offers"
          onChange={turn("allow_offers")}
        />
      </div>
      <div className="app-dialog__switch">
        <div className="info-tip-row">
          <strong>Show in the app</strong>
          <InfoTip label="showing the package in the app">
            Patients see it at the top when they book a lab test.
          </InfoTip>
        </div>
        <ToggleSwitch
          checked={form.is_active}
          label={form.is_active ? "On" : "Off"}
          hint="Show in the app"
          onChange={turn("is_active")}
        />
      </div>
    </AppDialog>
  );
}
