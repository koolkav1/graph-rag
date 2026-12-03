import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { h } from 'vue';
import FormField from './FormField.vue';

describe('FormField', () => {
  it('names the control it wraps', () => {
    const wrapper = mount(FormField, {
      props: { label: 'Invoice id' },
      slots: { default: () => h('input', { type: 'text' }) },
    });
    const label = wrapper.get('label');
    expect(label.text()).toBe('Invoice id');
    expect(label.find('input').exists()).toBe(true);
  });
});
