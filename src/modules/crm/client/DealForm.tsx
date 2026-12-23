import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { fieldError } from "@/app/lib/api";
import { changedFields } from "@/app/lib/changed-fields";
import { useUser } from "@/app/lib/session";
import { Button, Dialog, Field, FormError, Input, MoneyInput, Select, Textarea, useToast } from "@/app/ui";
import type { Deal } from "../shared/schema";
import { useCreateDeal, useStages, useUpdateDeal } from "./api";
import { ContactPicker } from "./ContactPicker";
import { OwnerSelect } from "./parts";

interface DealForm {
  title: string;
  /** Null while the text in the field is not an amount. */
  valueCents: number | null;
  expectedCloseDate: string;
  /** Empty means the first open stage, as on the server. */
  stage: string;
  ownerId: string | null;
  lostReason: string;
}
/** A form that can be saved. */
type ReadyDealForm = DealForm & { valueCents: number };

/** Starts a deal. `contactId` fills in the contact, who can still be changed. */
export function NewDealDialog({ contactId, onClose }: { contactId?: string; onClose: () => void }) {
  const user = useUser();
  const toast = useToast();
  const create = useCreateDeal();
  const [contact, setContact] = useState(contactId ?? null);
  return (
    <DealFormDialog
      title="New deal"
      submitLabel="Create deal"
      initial={{ title: "", valueCents: 0, expectedCloseDate: "", stage: "", ownerId: user.id, lostReason: "" }}
      saving={create.isPending}
      error={create.error}
      onClose={onClose}
      onSubmit={(form) =>
        create.mutate({ ...form, stage: form.stage || undefined, contactId: contact ?? "" }, { onSuccess: (deal) => (onClose(), toast(`${deal.title} added to ${deal.stageLabel}`)) })
      }
      contactField={
        <Field label="Contact" className="sm:col-span-2" error={fieldError(create.error, "contactId")}>
          {(props) => <ContactPicker id={props.id} invalid={props["aria-invalid"]} value={contact} onChange={(picked) => setContact(picked?.id ?? null)} />}
        </Field>
      }
    />
  );
}

/** Edits a deal. When the person picked another stage, `onMoved` gets the deal as it was and as it is now. */
export function DealDialog({ deal, onClose, onMoved }: { deal: Deal; onClose: () => void; onMoved: (before: Deal, after: Deal) => void }) {
  const update = useUpdateDeal(deal.id);
  // `deal` follows the server while the dialog is open, so what it opened with is kept apart.
  const [opened] = useState<ReadyDealForm>({ title: deal.title, valueCents: deal.valueCents, expectedCloseDate: deal.expectedCloseDate ?? "", stage: deal.stage, ownerId: deal.ownerId, lostReason: deal.lostReason });

  const save = (form: ReadyDealForm) => {
    const changes = changedFields(opened, form);
    if (Object.keys(changes).length === 0) return onClose();
    update.mutate(changes, {
      onSuccess: (saved) => {
        onClose();
        if (changes.stage) onMoved(deal, saved);
      },
    });
  };

  return (
    <DealFormDialog title="Deal" submitLabel="Save deal" initial={opened} saving={update.isPending} error={update.error} onClose={onClose} onSubmit={save}>
      <p className="text-sm sm:col-span-2">
        <Link className="text-primary hover:underline" to={`/app/crm/contacts/${deal.contactId}`}>
          Open {deal.contactName}
        </Link>
      </p>
    </DealFormDialog>
  );
}

interface DealFormDialogProps {
  title: string;
  submitLabel: string;
  initial: ReadyDealForm;
  saving: boolean;
  error: unknown;
  onClose: () => void;
  onSubmit: (form: ReadyDealForm) => void;
  /** Under the title, for a new deal. */
  contactField?: ReactNode;
  /** Under the fields. */
  children?: ReactNode;
}

/** The fields of a deal, the same for a new one and an existing one. */
function DealFormDialog({ title, submitLabel, initial, saving, error, onClose, onSubmit, contactField, children }: DealFormDialogProps) {
  const stages = useStages().data ?? [];
  const [form, setForm] = useState<DealForm>(initial);
  const [blocked, setBlocked] = useState(false);
  const set = <K extends keyof DealForm>(key: K, value: DealForm[K]) => setForm((current) => ({ ...current, [key]: value }));
  const lost = stages.find((stage) => stage.id === form.stage)?.kind === "lost";

  const submit = () => {
    const { valueCents } = form;
    if (valueCents === null) return setBlocked(true);
    onSubmit({ ...form, valueCents });
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="default" loading={saving} onClick={submit}>
            {submitLabel}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Title" className="sm:col-span-2" error={fieldError(error, "title")}>
          {(props) => <Input {...props} value={form.title} onChange={(event) => set("title", event.target.value)} placeholder="40 m² steel mesh" />}
        </Field>
        {contactField}
        <Field label="Value (net)" error={blocked && form.valueCents === null ? "Enter an amount like 1,500.40." : fieldError(error, "valueCents")}>
          {(props) => <MoneyInput {...props} value={form.valueCents || null} emptyValue={0} onValueChange={(cents) => set("valueCents", cents)} />}
        </Field>
        <Field label="Expected close" error={fieldError(error, "expectedCloseDate")}>
          {(props) => <Input {...props} type="date" value={form.expectedCloseDate} onChange={(event) => set("expectedCloseDate", event.target.value)} />}
        </Field>
        <Field label="Stage" error={fieldError(error, "stage")}>
          {(props) => (
            <Select {...props} value={form.stage || stages.find((stage) => stage.kind === "open")?.id} onChange={(event) => set("stage", event.target.value)}>
              {stages.map((stage) => (
                <option key={stage.id} value={stage.id}>
                  {stage.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <OwnerSelect value={form.ownerId} onChange={(ownerId) => set("ownerId", ownerId)} error={fieldError(error, "ownerId")} />
        {lost ? (
          <Field label="Why it was lost" className="sm:col-span-2" error={fieldError(error, "lostReason")}>
            {(props) => <Textarea {...props} rows={2} value={form.lostReason} onChange={(event) => set("lostReason", event.target.value)} />}
          </Field>
        ) : null}
        {children}
        <div className="empty:hidden sm:col-span-2">
          <FormError error={error} />
        </div>
      </div>
    </Dialog>
  );
}
