import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import ActionButton from './ActionButton.vue';

describe('ActionButton', () => {
  it('submits its form with the label it is given', () => {
    const wrapper = mount(ActionButton, { slots: { default: 'Look up' } });
    const button = wrapper.get('button');
    expect(button.text()).toBe('Look up');
    expect(button.attributes('type')).toBe('submit');
    expect(button.element.disabled).toBe(false);
  });

  it('is disabled while busy', () => {
    const wrapper = mount(ActionButton, {
      props: { busy: true },
      slots: { default: 'Look up' },
    });
    expect(wrapper.get('button').element.disabled).toBe(true);
  });
});
