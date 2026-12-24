import test from 'node:test';
import assert from 'node:assert/strict';
import { makeFormatters } from '../js/format.js';

test('dates display in day/month/year order', () => {
  const formatters = makeFormatters('EUR');
  assert.equal(formatters.date('2025-06-02'), '02/06/2025');
});
