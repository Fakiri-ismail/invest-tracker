// Local persistence (localStorage) + change notifications for cloud sync.

const KEY = 'investtrack.v1';

export function defaultCurrency() {
  const region = (navigator.language || 'fr-FR').split('-')[1] || '';
  const map = { US: 'USD', GB: 'GBP', CH: 'CHF', CA: 'CAD' };
  return map[region.toUpperCase()] || 'EUR';
}

function blank() {
  return { assets: [], txs: [], updatedAt: 0, settings: { currency: defaultCurrency() } };
}

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY));
    if (raw && Array.isArray(raw.assets) && Array.isArray(raw.txs)) {
      return { ...blank(), ...raw, settings: { ...blank().settings, ...(raw.settings || {}) } };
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
  data = { ...blank(), ...next, settings: { ...blank().settings, ...(next.settings || {}) } };
  save();
}

/** Apply a copy that came from the cloud: keeps its timestamp and does not trigger an upload. */
export function restoreData(remote) {
  data = {
    ...blank(),
    assets: remote.assets,
    txs: remote.txs,
    updatedAt: remote.updatedAt || Date.now(),
    settings: { ...data.settings, ...(remote.settings?.currency ? { currency: remote.settings.currency } : {}) },
  };
  persist();
}

export const hasData = (d = data) => d.assets.length > 0;

/** What gets backed up: portfolio data only, never device settings or tokens. */
export function snapshot() {
  return {
    app: 'InvestTrack',
    version: 1,
    updatedAt: data.updatedAt || Date.now(),
    exportedAt: new Date().toISOString(),
    assets: data.assets,
    txs: data.txs,
    settings: { currency: data.settings.currency },
  };
}

export function uid() {
  return globalThis.crypto?.randomUUID?.() ?? `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

/** Validates an imported/cloud backup. Throws on bad input. */
export function parseBackup(text) {
  const d = typeof text === 'string' ? JSON.parse(text) : text;
  if (!d || !Array.isArray(d.assets) || !Array.isArray(d.txs)) throw new Error('Not an InvestTrack backup');
  const ids = new Set(d.assets.map((a) => a.id));
  for (const t of d.txs) {
    if (!ids.has(t.assetId) || typeof t.date !== 'string' || !['buy', 'sell', 'income', 'valuation'].includes(t.kind)) {
      throw new Error('Backup contains invalid transactions');
    }
  }
  return d;
}
