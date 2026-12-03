import { useMutation } from "@tanstack/react-query";
import { ApiError, closeTheMonthApi } from "../api";

/** Why the backend refused a call: its title when it gives one, else the status. */
export function reasonOf(error: unknown): string {
  if (!(error instanceof ApiError)) return "the backend could not be reached";
  const body = error.body;
  if (
    typeof body === "object" &&
    body !== null &&
    "title" in body &&
    typeof body.title === "string"
  )
    return body.title;
  return `Error ${error.status}`;
}

/** Locks one invoice by its id. */
export function useCloseTheMonth() {
  return useMutation({
    mutationFn: (id: string) => closeTheMonthApi.lockInvoice({ id }),
  });
}
