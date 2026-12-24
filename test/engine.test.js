import test from 'node:test';
import assert from 'node:assert/strict';
import { Portfolio, cashLedgerValid } from '../js/engine.js';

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
