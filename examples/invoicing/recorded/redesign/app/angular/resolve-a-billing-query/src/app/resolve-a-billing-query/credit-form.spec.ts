import { inputBinding, outputBinding, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { CreditForm } from './credit-form';

async function render(busy = signal(false)) {
  const credited: number[] = [];
  const fixture = TestBed.createComponent(CreditForm, {
    bindings: [
      inputBinding('busy', busy),
      outputBinding<number>('credit', (amount) => credited.push(amount)),
    ],
  });
  await fixture.whenStable();
  const form = fixture.nativeElement as HTMLElement;
  const input = form.querySelector('input') as HTMLInputElement;
  const button = form.querySelector('button') as HTMLButtonElement;
  return { fixture, credited, input, button };
}

describe('CreditForm', () => {
  it('hands over a positive amount from a labelled, empty number box', async () => {
    const { credited, input, button } = await render();
    expect(input.type).toBe('number');
    expect(input.value).toBe('');
    expect(input.labels?.[0]?.textContent?.trim()).toBe('Amount');
    expect(button.textContent?.trim()).toBe('Credit');
    input.value = '30';
    button.click();
    expect(credited).toEqual([30]);
  });

  it('ignores an empty or zero amount', async () => {
    const { credited, input, button } = await render();
    button.click();
    input.value = '0';
    button.click();
    expect(credited).toEqual([]);
  });

  it('disables its button while busy', async () => {
    const { button } = await render(signal(true));
    expect(button.disabled).toBe(true);
  });
});
