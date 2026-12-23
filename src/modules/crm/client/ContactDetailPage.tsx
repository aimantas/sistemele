import { ArrowLeft, Archive, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useFormat } from "@/app/lib/format";
import { Badge, Button, Card, CardHeader, ConfirmDialog, DetailList, ErrorState, PageHeader, Spinner } from "@/app/ui";
import { useArchiveContact, useContact } from "./api";
import { ContactFormDialog } from "./ContactForm";
import { NewDealDialog } from "./DealForm";
import { LeadStatusBadge, stageTone, Timeline } from "./parts";

export default function ContactDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const format = useFormat();
  const detail = useContact(id);
  const archive = useArchiveContact();
  const [editing, setEditing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [addingDeal, setAddingDeal] = useState(false);

  if (detail.isLoading) return <Spinner />;
  if (detail.error || !detail.data) return <ErrorState error={detail.error} retry={() => detail.refetch()} />;
  const { contact, deals, activities, leads } = detail.data;

  return (
    <div>
      <PageHeader
        back={
          <Link to="/app/crm/contacts" className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-4" /> Contacts
          </Link>
        }
        title={contact.name}
        description={[contact.kind === "company" ? "Company" : contact.companyName ? `Person at ${contact.companyName}` : "Person", contact.source === "website" ? "from the website" : null].filter(Boolean).join(" · ")}
        actions={
          <>
            <Button variant="outline" icon={<Pencil />} onClick={() => setEditing(true)}>
              Edit
            </Button>
            <Button variant="ghost" icon={<Archive />} onClick={() => setArchiving(true)}>
              Archive
            </Button>
          </>
        }
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="grid content-start gap-6">
          <Card>
            <CardHeader title="Details" />
            <div className="p-5">
              <DetailList
                items={[
                  { label: "Email", value: contact.email ? <a className="text-primary hover:underline" href={`mailto:${contact.email}`}>{contact.email}</a> : "" },
                  { label: "Phone", value: contact.phone ? <a className="text-primary hover:underline" href={`tel:${contact.phone.replace(/\s/gu, "")}`}>{contact.phone}</a> : "" },
                  { label: "Company code", value: contact.companyCode },
                  { label: "VAT code", value: contact.vatCode },
                  { label: "Address", value: [contact.address, [contact.postalCode, contact.city].filter(Boolean).join(" "), contact.country].filter(Boolean).join(", ") },
                  { label: "Website", value: contact.website },
                  { label: "Tags", value: contact.tags.length ? <span className="flex flex-wrap gap-1">{contact.tags.map((tag) => <Badge key={tag}>{tag}</Badge>)}</span> : "" },
                  { label: "Created", value: format.date(contact.createdAt) },
                ]}
              />
              {contact.notes ? <p className="mt-4 border-t border-border pt-4 whitespace-pre-line text-foreground/80">{contact.notes}</p> : null}
            </div>
          </Card>
          <Timeline target={{ contactId: contact.id }} activities={activities} emptyText="Nothing here yet. Notes, tasks, quotes and invoices appear on this timeline." />
        </div>
        <div className="grid content-start gap-6">
          <Card>
            <CardHeader
              title="Deals"
              actions={
                <Button variant="outline" size="sm" icon={<Plus />} onClick={() => setAddingDeal(true)}>
                  Deal
                </Button>
              }
            />
            <ul className="divide-y divide-border">
              {deals.map((deal) => (
                <li key={deal.id} className="flex items-start justify-between gap-3 px-5 py-3">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{deal.title}</p>
                    <p className="tabular text-sm text-muted-foreground">{format.money(deal.valueCents)}</p>
                  </div>
                  <Badge tone={stageTone(deal.stageKind)}>{deal.stageLabel}</Badge>
                </li>
              ))}
              {deals.length === 0 ? <li className="px-5 py-4 text-sm text-muted-foreground">No deals yet.</li> : null}
            </ul>
          </Card>
          {leads.length ? (
            <Card>
              <CardHeader title="Leads" />
              <ul className="divide-y divide-border">
                {leads.map((lead) => (
                  <li key={lead.id} className="flex items-start justify-between gap-3 px-5 py-3">
                    <Link to={`/app/crm/leads/${lead.id}`} className="min-w-0 truncate font-medium hover:text-primary hover:underline">
                      {lead.name}
                    </Link>
                    <LeadStatusBadge status={lead.status} />
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
      </div>
      <ContactFormDialog key={contact.updatedAt} open={editing} onClose={() => setEditing(false)} contact={contact} />
      {addingDeal ? <NewDealDialog contactId={contact.id} onClose={() => setAddingDeal(false)} /> : null}
      <ConfirmDialog
        open={archiving}
        title={`Archive ${contact.name}?`}
        message="The contact disappears from lists and search. Its deals, quotes and invoices stay."
        confirmLabel="Archive contact"
        loading={archive.isPending}
        onConfirm={() => archive.mutate(contact.id, { onSuccess: () => navigate("/app/crm/contacts") })}
        onClose={() => setArchiving(false)}
      />
    </div>
  );
}
