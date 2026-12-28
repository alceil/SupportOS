import { describe, expect, it } from '@jest/globals';
import { frameAncestors } from './frame-ancestors';

describe('frameAncestors', () => {
  it('lists valid origins', () => {
    expect(frameAncestors('https://a.example http://localhost:3000')).toBe(
      'frame-ancestors https://a.example http://localhost:3000',
    );
  });

  it.each([undefined, '', '*', 'javascript:alert(1)', 'https://a.example/path'])(
    'refuses embedding for %j',
    (value) => {
      expect(frameAncestors(value)).toBe("frame-ancestors 'none'");
    },
  );

  it('does not let a value inject another directive', () => {
    expect(frameAncestors('https://a.example; script-src *')).toBe("frame-ancestors 'none'");
    expect(frameAncestors('https://a.example;script-src')).toBe("frame-ancestors 'none'");
  });
});
