// Local portfolio cache with change notifications for remote synchronization.

const KEY = 'investtrack.v2';
const LEGACY_KEY = 'investtrack.v1';

export function defaultCurrency() {
  return 'EUR';
}

function blank() {
  return { assets: [], txs: [], cashTxs: [], valuations: [], updatedAt: 0, settings: { currency: defaultCurrency() } };
}

function assetNamesAsIds(portfolio) {
  const idToName = new Map(portfolio.assets.map((asset) => [asset.id, asset.name]));
  return {
    ...portfolio,
    assets: portfolio.assets.map((asset) => ({ ...asset, id: asset.name })),
    txs: portfolio.txs.map((transaction) => ({
      ...transaction,
      assetId: idToName.get(transaction.assetId) ?? transaction.assetId,
    })),
  };
}

function localSettings(settings = {}) {
  const cleaned = { ...settings };
  delete cleaned.googleClientId;
  delete cleaned.driveConnected;
  delete cleaned.lastSyncAt;
  return { ...blank().settings, ...cleaned, currency: 'EUR' };
}

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY));
    if (raw && Array.isArray(raw.assets) && Array.isArray(raw.txs) && Array.isArray(raw.valuations)) {
      return assetNamesAsIds({
        ...blank(),
        ...raw,
        cashTxs: Array.isArray(raw.cashTxs) ? raw.cashTxs : [],
        settings: localSettings(raw.settings),
      });
    }
    const legacy = JSON.parse(localStorage.getItem(LEGACY_KEY));
    if (legacy?.settings) {
      return { ...blank(), settings: localSettings(legacy.settings) };
    }
  } catch { /* corrupted or unavailable storage: start empty */ }
  return blank();
}

let data = load();
const listeners = new Set();

export const get = () => data;
export const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

function persist() {
  try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* private mode */ }
}

/**
 * Save after the user changed portfolio data (touch = true, notifies sync),
 * or after changing device-only settings (touch = false, nothing is synced).
 */
export function save({ touch = true } = {}) {
  if (touch) data.updatedAt = Date.now();
  persist();
  if (touch) listeners.forEach((fn) => fn());
}

/** Replace everything because the user asked for it (demo, wipe, file import). */
export function replaceAll(next) {
  data = assetNamesAsIds({
    ...blank(),
    ...next,
    cashTxs: Array.isArray(next.cashTxs) ? next.cashTxs : [],
    settings: localSettings(next.settings),
  });
  save();
}

/** Apply a remote copy while preserving this device's settings and avoiding a sync loop. */
export function restoreData(remote) {
  data = assetNamesAsIds({
    ...blank(),
    assets: remote.assets,
    txs: remote.txs,
    cashTxs: remote.cashTxs || [],
    valuations: remote.valuations,
    updatedAt: remote.updatedAt || Date.now(),
    settings: localSettings({ ...data.settings, ...(remote.settings || {}) }),
  });
  persist();
}

export const hasData = (d = data) => d.assets.length > 0 || d.cashTxs.length > 0;

/** What gets backed up: portfolio data only, never device settings or tokens. */
export function snapshot() {
  return {
    app: 'InvestTrack',
    version: 2,
    updatedAt: data.updatedAt || Date.now(),
    exportedAt: new Date().toISOString(),
    assets: data.assets,
    txs: data.txs,
    cashTxs: data.cashTxs,
    valuations: data.valuations,
    settings: { currency: 'EUR' },
  };
}

export function uid() {
  return globalThis.crypto?.randomUUID?.() ?? `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

/** Validates an imported/cloud backup. Throws on bad input. */
export function parseBackup(text) {
  const d = typeof text === 'string' ? JSON.parse(text) : text;
  if (!d || d.version !== 2 || !Array.isArray(d.assets) || !Array.isArray(d.txs) || !Array.isArray(d.valuations)) {
    throw new Error('Not a version 2 InvestTrack backup');
  }
  if (d.assets.some((asset) => !asset || typeof asset.id !== 'string' ||
    typeof asset.name !== 'string' || !asset.name.trim() ||
    typeof asset.cls !== 'string' || !asset.cls.trim() ||
    (asset.isActive !== undefined && typeof asset.isActive !== 'boolean'))) {
    throw new Error('Backup contains invalid assets');
  }
  const ids = new Set(d.assets.map((asset) => asset.id));
  for (const t of d.txs) {
    if (!t || typeof t.id !== 'string' || !ids.has(t.assetId) || typeof t.date !== 'string' ||
      !Number.isFinite(Date.parse(t.date)) || !['buy', 'sell'].includes(t.kind) ||
      !Number.isFinite(t.amount) || t.amount < 0 || !Number.isFinite(t.fees) || t.fees < 0) {
      throw new Error('Backup contains invalid transactions');
    }
  }
  const cashTxs = d.cashTxs ?? [];
  if (!Array.isArray(cashTxs) || cashTxs.some((t) => !t || typeof t.id !== 'string' || !t.id ||
    !['deposit', 'withdraw'].includes(t.kind) || typeof t.date !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(t.date) || !Number.isFinite(Date.parse(`${t.date}T12:00:00`)) ||
    !Number.isFinite(t.amount) || t.amount <= 0 ||
    (t.note !== undefined && (typeof t.note !== 'string' || t.note.length > 500)))) {
    throw new Error('Backup contains invalid cash activity');
  }
  let cashBalance = 0;
  let cashDate = '';
  let dailyCashChange = 0;
  for (const transaction of [...cashTxs].sort((a, b) => a.date.localeCompare(b.date))) {
    if (cashDate && transaction.date !== cashDate) {
      cashBalance += dailyCashChange;
      if (cashBalance < 0) throw new Error('Backup contains a cash withdrawal that exceeds the balance');
      dailyCashChange = 0;
    }
    cashDate = transaction.date;
    dailyCashChange += transaction.kind === 'deposit' ? transaction.amount : -transaction.amount;
  }
  if (cashBalance + dailyCashChange < 0) {
    throw new Error('Backup contains a cash withdrawal that exceeds the balance');
  }
  for (const valuation of d.valuations) {
    if (!valuation || typeof valuation.id !== 'string' || typeof valuation.date !== 'string' ||
      !Number.isFinite(Date.parse(valuation.date)) || !valuation.values || typeof valuation.values !== 'object' ||
      Array.isArray(valuation.values) ||
      Object.values(valuation.values).some((value) => !Number.isFinite(value) || value < 0)) {
      throw new Error('Backup contains invalid wallet valuations');
    }
  }
  return assetNamesAsIds({ ...d, cashTxs });
}
