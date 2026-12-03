import {
  ApplicationRef,
  createComponent,
  EnvironmentInjector,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { Badge } from './badge';

describe('Badge', () => {
  it('shows the label projected into it', () => {
    const ref = createComponent(Badge, {
      environmentInjector: TestBed.inject(EnvironmentInjector),
      projectableNodes: [[document.createTextNode('Paid')]],
    });
    TestBed.inject(ApplicationRef).attachView(ref.hostView);
    ref.changeDetectorRef.detectChanges();
    const badge = (ref.location.nativeElement as HTMLElement).querySelector(
      'span',
    );
    expect(badge?.textContent?.trim()).toBe('Paid');
    ref.destroy();
  });
});
