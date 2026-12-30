import { describe, expect, it } from '@jest/globals';
import { detectType } from './file-type.js';

describe('detectType', () => {
  it.each([
    ['image/png', Buffer.from('89504e470d0a1a0a00', 'hex')],
    ['image/jpeg', Buffer.from('ffd8ffe000', 'hex')],
    ['image/gif', Buffer.from('GIF89a…')],
    ['image/webp', Buffer.from('RIFF\x01\x02\x03\x04WEBPVP8 ', 'latin1')],
    ['application/pdf', Buffer.from('%PDF-1.7')],
    ['text/plain', Buffer.from('Grüße\n')],
  ])('recognises %s', (type, file) => expect(detectType(file)).toBe(type));

  it('serves markup as harmless plain text', () => {
    expect(detectType(Buffer.from('<script>alert(1)</script>'))).toBe('text/plain');
    expect(detectType(Buffer.from('<svg onload="alert(1)"/>'))).toBe('text/plain');
  });

  it.each([
    ['a program', Buffer.from('4d5a90000300', 'hex')],
    ['a zip archive', Buffer.from('504b0304140000', 'hex')],
    ['invalid UTF-8', Buffer.from('c328', 'hex')],
    ['an empty file', Buffer.alloc(0)],
  ])('refuses %s', (_, file) => expect(detectType(file)).toBeNull());
});
