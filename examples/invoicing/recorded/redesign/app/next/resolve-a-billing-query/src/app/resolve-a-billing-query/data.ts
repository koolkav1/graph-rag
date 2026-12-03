import { cacheLife, cacheTag } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import { ApiError, resolveABillingQueryApi } from '../api';
import type { Invoice } from '../api';

/** The invoice looked up, or the backend's answer when it would not give it. */
export type InvoiceLookup =
  | { found: true; invoice: Invoice }
  | { found: false; status: number; reason: string };

/** Why the backend refused a call: its title when it gives one, else the status. */
export function reasonOf(error: ApiError): string {
  const body = error.body;
  if (
    typeof body === 'object' &&
    body !== null &&
    'title' in body &&
    typeof body.title === 'string'
  )
    return body.title;
  return `Error ${error.status}`;
}

/**
 * The invoice with the id given, cached. A refusal is an answer and is
 * returned; a backend that cannot be reached throws, so it is never cached.
 */
export async function loadInvoice(id: string): Promise<InvoiceLookup> {
  'use cache';
  cacheTag(`invoice-${id}`);
  try {
    const invoice = await resolveABillingQueryApi.getInvoice({ id });
    cacheLife('minutes');
    return { found: true, invoice };
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    // A 4xx stands until the invoice changes; a 5xx may pass, so keep it briefly.
    if (error.status < 500) cacheLife('minutes');
    else cacheLife('seconds');
    return { found: false, status: error.status, reason: reasonOf(error) };
  }
}

/** What the screen says when a look-up is refused. */
export function lookupError({
  status,
  reason,
}: {
  status: number;
  reason: string;
}): string {
  return status === 404
    ? 'No invoice with that id'
    : `The invoice could not be looked up: ${reason}`;
}

/**
 * The invoice with the id given, or why not, the backend that cannot be
 * reached included (status 0), so the screen shows it as its own alert with
 * the look-up form still there, and the next look-up reads again.
 */
export async function lookUpInvoice(id: string): Promise<InvoiceLookup> {
  try {
    return await loadInvoice(id);
  } catch (error) {
    unstable_rethrow(error);
    return {
      found: false,
      status: 0,
      reason: 'the backend could not be reached',
    };
  }
}
