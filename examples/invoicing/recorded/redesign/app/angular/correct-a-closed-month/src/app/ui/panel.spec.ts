import {
  ApplicationRef,
  createComponent,
  EnvironmentInjector,
  inputBinding,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { Panel } from './panel';

function render(heading: string, text: string) {
  const paragraph = document.createElement('p');
  paragraph.textContent = text;
  const ref = createComponent(Panel, {
    environmentInjector: TestBed.inject(EnvironmentInjector),
    projectableNodes: [[paragraph]],
    bindings: [inputBinding('heading', () => heading)],
  });
  TestBed.inject(ApplicationRef).attachView(ref.hostView);
  ref.changeDetectorRef.detectChanges();
  return { ref, element: ref.location.nativeElement as HTMLElement };
}

describe('Panel', () => {
  it('is a section named by its heading, holding the projected content', () => {
    const { ref, element } = render('Invoice A-0101', 'Client A');
    const section = element.querySelector('section') as HTMLElement;
    const heading = section.querySelector('h2') as HTMLElement;
    expect(heading.textContent?.trim()).toBe('Invoice A-0101');
    expect(section.getAttribute('aria-labelledby')).toBe(heading.id);
    expect(section.textContent).toContain('Client A');
    ref.destroy();
  });

  it('gives each panel its own heading id', () => {
    const first = render('One', 'a');
    const second = render('Two', 'b');
    const id = (r: { element: HTMLElement }) =>
      r.element.querySelector('h2')?.id;
    expect(id(first)).not.toBe(id(second));
    first.ref.destroy();
    second.ref.destroy();
  });
});
