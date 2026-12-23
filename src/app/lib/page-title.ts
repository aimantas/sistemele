import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Children, Fragment, isValidElement, useEffect, type ReactNode } from "react";
import type { BusinessProfile } from "@/shared/business";
import { api } from "./api";
import { useBrandInfo } from "./brand";

/** What is on screen now. A route's fixed title wins over the page header; the screen's name fills in until there is a header. */
const parts: { route?: string; header?: string; screen?: string; business?: string } = {};

function showTitle() {
  const title = [parts.route || parts.header || parts.screen, parts.business].filter(Boolean).join(" · ");
  // Nothing is known yet: the title in index.html stays.
  if (title) document.title = title;
}

/** Sets one part of the browser tab's title, "Invoices · Acme", for as long as the component is on screen. */
export function useTabTitle(part: keyof typeof parts, text: string | undefined) {
  useEffect(() => {
    parts[part] = text;
    showTitle();
    return () => {
      parts[part] = undefined;
      showTitle();
    };
  }, [part, text]);
}

/** The words of a page title. A component beside them, such as a status badge, is not part of the name. */
export function titleText(title: ReactNode): string {
  return Children.toArray(title)
    .map((node) => {
      if (!isValidElement<{ children?: ReactNode }>(node)) return String(node);
      return typeof node.type === "string" || node.type === Fragment ? titleText(node.props.children) : " ";
    })
    .join("")
    .replace(/\s+/gu, " ")
    .trim();
}

/** The business name. After it is changed in Settings → Company, brand info is fetched again, so the tab and the sidebar follow. */
export function useBusinessName(): string | undefined {
  const queryClient = useQueryClient();
  const name = useBrandInfo()?.name;
  // Only watched: the pages that need these settings load them.
  const saved = useQuery({ queryKey: ["settings", "business"], queryFn: () => api.get<{ business: BusinessProfile }>("/api/settings/business"), enabled: false }).data?.business.name;
  useEffect(() => {
    if (name && saved && saved !== name) void queryClient.invalidateQueries({ queryKey: ["brand-info"] });
  }, [name, saved, queryClient]);
  return name;
}
