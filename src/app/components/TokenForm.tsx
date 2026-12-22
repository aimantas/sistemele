import { useMutation, useQueryClient } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import { useState } from "react";
import { ROLES, roleAtLeast, type Role, type TokenAccess } from "@/shared/auth";
import { api, fieldError } from "../lib/api";
import { useAppInfo, useUser } from "../lib/session";
import { Button, CheckboxField, Field, FormError, Input, Select } from "../ui";

const EXPIRY: Array<[days: string, label: string]> = [
  ["7", "In 7 days"],
  ["30", "In 30 days"],
  ["90", "In 90 days"],
  ["365", "In a year"],
  ["", "Never"],
];

const blank = { name: "", role: "member" as Role, access: "write" as TokenAccess, expiry: "90", modules: null as string[] | null, canManage: false };

/** Creates an API token with its limits. `onCreated` gets the full token, which is shown only once. */
export function TokenForm({ onCreated }: { onCreated: (token: string) => void }) {
  const me = useUser();
  const modules = useAppInfo()?.modules ?? [];
  const queryClient = useQueryClient();
  const [form, setForm] = useState(blank);
  const set = (change: Partial<typeof blank>) => setForm({ ...form, ...change });
  // Only an owner may allow it, and it is of no use to a member or a read-only token.
  const mayManage = me.role === "owner" && form.role !== "member" && form.access === "write";
  // Quotes point to contacts: without CRM the token could not find out who a quote is for.
  const chosen = modules.filter(({ id }) => form.modules?.includes(id));
  const needed = modules.filter(({ id }) => !form.modules?.includes(id) && chosen.some(({ requires }) => requires.includes(id))).map(({ name }) => name);
  const create = useMutation({
    mutationFn: ({ expiry, ...token }: typeof blank) => api.post<{ token: string }>("/api/api-tokens", { ...token, expiresInDays: expiry ? Number(expiry) : null, canManage: token.canManage && mayManage }),
    onSuccess: ({ token }) => {
      onCreated(token);
      setForm(blank);
      void queryClient.invalidateQueries({ queryKey: ["api-tokens"] });
    },
  });

  return (
    <form
      className="mt-4 grid grid-cols-1 gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        create.mutate(form);
      }}
    >
      <Field label="Name" error={fieldError(create.error, "name")}>
        {(props) => <Input {...props} placeholder="Claude on my laptop" value={form.name} onChange={(event) => set({ name: event.target.value })} />}
      </Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label="Role">
          {(props) => (
            <Select {...props} value={form.role} onChange={(event) => set({ role: event.target.value as Role })}>
              {ROLES.filter((role) => roleAtLeast(me.role, role)).map((role) => (
                <option key={role} value={role}>
                  {role}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Access">
          {(props) => (
            <Select {...props} value={form.access} onChange={(event) => set({ access: event.target.value as TokenAccess })}>
              <option value="write">Read and write</option>
              <option value="read">Read only</option>
            </Select>
          )}
        </Field>
        <Field label="Expires" hint={form.expiry ? undefined : "Revoke it yourself when you stop using it."}>
          {(props) => (
            <Select {...props} value={form.expiry} onChange={(event) => set({ expiry: event.target.value })}>
              {EXPIRY.map(([days, label]) => (
                <option key={label} value={days}>
                  {label}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <Field label="Modules" error={fieldError(create.error, "modules")}>
        {(props) => (
          <Select {...props} value={form.modules ? "some" : "all"} onChange={(event) => set({ modules: event.target.value === "some" ? [] : null })}>
            <option value="all">Every module</option>
            <option value="some">Only the ones I choose</option>
          </Select>
        )}
      </Field>
      {form.modules ? (
        <fieldset className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <legend className="sr-only">Modules this token works in</legend>
          {modules.map(({ id, name }) => (
            <CheckboxField
              key={id}
              label={name}
              checked={form.modules?.includes(id) ?? false}
              onChange={(checked) => set({ modules: checked ? [...(form.modules ?? []), id] : (form.modules ?? []).filter((moduleId) => moduleId !== id) })}
            />
          ))}
          {needed.length ? (
            <p className="text-sm text-muted-foreground sm:col-span-2" role="status">
              What you chose works with records from another module. To look them up, the token also needs {needed.join(" and ")}.
            </p>
          ) : null}
        </fieldset>
      ) : null}
      {mayManage ? (
        <CheckboxField
          label="Can manage people and settings"
          hint="Add people, change roles, company and bank details, brand and tokens. Without it the token cannot take over your account."
          checked={form.canManage}
          onChange={(canManage) => set({ canManage })}
        />
      ) : null}
      <FormError error={create.error} />
      <Button type="submit" variant="default" className="justify-self-start" icon={<KeyRound />} loading={create.isPending}>
        Create token
      </Button>
    </form>
  );
}
