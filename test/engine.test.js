import test from 'node:test';
import assert from 'node:assert/strict';
import { Portfolio, assetInvestmentAllocation, assetTypeBreakdown, assetTypePerformance, assetTypesHeldAt, cashLedgerValid, xirr } from '../js/engine.js';

test('asset investment allocation excludes inactive assets, sorts purchases, and nets sales', () => {
  const assets = [
    { id: 'empty', name: 'New Asset', cls: 'etf' },
    { id: 'share', name: 'Example Inc.', cls: 'stocks' },
    { id: 'inactive', name: 'Inactive Asset', cls: 'etf', isActive: false },
    { id: 'fund', name: 'Global Fund', cls: 'etf' },
  ];
  const txs = [
    { id: 'fund-buy-1', assetId: 'fund', kind: 'buy', amount: 120, fees: 5, date: '2025-01-01' },
    { id: 'fund-buy-2', assetId: 'fund', kind: 'buy', amount: 30, fees: 1, date: '2025-02-01' },
    { id: 'fund-sell', assetId: 'fund', kind: 'sell', amount: 80, fees: 2, date: '2025-03-01' },
    { id: 'share-buy', assetId: 'share', kind: 'buy', amount: 50, fees: 3, date: '2025-01-01' },
    { id: 'inactive-buy', assetId: 'inactive', kind: 'buy', amount: 900, fees: 0, date: '2025-01-01' },
    { id: 'orphan-buy', assetId: 'removed', kind: 'buy', amount: 900, fees: 0, date: '2025-01-01' },
  ];

  assert.deepEqual(assetInvestmentAllocation(assets, txs), [
    { assetId: 'fund', name: 'Global Fund', bought: 150, netInvested: 70 },
    { assetId: 'share', name: 'Example Inc.', bought: 50, netInvested: 50 },
    { assetId: 'empty', name: 'New Asset', bought: 0, netInvested: 0 },
  ]);
  assert.deepEqual(assetInvestmentAllocation(assets.filter((asset) => asset.cls === 'etf'), txs), [
    { assetId: 'fund', name: 'Global Fund', bought: 150, netInvested: 70 },
    { assetId: 'empty', name: 'New Asset', bought: 0, netInvested: 0 },
  ]);
});

test('overview asset breakdown separates buy amounts, sale amounts, sell fees, and sold-out value', () => {
  const assets = [
    { id: 'stock', name: 'Stock', cls: 'stocks', isActive: true },
    { id: 'sold-etf', name: 'Sold ETF', cls: 'etf', isActive: false },
  ];
  const txs = [
    { id: 'stock-buy', assetId: 'stock', kind: 'buy', amount: 100, fees: 5, date: '2025-01-01' },
    { id: 'stock-sell', assetId: 'stock', kind: 'sell', amount: 40, fees: 2, date: '2025-03-01' },
    { id: 'etf-buy', assetId: 'sold-etf', kind: 'buy', amount: 50, fees: 3, date: '2025-01-01' },
    { id: 'etf-sell', assetId: 'sold-etf', kind: 'sell', amount: 60, fees: 4, date: '2025-04-01' },
    { id: 'future-buy', assetId: 'stock', kind: 'buy', amount: 500, fees: 1, date: '2027-01-01' },
  ];
  const result = assetTypeBreakdown(
    assets,
    txs,
    { stocks: 75, etf: 900 },
    new Date('2026-01-01T12:00:00'),
  );

  assert.deepEqual(result.rows, [
    { type: 'stocks', bought: 100, sold: 40, sellFees: 2, currentValue: 75, roiEur: 8, roi: 8 / 105 },
    { type: 'etf', bought: 50, sold: 60, sellFees: 4, currentValue: 0, roiEur: 3, roi: 3 / 53 },
  ]);
  assert.deepEqual(result.total, {
    bought: 150,
    sold: 100,
    sellFees: 6,
    currentValue: 75,
    roiEur: 11,
    roi: 11 / 158,
  });
});

test('asset type performance includes net fees, sales, and current remaining value', () => {
  const assets = [
    { id: 'stock', name: 'Stock', cls: 'stocks', isActive: true },
    { id: 'sold', name: 'Sold asset', cls: 'etf', isActive: false },
  ];
  const txs = [
    { id: 'stock-buy', assetId: 'stock', kind: 'buy', amount: 100, fees: 2, date: '2025-01-01' },
    { id: 'stock-sell', assetId: 'stock', kind: 'sell', amount: 30, fees: 1, date: '2025-06-01' },
    { id: 'etf-buy', assetId: 'sold', kind: 'buy', amount: 50, fees: 2, date: '2025-01-01' },
    { id: 'etf-sell', assetId: 'sold', kind: 'sell', amount: 65, fees: 1, date: '2025-12-01' },
  ];
  const performance = assetTypePerformance(
    assets,
    txs,
    { stocks: 90, ETF: 500 },
    new Date('2026-01-01T12:00:00'),
  );
  const stocks = performance.find((item) => item.type === 'stocks');
  const etf = performance.find((item) => item.type === 'etf');

  assert.deepEqual(
    { invested: stocks.invested, sold: stocks.sold, currentValue: stocks.currentValue, profit: stocks.profit },
    { invested: 102, sold: 29, currentValue: 90, profit: 17 },
  );
  assert.equal(stocks.totalReturn, 17 / 102);
  assert.equal(etf.invested, 52);
  assert.equal(etf.sold, 64);
  assert.equal(etf.currentValue, 0);
  assert.equal(etf.profit, 12);
  assert.equal(etf.totalReturn, 12 / 52);
  assert.ok(Number.isFinite(etf.annualizedReturn));
});

test('XIRR computes dated annualized returns and reports unsolvable flows as unavailable', () => {
  assert.ok(Math.abs(xirr([
    { date: '2025-01-01', amount: -100 },
    { date: '2026-01-01', amount: 110 },
  ]) - 0.1) < 1e-8);
  assert.equal(xirr([
    { date: '2025-01-01', amount: -100 },
    { date: '2025-01-01', amount: 110 },
  ]), null);
});

test('wallet value asset types reflect positive historical positions by transaction date', () => {
  const assets = [
    { id: 'stock', name: 'Stock', cls: 'stocks' },
    { id: 'etf', name: 'ETF', cls: 'etf' },
    { id: 'crypto', name: 'Crypto', cls: 'crypto' },
  ];
  const txs = [
    { id: 'stock-buy', assetId: 'stock', kind: 'buy', amount: 100, date: '2025-05-01' },
    { id: 'stock-sell', assetId: 'stock', kind: 'sell', amount: 100, date: '2025-06-01' },
    { id: 'etf-buy', assetId: 'etf', kind: 'buy', amount: 50, date: '2025-06-05' },
    { id: 'stock-rebuy', assetId: 'stock', kind: 'buy', amount: 20, date: '2025-06-08' },
    { id: 'crypto-buy', assetId: 'crypto', kind: 'buy', amount: 30, date: '2025-06-11' },
  ];

  assert.deepEqual(assetTypesHeldAt(assets, txs, '2025-05-31'), ['stocks']);
  assert.deepEqual(assetTypesHeldAt(assets, txs, '2025-06-07'), ['etf']);
  assert.deepEqual(assetTypesHeldAt(assets, txs, '2025-06-10'), ['stocks', 'etf']);
  assert.deepEqual(assetTypesHeldAt(assets, txs, '2025-06-11'), ['stocks', 'etf', 'crypto']);
  assert.deepEqual(assetTypesHeldAt(assets, txs, ''), []);
});

test('historical purchases include earlier purchases and deposits, excluding later movements', () => {
  const deposits = [
    { id: 'deposit-1', kind: 'deposit', amount: 242, date: '2025-05-01' },
    { id: 'deposit-2', kind: 'deposit', amount: 80, date: '2025-06-01' },
  ];
  const firstPurchase = { id: 'buy-1', kind: 'buy', amount: 16, fees: 0, date: '2025-05-01' };
  const secondPurchase = { id: 'buy-2', kind: 'buy', amount: 20, fees: 0, date: '2025-06-02' };
  const portfolio = new Portfolio([], [firstPurchase, secondPurchase], [], deposits);

  assert.equal(cashLedgerValid(deposits, [firstPurchase], firstPurchase.date), true);
  assert.equal(cashLedgerValid(deposits, [firstPurchase, secondPurchase], secondPurchase.date), true);
  assert.equal(portfolio.cashBalance(new Date('2026-12-24T12:00:00').getTime()), 286);
  assert.equal(cashLedgerValid(deposits, [
    firstPurchase,
    secondPurchase,
    { id: 'later-buy', kind: 'buy', amount: 400, fees: 0, date: '2025-06-03' },
  ], secondPurchase.date), true);
  assert.equal(cashLedgerValid(deposits, [
    firstPurchase,
    secondPurchase,
    { id: 'later-buy', kind: 'buy', amount: 400, fees: 0, date: '2025-06-03' },
  ], '2025-06-03'), false);
});

test('cash validation accounts for withdrawals, fees, and dated transaction order', () => {
  const cashTxs = [
    { id: 'deposit-1', kind: 'deposit', amount: 500, date: '2025-01-01' },
    { id: 'withdraw-1', kind: 'withdraw', amount: 100, date: '2025-01-03' },
  ];
  const txs = [
    { id: 'buy-1', kind: 'buy', amount: 250, fees: 5, date: '2025-01-02' },
    { id: 'sell-1', kind: 'sell', amount: 50, fees: 2, date: '2025-01-04' },
    { id: 'buy-2', kind: 'buy', amount: 190, fees: 3, date: '2025-01-05' },
  ];

  assert.equal(cashLedgerValid(cashTxs, txs, '2025-01-05'), true);
  assert.equal(cashLedgerValid(cashTxs, [
    ...txs,
    { id: 'buy-3', kind: 'buy', amount: 1, fees: 0, date: '2025-01-06' },
  ], '2025-01-06'), false);
  assert.equal(cashLedgerValid(cashTxs, txs, '2025-01-02'), true);
});

test('portfolio cash and return include investment settlements without double-counting contributions', () => {
  const portfolio = new Portfolio(
    [{ id: 'apple', name: 'Apple', cls: 'stocks' }],
    [
      { id: 'buy-1', assetId: 'apple', kind: 'buy', amount: 400, fees: 10, date: '2025-01-02' },
      { id: 'sell-1', assetId: 'apple', kind: 'sell', amount: 100, fees: 5, date: '2025-01-03' },
    ],
    [{ id: 'valuation-1', date: '2025-01-04', values: { stocks: 450 } }],
    [{ id: 'deposit-1', kind: 'deposit', amount: 1000, date: '2025-01-01' }],
  );

  const summary = portfolio.summary(new Date('2025-01-04T12:00:00').getTime());
  assert.equal(portfolio.cashBalance(new Date('2025-01-04T12:00:00').getTime()), 685);
  assert.equal(summary.value, 1135);
  assert.equal(summary.invested, 1000);
  assert.equal(summary.totalGain, 135);
  assert.equal(summary.ret, 0.135);
});

test('cash withdrawals reduce net contributions but are not portfolio losses', () => {
  const portfolio = new Portfolio([], [], [], [
    { id: 'deposit-1', kind: 'deposit', amount: 1000, date: '2025-01-01' },
    { id: 'withdraw-1', kind: 'withdraw', amount: 100, date: '2025-01-03' },
  ]);

  const summary = portfolio.summary(new Date('2025-01-04T12:00:00').getTime());
  assert.equal(summary.value, 900);
  assert.equal(summary.invested, 900);
  assert.equal(summary.totalGain, 0);
  assert.equal(summary.ret, 0);
});

test('overall return uses full net contributions rather than date-weighted contributions', () => {
  const portfolio = new Portfolio(
    [{ id: 'stock', name: 'Stock', cls: 'stocks' }],
    [{ id: 'buy', assetId: 'stock', kind: 'buy', amount: 5083.3, fees: 0, date: '2025-08-01' }],
    [{ id: 'valuation', date: '2026-12-24', values: { stocks: 4755.48 } }],
    [
      { id: 'deposit-1', kind: 'deposit', amount: 3000, date: '2025-05-01' },
      { id: 'deposit-2', kind: 'deposit', amount: 2083.3, date: '2025-08-01' },
    ],
  );

  const summary = portfolio.summary(new Date('2026-12-24T12:00:00'));
  assert.equal(summary.invested, 5083.3);
  assert.ok(Math.abs(summary.totalGain - (-327.82)) < 1e-9);
  assert.ok(Math.abs(summary.ret - (-327.82 / 5083.3)) < 1e-12);
});
