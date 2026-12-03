import { useMutation } from "@tanstack/react-query";
import { ApiError, correctAClosedMonthApi } from "../api";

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

export interface CreditNote {
  id: string;
  amount: number;
}

/** Locks an invoice, or issues a credit note against it; one result shows at a time. */
export function useCorrectAClosedMonth() {
  const lock = useMutation({
    mutationFn: (id: string) => correctAClosedMonthApi.lockInvoice({ id }),
  });
  const credit = useMutation({
    mutationFn: ({ id, amount }: CreditNote) =>
      correctAClosedMonthApi.issueCreditNote({ id, body: { amount } }),
  });
  return {
    lock,
    credit,
    lockInvoice: (id: string) => {
      credit.reset();
      lock.mutate(id);
    },
    issueCreditNote: (note: CreditNote) => {
      lock.reset();
      credit.mutate(note);
    },
  };
}
