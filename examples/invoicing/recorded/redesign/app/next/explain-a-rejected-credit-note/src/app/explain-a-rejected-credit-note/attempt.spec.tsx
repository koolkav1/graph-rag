import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, explainARejectedCreditNoteApi } from '../api';
import { Attempt, creditNoteFrom, inPlainWords } from './attempt';

vi.mock('next/cache');

function issue(id: string, amount: string) {
  render(<Attempt />);
  fireEvent.change(screen.getByRole('textbox', { name: 'Invoice id' }), {
    target: { value: id },
  });
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Amount' }), {
    target: { value: amount },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Issue credit note' }));
}

describe('Attempt', () => {
  afterEach(() => vi.restoreAllMocks());

  it('issues the credit note and says so', async () => {
    const send = vi
      .spyOn(explainARejectedCreditNoteApi, 'issueCreditNote')
      .mockResolvedValue(undefined);
    issue('A-0002', '10');
    expect((await screen.findByRole('status')).textContent).toBe(
      'Credit note of 10.00 issued against invoice A-0002',
    );
    expect(send).toHaveBeenCalledWith({ id: 'A-0002', body: { amount: 10 } });
    expect(screen.queryByRole('region')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('explains a refusal in plain words, with what was asked for', async () => {
    vi.spyOn(
      explainARejectedCreditNoteApi,
      'issueCreditNote',
    ).mockRejectedValue(
      new ApiError(400, 'EP-0002', 'x', {
        title: 'Only paid invoices can be credited',
      }),
    );
    issue('A-0001', '50');
    const why = await screen.findByRole('region', {
      name: 'Why the credit note was refused',
    });
    expect(why.textContent).toContain('Invoice A-0001, credit note of 50.00');
    expect(why.textContent).toContain('The invoice has not been paid yet.');
    expect(why.textContent).toContain(
      'The backend said: Only paid invoices can be credited',
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows any other failure as an alert, with no explanation', async () => {
    vi.spyOn(
      explainARejectedCreditNoteApi,
      'issueCreditNote',
    ).mockRejectedValue(new ApiError(503, 'EP-0002', 'x'));
    issue('A-0003', '10');
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The credit note could not be issued: Error 503',
    );
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('does nothing without an id and a positive amount', async () => {
    const send = vi.spyOn(explainARejectedCreditNoteApi, 'issueCreditNote');
    issue('A-0004', '0');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(send).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('inPlainWords', () => {
  it('says the reasons it knows plainly', () => {
    expect(inPlainWords('Only paid invoices can be credited')).toBe(
      'The invoice has not been paid yet. Only a paid invoice can be credited.',
    );
    expect(inPlainWords('Credit note exceeds invoice total')).toBe(
      'The credit note is larger than the invoice total. Ask for at most the total.',
    );
    expect(inPlainWords('Error 503')).toBe(
      'The backend gave a reason this screen does not know.',
    );
  });
});

describe('creditNoteFrom', () => {
  it('needs an id and a positive amount', () => {
    const form = document.createElement('form');
    const id = document.createElement('input');
    id.name = 'id';
    const amount = document.createElement('input');
    amount.name = 'amount';
    form.append(id, amount);
    id.value = ' inv-1 ';
    amount.value = '5';
    expect(creditNoteFrom(form)).toEqual({ id: 'inv-1', amount: 5 });
    amount.value = '0';
    expect(creditNoteFrom(form)).toBeNull();
    id.value = '';
    amount.value = '5';
    expect(creditNoteFrom(form)).toBeNull();
  });
});
