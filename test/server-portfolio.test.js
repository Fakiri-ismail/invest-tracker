import test from 'node:test';
import assert from 'node:assert/strict';
import { fromRelationalRows, toRelationalRecords } from '../lib/server/portfolio.js';

test('portfolio records round-trip through normalized database rows', () => {
  const portfolio = {
    app: 'InvestTrack',
    version: 2,
    updatedAt: 1766352000000,
    assets: [
      { id: 'asset-1', name: 'Global Fund', cls: 'ETF', symbol: 'GF' },
      { id: 'asset-2', name: 'Savings Account', cls: 'savings', isActive: false },
    ],
    txs: [
      { id: 'tx-1', assetId: 'asset-1', kind: 'buy', amount: 125.5, fees: 1.25, date: '2026-01-03', note: '' },
    ],
    cashTxs: [
      { id: 'cash-1', kind: 'deposit', amount: 500, date: '2026-01-01' },
    ],
    valuations: [
      { id: 'value-1', date: '2026-02-01', values: { ETF: 130, savings: 400 } },
    ],
  };
  const rows = toRelationalRecords(portfolio);
  const restored = fromRelationalRows({
    state: { updated_at: new Date(portfolio.updatedAt) },
    assets: rows.assets,
    transactions: rows.transactions,
    cashOperations: rows.cashOperations,
    valuations: rows.valuations,
    valuationValues: rows.valuationValues,
  });

  assert.deepEqual(restored.assets, [
    { id: 'Global Fund', name: 'Global Fund', cls: 'ETF', isActive: true },
    { id: 'Savings Account', name: 'Savings Account', cls: 'savings', isActive: false },
  ]);
  assert.deepEqual(restored.txs, [
    { id: 'tx-1', assetId: 'Global Fund', kind: 'buy', amount: 125.5, fees: 1.25, date: '2026-01-03' },
  ]);
  assert.deepEqual(restored.cashTxs, portfolio.cashTxs);
  assert.deepEqual(restored.valuations, portfolio.valuations);
  assert.equal(restored.updatedAt, portfolio.updatedAt);
  assert.deepEqual(rows.assets, [
    { asset_id: 'Global Fund', asset_type_id: 'ETF', is_active: true },
    { asset_id: 'Savings Account', asset_type_id: 'savings', is_active: false },
  ]);
  assert.deepEqual(rows.transactions[0], {
    id: 'tx-1',
    asset_id: 'Global Fund',
    transaction_type: 'buy',
    amount: 125.5,
    fees: 1.25,
    transaction_date: '2026-01-03',
  });
  assert.deepEqual(rows.assetTypes, [{ id: 'ETF' }, { id: 'savings' }]);
});

test('legacy assets default to active and invalid active flags are rejected', () => {
  const portfolio = {
    app: 'InvestTrack',
    version: 2,
    updatedAt: 1766352000000,
    assets: [{ id: 'asset-1', name: 'Global Fund', cls: 'ETF' }],
    txs: [],
    valuations: [],
  };
  assert.equal(toRelationalRecords(portfolio).assets[0].is_active, true);
  assert.equal(toRelationalRecords(portfolio).assets[0].asset_id, 'Global Fund');
  assert.throws(() => toRelationalRecords({
    ...portfolio,
    assets: [{ ...portfolio.assets[0], isActive: 'false' }],
  }), /invalid asset/);
});

test('asset names are unique because they are the relational asset IDs', () => {
  const portfolio = {
    app: 'InvestTrack',
    version: 2,
    updatedAt: 1766352000000,
    assets: [
      { id: 'asset-1', name: 'Same Name', cls: 'ETF' },
      { id: 'asset-2', name: 'same name', cls: 'stocks' },
    ],
    txs: [],
    valuations: [],
  };
  assert.throws(() => toRelationalRecords(portfolio), /duplicate asset names/);
});

test('normalized valuation values must reference an existing snapshot', () => {
  assert.throws(() => fromRelationalRows({
    state: { updated_at: new Date() },
    assets: [],
    transactions: [],
    cashOperations: [],
    valuations: [],
    valuationValues: [{ valuation_id: 'missing', asset_type_id: 'stocks', value_eur: '10' }],
  }), /unknown wallet valuation/);
});
