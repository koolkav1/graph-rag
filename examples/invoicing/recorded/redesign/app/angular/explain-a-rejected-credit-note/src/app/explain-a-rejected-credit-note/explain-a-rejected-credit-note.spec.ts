import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  createMockApi,
  EXPLAIN_A_REJECTED_CREDIT_NOTE_API,
} from '../api';
import { ExplainARejectedCreditNote } from './explain-a-rejected-credit-note';

const settle = () => new Promise((resolve) => setTimeout(resolve));

async function render(issueCreditNote: () => Promise<void>) {
  const api = createMockApi({ issueCreditNote: vi.fn(issueCreditNote) });
  TestBed.configureTestingModule({
    providers: [{ provide: EXPLAIN_A_REJECTED_CREDIT_NOTE_API, useValue: api }],
  });
  const fixture = TestBed.createComponent(ExplainARejectedCreditNote);
  await fixture.whenStable();
  const page = fixture.nativeElement as HTMLElement;
  const issue = async (id: string, amount: string) => {
    (page.querySelector('input[type="text"]') as HTMLInputElement).value = id;
    (page.querySelector('input[type="number"]') as HTMLInputElement).value = amount;
    (page.querySelector('button') as HTMLButtonElement).click();
    await settle();
    await fixture.whenStable();
  };
  const text = (role: string) =>
    [...page.querySelectorAll(`[role="${role}"]`)].map((e) =>
      e.textContent?.replace(/\s+/g, ' ').trim(),
    );
  return { api, page, issue, text };
}

const failing = (status: number, title: string) => () =>
  Promise.reject(new ApiError(status, 'EP', 'x', { title }));

describe('ExplainARejectedCreditNote', () => {
  it('explains a refusal in plain words, in a named section', async () => {
    const { page, issue, text } = await render(
      failing(400, 'Credit note exceeds invoice total'),
    );
    expect(page.querySelector('h1')?.textContent).toBe('Rejected credit notes');
    expect(page.querySelector('button')?.textContent?.trim()).toBe('Issue credit note');
    await issue('ex-1', '75');
    const section = page.querySelector('section') as HTMLElement;
    const heading = section.querySelector('h2') as HTMLElement;
    expect(heading.textContent?.trim()).toBe('Why the credit note was refused');
    expect(section.getAttribute('aria-labelledby')).toBe(heading.id);
    const lines = [...section.querySelectorAll('p')].map((p) => p.textContent);
    expect(lines).toEqual([
      'Invoice ex-1, credit note of 75.00',
      'The credit note is larger than the invoice total. Ask for at most the total.',
      'The backend said: Credit note exceeds invoice total',
    ]);
    expect(text('status')).toEqual([]);
    expect(text('alert')).toEqual([]);
  });

  it('says the credit note was issued', async () => {
    const { api, page, issue, text } = await render(() => Promise.resolve());
    await issue('ex-2', '20');
    expect(api.issueCreditNote).toHaveBeenCalledWith({
      id: 'ex-2',
      body: { amount: 20 },
    });
    expect(text('status')).toEqual(['Credit note of 20.00 issued against invoice ex-2']);
    expect(page.querySelector('section')).toBeNull();
  });

  it('says a failure that is not a refusal in an alert, with no section', async () => {
    const { page, issue, text } = await render(failing(503, 'Unavailable'));
    await issue('ex-4', '20');
    expect(text('alert')).toEqual([
      'The credit note could not be issued: Unavailable',
    ]);
    expect(text('status')).toEqual([]);
    expect(page.querySelector('section')).toBeNull();
  });

  it('does nothing without an id or a positive amount', async () => {
    const { api, issue } = await render(() => Promise.resolve());
    await issue('', '20');
    await issue('ex-3', '');
    await issue('ex-3', '0');
    expect(api.issueCreditNote).not.toHaveBeenCalled();
  });
});
