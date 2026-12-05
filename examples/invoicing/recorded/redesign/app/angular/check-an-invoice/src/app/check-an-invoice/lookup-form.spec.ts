import { inputBinding, outputBinding, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { LookupForm } from './lookup-form';

async function render(busy = signal(false)) {
  const looked: string[] = [];
  const fixture = TestBed.createComponent(LookupForm, {
    bindings: [
      inputBinding('busy', busy),
      outputBinding<string>('lookUp', (id) => looked.push(id)),
    ],
  });
  await fixture.whenStable();
  const form = fixture.nativeElement as HTMLElement;
  const input = form.querySelector('input') as HTMLInputElement;
  const button = form.querySelector('button') as HTMLButtonElement;
  return { fixture, looked, input, button };
}

describe('LookupForm (check an invoice)', () => {
  it('hands over the trimmed id from a labelled search box', async () => {
    const { looked, input, button } = await render();
    expect(input.type).toBe('search');
    expect(input.labels?.[0]?.textContent?.trim()).toBe('Invoice id');
    input.value = ' ci-1 ';
    button.click();
    expect(looked).toEqual(['ci-1']);
  });

  it('ignores an empty id', async () => {
    const { looked, input, button } = await render();
    input.value = '   ';
    button.click();
    expect(looked).toEqual([]);
  });

  it('disables its button while busy', async () => {
    const busy = signal(true);
    const { fixture, button } = await render(busy);
    expect(button.disabled).toBe(true);
    busy.set(false);
    await fixture.whenStable();
    expect(button.disabled).toBe(false);
  });
});
