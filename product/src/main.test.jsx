import { describe, expect, it } from 'vitest';
import { STATES } from './main.jsx';

describe('product state contract', () => {
  it('covers the documented transfer and recovery states', () => {
    expect(STATES).toEqual(expect.arrayContaining(['idle','selected','encrypting','uploading','ready','decrypting','download-ready','expired','invalid','encryption-error','quota-exceeded']));
  });
});
