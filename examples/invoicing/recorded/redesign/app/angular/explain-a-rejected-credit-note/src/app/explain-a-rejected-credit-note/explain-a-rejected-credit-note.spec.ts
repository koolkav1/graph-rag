import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  createMockApi,
  EXPLAIN_A_REJECTED_CREDIT_NOTE_API,
} from '../api';
import { ExplainARejectedCreditNote } from './explain-a-rejected-credit-note';

async function render(issueCreditNote: () => Promise<void>) {
  const api = createMockApi({ issueCreditNote: vi.fn(issueCreditNote) });
  TestBed.configureTestingModule({
    providers: [{ provide: EXPLAIN_A_REJECTED_CREDIT_NOTE_API, useValue: api }],
  });
  const fixture = TestBed.createComponent(ExplainARejectedCreditNote);
  await fixture.whenStable();
  const page = fixture.nativeElement as HTMLElement;
  const tryNote = async (id: string, amount: string) => {
    (page.querySelector('input[type="text"]') as HTMLInputElement).value = id;
    (page.querySelector('input[type="number"]') as HTMLInputElement).value = amount;
    (page.querySelector('button') as HTMLButtonElement).click();
    await fixture.whenStable();
  };
  return { api, page, tryNote };
}

const refused = (title: string) => () =>
  Promise.reject(new ApiError(400, 'EP', 'x', { title }));

describe('ExplainARejectedCreditNote', () => {
  it('explains a refusal in plain words, in a named section', async () => {
    const { page, tryNote } = await render(
      refused('Credit note exceeds invoice total'),
    );
    expect(page.querySelector('h1')?.textContent).toBe('Rejected credit notes');
    await tryNote('ex-1', '75');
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
    expect(page.querySelector('[role="status"]')).toBeNull();
  });

  it('says when the credit note went through', async () => {
    const { api, page, tryNote } = await render(() => Promise.resolve());
    await tryNote('ex-2', '20');
    expect(api.issueCreditNote).toHaveBeenCalledWith({
      id: 'ex-2',
      body: { amount: 20 },
    });
    expect(page.querySelector('[role="status"]')?.textContent?.trim()).toBe(
      'The credit note went through, so there is nothing to explain.',
    );
    expect(page.querySelector('section')).toBeNull();
  });

  it('does nothing without an id or a positive amount', async () => {
    const { api, tryNote } = await render(() => Promise.resolve());
    await tryNote('', '20');
    await tryNote('ex-3', '');
    expect(api.issueCreditNote).not.toHaveBeenCalled();
  });
});
