import { describe, expect, it } from '@jest/globals';
import { resolveRequestId } from './request-id.js';

const UUID = /^[0-9a-f-]{36}$/;

describe('resolveRequestId', () => {
  it('keeps a well-formed incoming id', () => {
    expect(resolveRequestId('trace-42.a_b')).toBe('trace-42.a_b');
  });

  it.each([undefined, '', 'a'.repeat(65), 'x\r\nSet-Cookie: a=b', ['a', 'b']])(
    'replaces %j with a generated id',
    (header) => {
      expect(resolveRequestId(header)).toMatch(UUID);
    },
  );
});
