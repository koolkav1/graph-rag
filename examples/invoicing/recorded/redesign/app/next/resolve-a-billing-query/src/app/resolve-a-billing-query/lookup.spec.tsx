import { render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, resolveABillingQueryApi, createMockApi } from '../api';
import { idOf, InvoiceResult, Lookup } from './lookup';

vi.mock('next/cache');

describe('InvoiceResult', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows the invoice found, with its credit form', async () => {
    const invoice = await createMockApi().getInvoice({ id: 'inv-1' });
    vi.spyOn(resolveABillingQueryApi, 'getInvoice').mockResolvedValue({
      ...invoice,
      number: 'A-0001',
    });
    render(await InvoiceResult({ id: 'inv-1' }));
    expect(screen.getByRole('region', { name: 'Invoice A-0001' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Credit' })).toBeTruthy();
  });

  it('says when no invoice has that id', async () => {
    vi.spyOn(resolveABillingQueryApi, 'getInvoice').mockRejectedValue(
      new ApiError(404, 'EP-0001', 'x', { title: 'Not Found' }),
    );
    render(await InvoiceResult({ id: 'missing-1' }));
    expect(screen.getByRole('alert').textContent).toBe(
      'No invoice with that id',
    );
  });

  it("shows any other refusal with the backend's reason", async () => {
    vi.spyOn(resolveABillingQueryApi, 'getInvoice').mockRejectedValue(
      new ApiError(403, 'EP-0001', 'x', { title: 'Forbidden' }),
    );
    render(await InvoiceResult({ id: 'other-1' }));
    expect(screen.getByRole('alert').textContent).toBe(
      'The invoice could not be looked up: Forbidden',
    );
  });
});

describe('Lookup', () => {
  it('shows nothing until the address names an id', async () => {
    expect(await Lookup({ searchParams: Promise.resolve({}) })).toBeNull();
  });

  it('looks up the id the address names, with a loading state of its own', async () => {
    const shown = (await Lookup({
      searchParams: Promise.resolve({ id: ' inv-1 ' }),
    })) as ReactElement<{ fallback: ReactElement }>;
    expect(shown.key).toBe('inv-1');
    render(shown.props.fallback);
    expect(screen.getByRole('status').textContent).toBe(
      'Looking up the invoice',
    );
  });
});

describe('idOf', () => {
  it('reads the first id in the address, trimmed', () => {
    expect(idOf({ id: ' a-1 ' })).toBe('a-1');
    expect(idOf({ id: ['b-1', 'c-1'] })).toBe('b-1');
    expect(idOf({ id: [] })).toBe('');
    expect(idOf({})).toBe('');
  });
});
