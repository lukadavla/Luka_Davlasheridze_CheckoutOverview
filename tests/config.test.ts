import { expect, it } from 'vitest';
import { parseConfig } from '../server/config.js';

it('uses the defaults for missing and blank settings', () => {
  expect(parseConfig({ PORT: '', STAFF_TOKEN: '  ' })).toEqual({
    HOST: '127.0.0.1', PORT: 3000, APP_DB_PORT: 55432, SECURE_COOKIES: false, TRUST_PROXY: 0, RATE_LIMIT: true,
  });
});

it('names every invalid setting', () => {
  expect(() => parseConfig({ PORT: 'abc', STAFF_TOKEN: 'short' })).toThrow(/PORT.*STAFF_TOKEN/);
});
