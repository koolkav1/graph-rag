import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { ApiError, CLOSE_THE_MONTH_API, createMockApi } from '../api';
import { CloseTheMonth } from './close-the-month';

async function render(lockInvoice: () => Promise<void>) {
  const api = createMockApi({ lockInvoice: vi.fn(lockInvoice) });
  TestBed.configureTestingModule({
    providers: [{ provide: CLOSE_THE_MONTH_API, useValue: api }],
  });
  const fixture = TestBed.createComponent(CloseTheMonth);
  await fixture.whenStable();
  const page = fixture.nativeElement as HTMLElement;
  const lock = async (id: string) => {
    (page.querySelector('input[name="id"]') as HTMLInputElement).value = id;
    (page.querySelector('button') as HTMLButtonElement).click();
    await fixture.whenStable();
  };
  return { api, page, lock };
}

describe('CloseTheMonth', () => {
  it('says the invoice is locked', async () => {
    const { api, page, lock } = await render(() => Promise.resolve());
    expect(page.querySelector('h1')?.textContent).toBe('Close the month');
    await lock(' cm-1 ');
    expect(api.lockInvoice).toHaveBeenCalledWith({ id: 'cm-1' });
    expect(
      page.querySelector('[role="status"]')?.textContent?.replace(/\s+/g, ' ').trim(),
    ).toBe('Invoice cm-1 is Locked');
    expect(page.querySelector('[role="alert"]')).toBeNull();
  });

  it('does nothing for an empty id', async () => {
    const { api, page, lock } = await render(() => Promise.resolve());
    await lock('  ');
    expect(api.lockInvoice).not.toHaveBeenCalled();
    expect(page.querySelector('[role="status"]')).toBeNull();
  });

  it("shows the backend's reason as text", async () => {
    const { page, lock } = await render(() =>
      Promise.reject(new ApiError(409, 'EP', 'x', { title: '<b>Already locked</b>' })),
    );
    await lock('cm-2');
    const alert = page.querySelector('[role="alert"]');
    expect(alert?.textContent?.trim()).toBe(
      'The invoice could not be locked: <b>Already locked</b>',
    );
    expect(alert?.querySelector('b')).toBeNull();
    expect(page.querySelector('[role="status"]')).toBeNull();
  });
});
