import {
  ApplicationRef,
  createComponent,
  EnvironmentInjector,
  inputBinding,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { Field } from './field';

describe('Field', () => {
  it('labels the control projected beside it', () => {
    const input = document.createElement('input');
    input.id = 'field-spec-id';
    const ref = createComponent(Field, {
      environmentInjector: TestBed.inject(EnvironmentInjector),
      projectableNodes: [[input]],
      bindings: [
        inputBinding('label', () => 'Invoice id'),
        inputBinding('control', () => 'field-spec-id'),
      ],
    });
    TestBed.inject(ApplicationRef).attachView(ref.hostView);
    ref.changeDetectorRef.detectChanges();
    const element = ref.location.nativeElement as HTMLElement;
    document.body.append(element);
    const label = element.querySelector('label');
    expect(label?.textContent?.trim()).toBe('Invoice id');
    expect(label?.htmlFor).toBe('field-spec-id');
    expect(element.contains(input)).toBe(true);
    expect(input.labels?.[0]).toBe(label);
    ref.destroy();
    element.remove();
  });
});
