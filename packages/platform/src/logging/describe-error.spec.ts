import { describe, expect, it } from '@jest/globals';
import { describeError } from './describe-error.js';

describe('describeError', () => {
  it('uses the message when there is one', () => {
    expect(describeError(new Error('boom'))).toBe('boom');
  });

  it('falls back to the code of an AggregateError with no message', () => {
    const refused = Object.assign(new AggregateError([]), { code: 'ECONNREFUSED' });
    expect(describeError(refused)).toBe('ECONNREFUSED');
  });

  it('never returns an empty reason', () => {
    expect(describeError(new AggregateError([]))).toBe('AggregateError');
    expect(describeError(undefined)).toBe('unknown reason');
  });
});
