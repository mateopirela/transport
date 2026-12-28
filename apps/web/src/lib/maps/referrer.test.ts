import { describe, expect, it } from 'vitest';

import { AMAZON_REFERRER_POLICY, amazonRequest } from './referrer';

describe('amazonRequest (AWS2)', () => {
  it('sends only the origin as referrer to Amazon Location (token pages send none)', () => {
    const url = 'https://maps.geo.us-east-1.amazonaws.com/v2/styles/Standard/descriptor?key=k';
    expect(AMAZON_REFERRER_POLICY).toBe('strict-origin');
    expect(amazonRequest(url)).toEqual({ url, referrerPolicy: 'strict-origin' });
  });

  it('leaves other hosts and malformed URLs as they are', () => {
    expect(amazonRequest('https://example.com/tile.png')).toEqual({
      url: 'https://example.com/tile.png',
    });
    expect(amazonRequest('https://amazonaws.com.evil.test/x')).toEqual({
      url: 'https://amazonaws.com.evil.test/x',
    });
    expect(amazonRequest('not a url')).toEqual({ url: 'not a url' });
  });
});
