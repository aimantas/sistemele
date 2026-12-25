import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Page } from "@/shared/api";
import type { BusinessProfile } from "@/shared/business";
import { api, ApiError, queryString } from "@/app/lib/api";
import type { Invoice, InvoiceActionResult, InvoiceDetail, InvoiceFilter, InvoiceInput, InvoicePatch, IssueInput, PaymentInput } from "../shared/schema";

/** Invoice data hooks. Query keys start with "invoices" so one invalidate refreshes the module. */
export const invoiceKeys = {
  all: ["invoices"] as const,
  list: (params: object) => ["invoices", "list", params] as const,
  detail: (id: string) => ["invoices", "detail", id] as const,
};

export interface InvoiceListParams {
  status?: InvoiceFilter;
  contactId?: string;
  q?: string;
  limit?: number;
  offset?: number;
}

export function useInvoices(params: InvoiceListParams) {
  return useQuery({ queryKey: invoiceKeys.list(params), queryFn: () => api.get<Page<Invoice>>(`/api/invoices${queryString({ ...params })}`), placeholderData: (previous) => previous });
}

export function useInvoice(id: string) {
  return useQuery({ queryKey: invoiceKeys.detail(id), queryFn: () => api.get<InvoiceDetail>(`/api/invoices/${id}`), enabled: Boolean(id) });
}

/** Seller defaults (VAT rate, payment terms). Same key as Settings → Company. */
export function useBusiness() {
  return useQuery({ queryKey: ["settings", "business"], queryFn: () => api.get<{ business: BusinessProfile }>("/api/settings/business"), staleTime: 60_000 });
}

/**
 * Refresh lists, numbers and the CRM timeline (issue and payment events write to it).
 * Mutations do not wait for this: the page would show the new invoice first, and a
 * dialog or form that it replaces never gets to run its own onSuccess.
 */
function useRefresh() {
  const queryClient = useQueryClient();
  return (invoice: InvoiceDetail) => {
    queryClient.setQueryData(invoiceKeys.detail(invoice.id), invoice);
    for (const queryKey of [invoiceKeys.all, ["metrics"], ["crm"]]) void queryClient.invalidateQueries({ queryKey });
  };
}

/** The invoice changed since this page read it: show the current version behind the error. */
function useShowNewerInvoice(id: string) {
  const queryClient = useQueryClient();
  return (error: unknown) => {
    if (error instanceof ApiError && error.status === 409) void queryClient.invalidateQueries({ queryKey: invoiceKeys.detail(id) });
  };
}

export function useSaveInvoice(id?: string) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (input: InvoiceInput | InvoicePatch) => (id ? api.patch<InvoiceDetail>(`/api/invoices/${id}`, input) : api.post<InvoiceDetail>("/api/invoices", input)),
    onSuccess: (invoice) => refresh(invoice),
  });
}

export function useDeleteInvoice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/invoices/${id}`),
    onSuccess: (_data, id) => {
      queryClient.removeQueries({ queryKey: invoiceKeys.detail(id) });
      return Promise.all([queryClient.invalidateQueries({ queryKey: invoiceKeys.all }), queryClient.invalidateQueries({ queryKey: ["metrics"] })]);
    },
  });
}

export function useIssueInvoice(id: string) {
  const refresh = useRefresh();
  return useMutation({ mutationFn: (input: IssueInput) => api.post<InvoiceActionResult>(`/api/invoices/${id}/issue`, input), onSuccess: (result) => refresh(result.invoice), onError: useShowNewerInvoice(id) });
}

export function useSendInvoice(id: string) {
  const refresh = useRefresh();
  return useMutation({ mutationFn: () => api.post<InvoiceActionResult>(`/api/invoices/${id}/send`), onSuccess: (result) => refresh(result.invoice) });
}

export function useRecordPayment(id: string) {
  const queryClient = useQueryClient();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (input: PaymentInput) =>
      api.post<InvoiceDetail>(`/api/invoices/${id}/payments`, input).catch((error: unknown) => {
        if (error instanceof ApiError) throw error;
        // The API cannot recognise a retry, so "try again" could book it twice.
        throw new Error("No answer from the server, so the payment may already be saved. Check the payments on this invoice before you record it again.", { cause: error });
      }),
    // Offline, fail now. The default is to wait and send the payment once the connection is back.
    networkMode: "always",
    onSuccess: (invoice) => refresh(invoice),
    // Shows the payment if it was saved after all, or the one that came in between.
    onError: () => void queryClient.invalidateQueries({ queryKey: invoiceKeys.all }),
  });
}

export function useDeletePayment(id: string) {
  const refresh = useRefresh();
  return useMutation({ mutationFn: (paymentId: string) => api.delete<InvoiceDetail>(`/api/invoices/${id}/payments/${paymentId}`), onSuccess: (invoice) => refresh(invoice) });
}

export function useVoidInvoice(id: string) {
  const refresh = useRefresh();
  return useMutation({ mutationFn: (reason: string) => api.post<InvoiceDetail>(`/api/invoices/${id}/void`, { reason }), onSuccess: (invoice) => refresh(invoice) });
}
