import { randomBytes } from 'node:crypto';
import { describe, expect, it } from '@jest/globals';
import { SealedBox } from './sealed-box.js';

const newKey = () => randomBytes(32).toString('base64');

describe('SealedBox', () => {
  const box = new SealedBox(newKey());
  const mail = { to: 'ada@test.example', text: 'Link: #token=sécret' };

  it('returns what was sealed, and never the same ciphertext twice', () => {
    const [a, b] = [box.seal(mail), box.seal(mail)];
    expect(box.open(a)).toEqual(mail);
    expect(a).not.toBe(b);
    expect(Buffer.from(a, 'base64').toString('latin1')).not.toContain('token');
  });

  it('refuses a different key and altered content', () => {
    const sealed = box.seal(mail);
    expect(() => new SealedBox(newKey()).open(sealed)).toThrow();
    const altered = Buffer.from(sealed, 'base64');
    altered.writeUInt8(altered.readUInt8(altered.length - 1) ^ 1, altered.length - 1);
    expect(() => box.open(altered.toString('base64'))).toThrow();
  });
});
