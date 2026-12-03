import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import TitledPanel from './TitledPanel.vue';

describe('TitledPanel', () => {
  it('is a section named by its title, holding what it is given', () => {
    const wrapper = mount(TitledPanel, {
      props: { title: 'Invoice A-0001' },
      slots: { default: 'Paid' },
    });
    const section = wrapper.get('section');
    const heading = wrapper.get('h2');
    expect(heading.text()).toBe('Invoice A-0001');
    expect(section.attributes('aria-labelledby')).toBe(heading.attributes('id'));
    expect(section.text()).toContain('Paid');
  });
});
