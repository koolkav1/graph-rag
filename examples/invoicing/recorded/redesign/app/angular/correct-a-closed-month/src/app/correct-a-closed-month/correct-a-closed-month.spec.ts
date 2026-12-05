import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  CORRECT_A_CLOSED_MONTH_API,
  createMockApi,
  type ApiClient,
} from '../api';
import { CorrectAClosedMonth } from './correct-a-closed-month';

const settle = () => new Promise((resolve) => setTimeout(resolve));

async function render(overrides: Partial<ApiClient> = {}) {
  const api = createMockApi({
    lockInvoice: vi.fn(() => Promise.resolve()),
    issueCreditNote: vi.fn(() => Promise.resolve()),
    ...overrides,
  });
  TestBed.configureTestingModule({
    providers: [{ provide: CORRECT_A_CLOSED_MONTH_API, useValue: api }],
  });
  const fixture = TestBed.createComponent(CorrectAClosedMonth);
  await fixture.whenStable();
  const page = fixture.nativeElement as HTMLElement;
  const set = (selector: string, value: string) =>
    ((page.querySelector(selector) as HTMLInputElement).value = value);
  const button = (name: string) =>
    [...page.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);
  const flush = async () => {
    await settle();
    await fixture.whenStable();
  };
  const press = async (name: string) => {
    button(name)?.click();
    await flush();
  };
  const text = (role: string) =>
    [...page.querySelectorAll(`[role="${role}"]`)].map((e) =>
      e.textContent?.replace(/\s+/g, ' ').trim(),
    );
  return { api, page, set, press, text, button, flush };
}

describe('CorrectAClosedMonth', () => {
  it('locks the invoice named by the one id field', async () => {
    const { api, page, set, press, text } = await render();
    expect(page.querySelector('h1')?.textContent).toBe('Correct a closed month');
    expect(page.querySelectorAll('input[type="text"]')).toHaveLength(1);
    const panels = [...page.querySelectorAll('app-panel')];
    expect(panels.map((p) => p.querySelector('h2')?.textContent?.trim())).toEqual([
      'Lock the invoice',
      'Issue a credit note',
    ]);
    // A panel's heading is no title attribute, so the panel shows no tooltip.
    expect(panels.map((p) => p.getAttribute('title'))).toEqual([null, null]);
    set('input[type="text"]', 'cc-1');
    await press('Lock');
    expect(api.lockInvoice).toHaveBeenCalledWith({ id: 'cc-1' });
    expect(text('status')).toEqual(['Invoice cc-1 is Locked']);
  });

  it('issues a credit note against that invoice, replacing the lock result', async () => {
    const { api, set, press, text } = await render();
    set('input[type="text"]', 'cc-2');
    await press('Lock');
    set('input[type="number"]', '40');
    await press('Issue credit note');
    expect(api.issueCreditNote).toHaveBeenCalledWith({
      id: 'cc-2',
      body: { amount: 40 },
    });
    expect(text('status')).toEqual(['Credit note of 40.00 added to invoice cc-2']);
  });

  it('does nothing without an id or a positive amount', async () => {
    const { api, set, press } = await render();
    await press('Lock');
    set('input[type="number"]', '40');
    await press('Issue credit note');
    set('input[type="text"]', 'cc-3');
    set('input[type="number"]', '0');
    await press('Issue credit note');
    expect(api.lockInvoice).not.toHaveBeenCalled();
    expect(api.issueCreditNote).not.toHaveBeenCalled();
  });

  it('says why each action was refused, one at a time', async () => {
    const refused = (title: string) => () =>
      Promise.reject(new ApiError(400, 'EP', 'x', { title }));
    const { set, press, text } = await render({
      lockInvoice: refused('Forbidden'),
      issueCreditNote: refused('Credit note exceeds invoice total'),
    });
    set('input[type="text"]', 'cc-4');
    await press('Lock');
    expect(text('alert')).toEqual(['The invoice could not be locked: Forbidden']);
    set('input[type="number"]', '999');
    await press('Issue credit note');
    expect(text('alert')).toEqual([
      'The credit note was refused: Credit note exceeds invoice total',
    ]);
  });

  it('runs one action at a time, showing only its result', async () => {
    let answer: () => void = () => undefined;
    const { api, set, press, text, button, flush } = await render({
      lockInvoice: vi.fn(() => new Promise<void>((resolve) => (answer = resolve))),
    });
    set('input[type="text"]', 'cc-5');
    set('input[type="number"]', '40');
    await press('Lock');
    expect(button('Lock')?.disabled).toBe(true);
    expect(button('Issue credit note')?.disabled).toBe(true);
    await press('Issue credit note');
    expect(api.issueCreditNote).not.toHaveBeenCalled();
    answer();
    await flush();
    expect(button('Issue credit note')?.disabled).toBe(false);
    expect(text('status')).toEqual(['Invoice cc-5 is Locked']);
    expect(text('alert')).toEqual([]);
  });
});
