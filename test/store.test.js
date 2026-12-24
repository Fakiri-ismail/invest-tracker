import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBackup } from '../js/store.js';

test('imported backup uses asset names as asset IDs', () => {
  const portfolio = parseBackup({
    version: 2,
    updatedAt: 1766352000000,
    assets: [{ id: 'old-asset-id', name: 'Global Fund', cls: 'ETF' }],
    txs: [{
      id: 'tx-1',
      assetId: 'old-asset-id',
      kind: 'buy',
      amount: 100,
      fees: 0,
      date: '2026-01-03',
    }],
    valuations: [],
  });

  assert.equal(portfolio.assets[0].id, 'Global Fund');
  assert.equal(portfolio.txs[0].assetId, 'Global Fund');
});
