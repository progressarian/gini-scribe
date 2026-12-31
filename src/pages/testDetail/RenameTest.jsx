import { useState } from "react";
import { Pencil } from "lucide-react";
import ConfirmModal from "../../components/ui/ConfirmModal";
import FormField from "../../components/ui/FormField";
import { requestErrorOf } from "../../components/billing/format";
import { useRenameTest } from "../../queries/hooks/useLabCatalog";
import { toast } from "../../stores/uiStore";

const MAX_LENGTH = 120;

export default function RenameTest({ test }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(test.name);
  const rename = useRenameTest();
  const next = name.replace(/\s+/g, " ").trim();
  const tooShort = next.length < 2;
  const error = rename.isError
    ? requestErrorOf(rename.error, "Could not rename the test")
    : tooShort
      ? "Enter a name of at least 2 characters."
      : null;

  const start = () => {
    rename.reset();
    setName(test.name);
    setOpen(true);
  };
  const change = (e) => {
    if (rename.isError) rename.reset();
    setName(e.target.value);
  };
  const save = () =>
    rename.mutate(
      { catalogId: test.id, name: next, expectedUpdatedAt: test.updatedAt },
      {
        onSuccess: () => {
          setOpen(false);
          toast(`Test renamed to ${next}`, "success");
        },
      },
    );
  const blocked = tooShort || next === test.name;
  const submit = (e) => {
    e.preventDefault();
    if (!blocked && !rename.isPending) save();
  };

  return (
    <>
      <button type="button" className="flow-btn flow-btn-ghost flow-btn-mini" onClick={start}>
        <Pencil size={13} aria-hidden="true" /> Edit name
      </button>
      <ConfirmModal
        open={open}
        title="Edit test name"
        icon={Pencil}
        variant="brand"
        width={480}
        message={
          <form className="flow-root fset bill-ui bill-ui--brand tdet__rename" onSubmit={submit}>
            <FormField label="Test name" required error={error}>
              <input
                className="jb-assign"
                value={name}
                maxLength={MAX_LENGTH}
                autoFocus
                autoComplete="off"
                disabled={rename.isPending}
                onFocus={(e) => e.target.select()}
                onChange={change}
              />
            </FormField>
            <ul className="tdet__renamenotes">
              <li>New orders use the new name.</li>
              <li>Orders already placed keep “{test.name}” and open the same result fields.</li>
              <li>The billing item and result report keep their own names.</li>
            </ul>
          </form>
        }
        confirmLabel={rename.isPending ? "Saving…" : "Save name"}
        confirmDisabled={blocked}
        busy={rename.isPending}
        onConfirm={save}
        onCancel={() => setOpen(false)}
      />
    </>
  );
}
