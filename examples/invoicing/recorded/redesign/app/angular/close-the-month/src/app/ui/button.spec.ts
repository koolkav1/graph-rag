import {
  ApplicationRef,
  createComponent,
  EnvironmentInjector,
  inputBinding,
  signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { Button } from './button';

function render(busy: () => boolean) {
  const ref = createComponent(Button, {
    environmentInjector: TestBed.inject(EnvironmentInjector),
    projectableNodes: [[document.createTextNode('Lock')]],
    bindings: [inputBinding('busy', busy)],
  });
  TestBed.inject(ApplicationRef).attachView(ref.hostView);
  ref.changeDetectorRef.detectChanges();
  const button = (ref.location.nativeElement as HTMLElement).querySelector(
    'button',
  ) as HTMLButtonElement;
  return { ref, button };
}

describe('Button', () => {
  it('is a submit button named by its projected text', () => {
    const { ref, button } = render(() => false);
    expect(button.type).toBe('submit');
    expect(button.textContent?.trim()).toBe('Lock');
    expect(button.disabled).toBe(false);
    ref.destroy();
  });

  it('is disabled while busy', () => {
    const busy = signal(true);
    const { ref, button } = render(busy);
    expect(button.disabled).toBe(true);
    busy.set(false);
    ref.changeDetectorRef.detectChanges();
    expect(button.disabled).toBe(false);
    ref.destroy();
  });
});
