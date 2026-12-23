/**
 * The fields of a form that differ from what it opened with. Save only these:
 * the rest may have been changed since by a colleague or an agent. Compares
 * text, numbers and null, not lists.
 */
export function changedFields<T extends object>(opened: T, form: T): Partial<T> {
  return Object.fromEntries(Object.entries(form).filter(([field, value]) => value !== opened[field as keyof T])) as Partial<T>;
}
