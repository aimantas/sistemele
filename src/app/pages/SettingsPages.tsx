import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, CircleCheck, KeyRound, Plus, RotateCw, X } from "lucide-react";
import { useState } from "react";
import { Outlet, useSearchParams } from "react-router";
import type { AuditActors, AuditItem, Channel } from "@/shared/audit";
import { ROLES, type Role } from "@/shared/auth";
import type { BusinessProfile } from "@/shared/business";
import { bpsToPercent, percentToBps } from "@/shared/money";
import { ScrollTabs } from "../components/ScrollTabs";
import { api, fieldError } from "../lib/api";
import { useFormat } from "../lib/format";
import { mcpSetup } from "../lib/mcp-setup";
import { useAppInfo, useCan, useUser } from "../lib/session";
import { Badge, Button, Card, CodeBlock, ConfirmDialog, CopyButton, Dialog, EmptyState, ErrorState, Field, FormError, Input, NumberInput, PageHeader, Select, Spinner, Table, Td, Textarea, Th, Tr, useToast } from "../ui";

const tabs = [
  { to: "/app/settings", label: "Company", end: true },
  { to: "/app/settings/brand", label: "Brand" },
  { to: "/app/settings/team", label: "Team", admin: true },
  { to: "/app/settings/api", label: "API & agents" },
  { to: "/app/settings/email", label: "Email", admin: true },
  { to: "/app/settings/events", label: "Events", admin: true },
  { to: "/app/settings/audit", label: "Audit log", admin: true },
  { to: "/app/settings/modules", label: "Modules" },
];

export function SettingsLayout() {
  const isAdmin = useCan("admin");
  return (
    <div>
      <PageHeader title="Settings" />
      <ScrollTabs label="Settings" tabs={tabs.filter((tab) => !tab.admin || isAdmin)} />
      <Outlet />
    </div>
  );
}

/** The VAT rate is null while its field is empty or cannot be read; the server then asks for one. */
type BusinessDraft = Omit<BusinessProfile, "defaultVatRateBps"> & { defaultVatRateBps: number | null };

export function BusinessSettingsPage() {
  const isAdmin = useCan("admin");
  const toast = useToast();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ["settings", "business"], queryFn: () => api.get<{ business: BusinessProfile }>("/api/settings/business") });
  const [form, setForm] = useState<BusinessDraft | null>(null);
  const save = useMutation({
    mutationFn: (business: BusinessDraft) => api.put<{ business: BusinessProfile }>("/api/settings/business", business),
    onSuccess: (data) => {
      queryClient.setQueryData(["settings", "business"], data);
      setForm(null);
      toast("Business details saved");
    },
  });
  if (query.isLoading) return <Spinner />;
  if (query.error || !query.data) return <ErrorState error={query.error} retry={() => query.refetch()} />;
  const value = form ?? query.data.business;
  const set = <K extends keyof BusinessDraft>(key: K, next: BusinessDraft[K]) => setForm({ ...value, [key]: next });
  const text = (key: keyof BusinessProfile, label: string, hint?: string) => (
    <Field label={label} hint={hint} error={fieldError(save.error, key)}>
      {(props) => <Input {...props} disabled={!isAdmin} value={String(value[key] ?? "")} onChange={(event) => set(key, event.target.value as never)} />}
    </Field>
  );

  return (
    <form
      className="grid max-w-3xl gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate(value);
      }}
    >
      <Card className="grid gap-4 p-5 sm:grid-cols-2">
        <h2 className="text-lg font-semibold sm:col-span-2">Company</h2>
        {text("name", "Display name")}
        {text("legalName", "Legal name", "Printed on invoices.")}
        {text("companyCode", "Company code")}
        {text("vatCode", "VAT code")}
        <div className="sm:col-span-2">{text("address", "Address")}</div>
        {text("email", "Email", "Receives website requests; customers reply here.")}
        {text("phone", "Phone")}
        {text("website", "Website")}
      </Card>
      <Card className="grid gap-4 p-5 sm:grid-cols-2">
        <h2 className="text-lg font-semibold sm:col-span-2">Payments and documents</h2>
        {text("bankName", "Bank")}
        {text("iban", "IBAN", "Shown on invoices for bank transfer.")}
        {text("invoicePrefix", "Invoice number prefix", "INV gives INV-2026-0001.")}
        {text("quotePrefix", "Quote number prefix")}
        <Field label="Default VAT rate (%)" error={fieldError(save.error, "defaultVatRateBps")}>
          {(props) => <NumberInput {...props} className="text-left" disabled={!isAdmin} min={0} max={100} value={bpsToPercent(value.defaultVatRateBps)} onValueChange={(percent) => set("defaultVatRateBps", percentToBps(percent))} />}
        </Field>
        <Field label="Payment terms (days)" error={fieldError(save.error, "paymentTermsDays")}>
          {(props) => <Input {...props} disabled={!isAdmin} inputMode="numeric" value={value.paymentTermsDays} onChange={(event) => set("paymentTermsDays", Number(event.target.value) || 0)} />}
        </Field>
        <Field label="Invoice footer" className="sm:col-span-2" error={fieldError(save.error, "invoiceFooter")}>
          {(props) => <Textarea {...props} disabled={!isAdmin} value={value.invoiceFooter} onChange={(event) => set("invoiceFooter", event.target.value)} />}
        </Field>
      </Card>
      <FormError error={save.error} />
      {isAdmin ? (
        <div className="flex gap-2">
          <Button type="submit" variant="default" loading={save.isPending} disabled={!form}>
            Save business details
          </Button>
          {form ? (
            <Button variant="ghost" onClick={() => setForm(null)}>
              Discard changes
            </Button>
          ) : null}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Only owners and admins can change business details.</p>
      )}
    </form>
  );
}

interface TeamUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  status: "active" | "disabled";
  lastLoginAt: string | null;
}

export function TeamSettingsPage() {
  const me = useUser();
  const format = useFormat();
  const toast = useToast();
  const queryClient = useQueryClient();
  const users = useQuery({ queryKey: ["users"], queryFn: () => api.get<{ items: TeamUser[] }>("/api/users") });
  const [inviting, setInviting] = useState(false);
  const [invite, setInvite] = useState({ email: "", name: "", role: "member" as Role });
  const create = useMutation({
    mutationFn: () => api.post("/api/users", invite),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["users"] });
      setInviting(false);
      setInvite({ email: "", name: "", role: "member" });
      toast("Invitation sent");
    },
  });
  const update = useMutation({
    mutationFn: ({ id, ...patch }: { id: string; role?: Role; status?: TeamUser["status"] }) => api.patch(`/api/users/${id}`, patch),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["users"] }),
    onError: (error) => toast(error.message, "danger"),
  });

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-foreground/80">Owners manage everything. Admins manage team and settings. Members work with records.</p>
        <Button variant="default" icon={<Plus />} onClick={() => setInviting(true)}>
          Invite person
        </Button>
      </div>
      {users.isLoading ? <Spinner /> : null}
      {users.error ? <ErrorState error={users.error} /> : null}
      {users.data ? (
        <Table>
          <thead>
            <tr>
              <Th>Person</Th>
              <Th className="hidden md:table-cell">Role</Th>
              <Th className="hidden md:table-cell">Last sign-in</Th>
              <Th align="right">Access</Th>
            </tr>
          </thead>
          <tbody>
            {users.data.items.map((user) => {
              const roleSelect = (
                <Select aria-label={`Role for ${user.email}`} className="w-32" value={user.role} disabled={user.id === me.id} onChange={(event) => update.mutate({ id: user.id, role: event.target.value as Role })}>
                  {ROLES.map((role) => (
                    <option key={role} value={role}>
                      {role}
                    </option>
                  ))}
                </Select>
              );
              return (
                <Tr key={user.id}>
                  <Td className="wrap-anywhere">
                    <p className="font-medium">{user.name || user.email}</p>
                    <p className="text-muted-foreground">{user.email}</p>
                    <div className="mt-1 grid gap-2 md:hidden">
                      <p className="text-xs text-muted-foreground">{user.lastLoginAt ? `Last sign-in ${format.relative(user.lastLoginAt)}` : "Has not signed in yet"}</p>
                      {roleSelect}
                    </div>
                  </Td>
                  <Td className="hidden md:table-cell">{roleSelect}</Td>
                  <Td className="hidden md:table-cell">{format.relative(user.lastLoginAt)}</Td>
                  <Td align="right">
                    {user.id === me.id ? (
                      <Badge tone="brand">You</Badge>
                    ) : (
                      <Button size="sm" variant={user.status === "active" ? "ghost" : "secondary"} onClick={() => update.mutate({ id: user.id, status: user.status === "active" ? "disabled" : "active" })}>
                        {user.status === "active" ? "Disable" : "Enable"}
                      </Button>
                    )}
                  </Td>
                </Tr>
              );
            })}
          </tbody>
        </Table>
      ) : null}
      <Dialog
        open={inviting}
        onClose={() => setInviting(false)}
        title="Invite a person"
        footer={
          <>
            <Button variant="ghost" onClick={() => setInviting(false)}>
              Cancel
            </Button>
            <Button variant="default" loading={create.isPending} onClick={() => create.mutate()}>
              Send invitation
            </Button>
          </>
        }
      >
        <div className="grid gap-4">
          <Field label="Email" error={fieldError(create.error, "email")}>
            {(props) => <Input {...props} type="email" value={invite.email} onChange={(event) => setInvite({ ...invite, email: event.target.value })} />}
          </Field>
          <Field label="Name">{(props) => <Input {...props} value={invite.name} onChange={(event) => setInvite({ ...invite, name: event.target.value })} />}</Field>
          <Field label="Role">
            {(props) => (
              <Select {...props} value={invite.role} onChange={(event) => setInvite({ ...invite, role: event.target.value as Role })}>
                {ROLES.filter((role) => role !== "owner" || me.role === "owner").map((role) => (
                  <option key={role} value={role}>
                    {role}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <FormError error={create.error && !fieldError(create.error, "email") ? create.error : null} />
        </div>
      </Dialog>
    </div>
  );
}

interface ApiToken {
  id: string;
  name: string;
  prefix: string;
  role: Role;
  createdAt: string;
  lastUsedAt: string | null;
}

export function ApiSettingsPage() {
  const me = useUser();
  const format = useFormat();
  const toast = useToast();
  const queryClient = useQueryClient();
  const tokens = useQuery({ queryKey: ["api-tokens"], queryFn: () => api.get<{ items: ApiToken[] }>("/api/api-tokens") });
  const [form, setForm] = useState({ name: "", role: "member" as Role });
  const [created, setCreated] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<ApiToken | null>(null);
  const create = useMutation({
    mutationFn: () => api.post<{ token: string }>("/api/api-tokens", form),
    onSuccess: (data) => {
      setCreated(data.token);
      setForm({ name: "", role: "member" });
      queryClient.invalidateQueries({ queryKey: ["api-tokens"] });
    },
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api.delete(`/api/api-tokens/${id}`),
    onSuccess: () => {
      setRevoking(null);
      queryClient.invalidateQueries({ queryKey: ["api-tokens"] });
      toast("Token revoked");
    },
  });
  const origin = window.location.origin;
  const setup = mcpSetup(origin, created);

  return (
    <div className="grid max-w-4xl grid-cols-1 gap-6">
      <Card className="p-5">
        <h2 className="text-lg font-semibold">Connect an AI agent</h2>
        <p className="mt-1 text-foreground/80">
          Agents use the same permissions as their token. Point any MCP client (Claude, Cursor, Codex) at <code className="rounded bg-muted px-1 font-mono text-sm">{origin}/mcp</code>.
        </p>
        <div className="mt-4 grid gap-3">
          <CodeBlock title="MCP config" code={setup.config} />
          <CodeBlock title="Claude Code command" code={setup.command} />
        </div>
      </Card>

      <Card className="p-5">
        <h2 className="text-lg font-semibold">Create a token</h2>
        <form
          className="mt-4 flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            create.mutate();
          }}
        >
          <Field label="Name" className="min-w-56 flex-1" error={fieldError(create.error, "name")}>
            {(props) => <Input {...props} placeholder="Claude on my laptop" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />}
          </Field>
          <Field label="Access">
            {(props) => (
              <Select {...props} value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value as Role })}>
                {ROLES.filter((role) => role === "member" || role === me.role || (me.role === "owner" && role === "admin")).map((role) => (
                  <option key={role} value={role}>
                    {role}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Button type="submit" variant="default" icon={<KeyRound />} loading={create.isPending}>
            Create token
          </Button>
        </form>
        {created ? (
          <div className="mt-4 rounded-md border border-warning/40 bg-warning/10 p-3">
            <p className="text-sm font-medium text-warning">Copy this token now. It will not be shown again. The config and the command above include it.</p>
            <div className="mt-2 flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded bg-card px-2 py-1 font-mono text-sm">{created}</code>
              <CopyButton text={created} label="Copy token" />
            </div>
          </div>
        ) : null}
      </Card>

      {tokens.data?.items.length ? (
        <Table>
          <thead>
            <tr>
              <Th>Token</Th>
              <Th>Access</Th>
              <Th>Last used</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {tokens.data.items.map((token) => (
              <Tr key={token.id}>
                <Td>
                  <p className="font-medium">{token.name}</p>
                  <p className="font-mono text-xs text-muted-foreground">{token.prefix}…</p>
                </Td>
                <Td>{token.role}</Td>
                <Td>{format.relative(token.lastUsedAt)}</Td>
                <Td align="right">
                  <Button size="sm" variant="ghost" onClick={() => setRevoking(token)}>
                    Revoke
                  </Button>
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      ) : tokens.isSuccess ? (
        <EmptyState title="No API tokens yet" description="Create one to connect an agent or a script." />
      ) : null}
      <ConfirmDialog
        open={Boolean(revoking)}
        title="Revoke token?"
        message={`Agents and scripts using "${revoking?.name}" stop working immediately.`}
        confirmLabel="Revoke token"
        loading={revoke.isPending}
        onConfirm={() => revoking && revoke.mutate(revoking.id)}
        onClose={() => setRevoking(null)}
      />
    </div>
  );
}

export function EmailSettingsPage() {
  const info = useAppInfo();
  const format = useFormat();
  const log = useQuery({ queryKey: ["email-log"], queryFn: () => api.get<{ items: Array<{ id: string; to: string; subject: string; template: string; status: string; error: string | null; createdAt: string }> }>("/api/email-log") });
  return (
    <div className="grid max-w-5xl gap-6">
      <Card className="p-5">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-semibold">Resend</h2>
          {info?.emailConfigured ? <Badge tone="success">Connected</Badge> : <Badge tone="warning">Not connected</Badge>}
        </div>
        {info?.emailConfigured ? (
          <p className="mt-1 text-foreground/80">Emails go out through Resend. Every attempt is listed below.</p>
        ) : (
          <div className="mt-2 grid gap-2 text-foreground/80">
            <p>Emails are printed to the Worker log instead of being sent. To send real email:</p>
            <ol className="list-decimal space-y-1 pl-5 text-sm">
              <li>Create an API key at resend.com and verify your sending domain.</li>
              <li>
                Run <code className="rounded bg-muted px-1 font-mono">npx wrangler secret put RESEND_API_KEY</code>.
              </li>
              <li>
                Set <code className="rounded bg-muted px-1 font-mono">EMAIL_FROM</code> in wrangler.jsonc to an address on that domain, then deploy.
              </li>
            </ol>
          </div>
        )}
      </Card>
      {log.data?.items.length ? (
        <Table>
          <thead>
            <tr>
              <Th className="hidden md:table-cell">Sent</Th>
              <Th className="hidden md:table-cell">To</Th>
              <Th>Subject</Th>
              <Th>Status</Th>
            </tr>
          </thead>
          <tbody>
            {log.data.items.map((item) => (
              <Tr key={item.id}>
                <Td className="hidden whitespace-nowrap md:table-cell">{format.dateTime(item.createdAt)}</Td>
                <Td className="hidden md:table-cell">{item.to}</Td>
                <Td className="max-md:wrap-anywhere">
                  <p>{item.subject}</p>
                  <p className="text-xs text-muted-foreground md:hidden">
                    {format.dateTime(item.createdAt)} · {item.to}
                  </p>
                  <p className="font-mono text-xs text-muted-foreground">{item.template}</p>
                  {item.error ? <p className="text-xs text-destructive">{item.error}</p> : null}
                </Td>
                <Td>
                  <Badge tone={item.status === "sent" ? "success" : item.status === "failed" ? "danger" : "neutral"}>{item.status}</Badge>
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      ) : log.isSuccess ? (
        <EmptyState title="No emails yet" />
      ) : null}
    </div>
  );
}

interface EventDelivery {
  id: string;
  event: string;
  moduleId: string;
  status: "pending" | "done" | "failed";
  attempts: number;
  lastError: string | null;
  nextAttemptAt: string;
  createdAt: string;
}

export function EventsSettingsPage() {
  const format = useFormat();
  const toast = useToast();
  const queryClient = useQueryClient();
  const deliveries = useQuery({ queryKey: ["events"], queryFn: () => api.get<{ items: EventDelivery[]; counts: { failed: number; retrying: number } }>("/api/events") });
  const retry = useMutation({
    mutationFn: (id: string) => api.post<{ delivery: EventDelivery }>(`/api/events/${id}/retry`),
    onSuccess: ({ delivery }) => {
      if (delivery.status === "done") toast("Delivered");
      else toast("Still failing. The error is in the list.", "danger");
      void queryClient.invalidateQueries({ queryKey: ["events"] });
      void queryClient.invalidateQueries({ queryKey: ["metrics"] });
    },
    onError: (error) => toast(error.message, "danger"),
  });
  if (deliveries.isLoading) return <Spinner />;
  if (deliveries.error) return <ErrorState error={deliveries.error} />;
  const items = deliveries.data?.items ?? [];
  if (!items.length) return <EmptyState icon={<CircleCheck />} title="Every event was delivered" />;
  return (
    <Table>
      <thead>
        <tr>
          <Th>Event</Th>
          <Th className="hidden sm:table-cell">Problem</Th>
          <Th />
        </tr>
      </thead>
      <tbody>
        {items.map((item) => {
          const attempts = `${item.attempts} attempt${item.attempts === 1 ? "" : "s"}${item.status === "pending" ? ` · next ${format.dateTime(item.nextAttemptAt)}` : ""}`;
          return (
            <Tr key={item.id}>
              <Td>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm">{item.event}</span>
                  <Badge tone={item.status === "failed" ? "danger" : "warning"}>{item.status === "failed" ? "Gave up" : "Retrying"}</Badge>
                </div>
                <p className="text-xs text-muted-foreground">
                  {item.moduleId} · {format.dateTime(item.createdAt)}
                </p>
                <div className="mt-1 sm:hidden">
                  <p className="text-sm text-destructive">{item.lastError}</p>
                  <p className="text-xs text-muted-foreground">{attempts}</p>
                </div>
              </Td>
              <Td className="hidden sm:table-cell">
                <p className="text-sm text-destructive">{item.lastError}</p>
                <p className="text-xs text-muted-foreground">{attempts}</p>
              </Td>
              <Td className="text-right">
                <Button size="sm" variant="outline" icon={<RotateCw />} loading={retry.isPending && retry.variables === item.id} onClick={() => retry.mutate(item.id)}>
                  Retry
                </Button>
              </Td>
            </Tr>
          );
        })}
      </tbody>
    </Table>
  );
}

const CHANNEL_NAMES: Record<Channel, string> = { dashboard: "Admin panel", api: "API", mcp: "MCP", public: "Website", system: "System" };

/** "system" has no entry here: nothing in the kit writes on its own yet. The API takes it. */
const AUDIT_FILTERS: Array<[by: AuditActors | "", label: string, empty: string]> = [
  ["", "Everyone", "Nothing has been changed yet"],
  ["people", "People", "Nothing recorded for people yet"],
  ["agents", "Agents and scripts", "Nothing recorded for agents and scripts yet"],
  ["visitors", "Website visitors", "Nothing recorded for website visitors yet"],
];

export function AuditSettingsPage() {
  const format = useFormat();
  const [params, setParams] = useSearchParams();
  const [by, , empty] = AUDIT_FILTERS.find(([value]) => value === params.get("by")) ?? AUDIT_FILTERS[0]!;
  const tokenId = params.get("token") ?? "";
  const log = useQuery({
    queryKey: ["audit", { by, tokenId }],
    queryFn: () => api.get<{ items: AuditItem[] }>(`/api/audit?${new URLSearchParams({ limit: "200", ...(tokenId ? { tokenId } : by ? { by } : {}) }).toString()}`),
  });
  const filter = (next: Record<string, string>) => setParams(next, { replace: true });
  const items = log.data?.items ?? [];
  /** Which token and which way in. A person in the admin panel needs no explanation. */
  const through = ({ token, channel, actorId }: AuditItem) =>
    token ? (
      <span className="flex min-w-0 items-center gap-1">
        <Bot className="size-3.5 shrink-0" aria-hidden />
        <button type="button" className="truncate font-medium text-primary underline-offset-4 hover:underline" title={`Show only what ${token.name} did`} onClick={() => filter({ token: token.id })}>
          {token.name}
        </button>
        {channel ? <span className="shrink-0">· {CHANNEL_NAMES[channel]}</span> : null}
      </span>
    ) : actorId && channel && channel !== "dashboard" ? (
      CHANNEL_NAMES[channel]
    ) : null;

  return (
    <div className="grid grid-cols-1 gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Select aria-label="Show changes by" className="w-56" value={tokenId ? "agents" : by} onChange={(event) => filter(event.target.value ? { by: event.target.value } : {})}>
          {AUDIT_FILTERS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
        {tokenId ? (
          <Button size="sm" variant="secondary" className="max-w-full" icon={<X />} onClick={() => filter({ by: "agents" })}>
            <span className="truncate">Only {items[0]?.token?.name ?? "one token"}</span>
          </Button>
        ) : null}
      </div>
      {log.isLoading ? <Spinner /> : null}
      {log.error ? <ErrorState error={log.error} retry={() => log.refetch()} /> : null}
      {items.length ? (
        <Table>
          <thead>
            <tr>
              <Th className="hidden md:table-cell">When</Th>
              <Th className="hidden md:table-cell">Who</Th>
              <Th>What</Th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <Tr key={item.id}>
                <Td className="hidden whitespace-nowrap md:table-cell">{format.dateTime(item.createdAt)}</Td>
                <Td className="hidden max-w-64 md:table-cell">
                  <p className="truncate">{item.actor}</p>
                  <div className="text-xs text-muted-foreground">{through(item)}</div>
                </Td>
                <Td className="max-md:w-full max-md:max-w-0 max-md:wrap-anywhere">
                  <p>{item.summary}</p>
                  <p className="text-xs text-muted-foreground md:hidden">
                    {format.dateTime(item.createdAt)} · {item.actor}
                  </p>
                  <div className="text-xs text-muted-foreground md:hidden">{through(item)}</div>
                  <p className="font-mono text-xs text-muted-foreground">{item.action}</p>
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      ) : log.isSuccess ? (
        <EmptyState title={tokenId ? "This token has not changed anything yet" : empty} description={by && !tokenId ? "Older entries do not say how a change was made. Find them under Everyone." : undefined} />
      ) : null}
    </div>
  );
}

export function ModulesSettingsPage() {
  const info = useAppInfo();
  return (
    <div className="grid max-w-3xl gap-4">
      <p className="text-foreground/80">
        Modules are switched on in <code className="rounded bg-muted px-1 font-mono text-sm">sistemele.config.ts</code>. Ask your coding agent: “enable the invoices module” or “create a module for bookings”.
      </p>
      <ul className="grid gap-2">
        {info?.modules.map((module) => (
          <li key={module.id}>
            <Card className="flex items-start justify-between gap-4 p-4">
              <div>
                <p className="font-medium">{module.name}</p>
                <p className="text-sm text-muted-foreground">{module.description}</p>
              </div>
              <Badge tone="success">On</Badge>
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
}
