import * as store from './store.js';
import { API_BASE_URL } from './config.js';

const TOKEN_KEY = 'investtrack.neonSession.v1';
const API_ROOT = API_BASE_URL.replace(/\/+$/, '');
let revision = null;
let running = false;
let localDirty = false;
let localVersion = 0;
let pushTimer = null;
const listeners = new Set();
let sessionToken = '';
try {
  sessionToken = localStorage.getItem(TOKEN_KEY) || '';
} catch {
  sessionToken = '';
}

export const state = {
  authenticated: false,
  ready: false,
  kind: 'loading',
  msg: 'Checking Neon connection…',
  at: store.get().settings.lastNeonSyncAt || 0,
};

export const onStatus = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

function set(kind, msg = '') {
  state.kind = kind;
  state.msg = msg;
  listeners.forEach((fn) => fn(state));
}

async function request(path, options = {}) {
  if (!API_ROOT) throw new Error('Set the Vercel API URL in js/config.js before connecting to Neon.');
  const res = await fetch(`${API_ROOT}${path}`, {
    ...options,
    credentials: 'omit',
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
      ...(options.headers || {}),
    },
  });
  let body;
  try {
    body = await res.json();
  } catch {
    throw new Error(`The server returned an invalid response (${res.status}).`);
  }
  if (!res.ok) {
    if (res.status === 401) clearSessionToken();
    const error = new Error(body.error || `Request failed (${res.status}).`);
    error.status = res.status;
    throw error;
  }
  return body;
}

function saveSessionToken(token) {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    throw new Error('Could not save the sign-in session on this device.');
  }
  sessionToken = token;
}

function clearSessionToken() {
  sessionToken = '';
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    return false;
  }
  return true;
}

function markSynced(syncedVersion = localVersion) {
  state.at = Date.now();
  store.get().settings.lastNeonSyncAt = state.at;
  store.save({ touch: false });
  if (localVersion === syncedVersion) {
    localDirty = false;
    set('ok');
  } else {
    localDirty = true;
    set('dirty', 'Changes not saved to Neon yet.');
  }
}

async function fetchRemote() {
  const response = await request('/api/portfolio');
  if (!response.portfolio) return null;
  return { portfolio: store.parseBackup(response.portfolio), revision: response.revision };
}

async function writeRemote(portfolio, expectedRevision, snapshotVersion = localVersion) {
  const response = await request('/api/portfolio', {
    method: 'PUT',
    body: JSON.stringify({ portfolio, expectedRevision }),
  });
  revision = response.revision;
  markSynced(snapshotVersion);
}

function hasPortfolio(portfolio) {
  return !!portfolio && Array.isArray(portfolio.assets) &&
    (portfolio.assets.length > 0 || portfolio.txs.length > 0 ||
      portfolio.cashTxs.length > 0 || portfolio.valuations.length > 0);
}

function samePortfolio(left, right) {
  return JSON.stringify({
    assets: left.assets,
    txs: left.txs,
    cashTxs: left.cashTxs,
    valuations: left.valuations,
  }) === JSON.stringify({
    assets: right.assets,
    txs: right.txs,
    cashTxs: right.cashTxs,
    valuations: right.valuations,
  });
}

function setConflict(remote) {
  revision = remote.revision;
  set('conflict', 'This device and Neon have different data. Choose which copy to keep.');
  return 'conflict';
}

async function reconcile() {
  if (state.authenticated && revision !== null && localDirty) return pushLocal();
  if (running) return 'same';
  running = true;
  clearTimeout(pushTimer);
  set('syncing', 'Checking Neon database…');
  try {
    const remote = await fetchRemote();
    const local = store.snapshot();
    const snapshotVersion = localVersion;
    revision = remote?.revision ?? 0;
    if (!remote) {
      if (hasPortfolio(local)) {
        await writeRemote(local, 0, snapshotVersion);
        return 'uploaded';
      }
      markSynced(snapshotVersion);
      return 'same';
    }

    if (!hasPortfolio(local)) {
      if (localVersion !== snapshotVersion) return setConflict(remote);
      store.restoreData(remote.portfolio);
      markSynced(snapshotVersion);
      return 'restored';
    }
    if (samePortfolio(local, remote.portfolio)) {
      markSynced(snapshotVersion);
      return 'same';
    }
    return setConflict(remote);
  } catch (error) {
    if (error.status === 401) {
      state.authenticated = false;
      set('off', 'Your session expired. Sign in again.');
    } else if (!navigator.onLine || /fetch|network|offline/i.test(error.message)) {
      set('dirty', 'Offline. Your changes remain on this device and will sync when reconnected.');
    } else {
      set('error', error.message);
    }
    return 'error';
  } finally {
    running = false;
  }
}

async function pushLocal() {
  if (!state.authenticated || running || state.kind === 'conflict') return;
  if (revision === null) return reconcile();
  running = true;
  set('syncing', 'Saving to Neon…');
  try {
    await writeRemote(store.snapshot(), revision);
  } catch (error) {
    if (error.status === 409) {
      try {
        const remote = await fetchRemote();
        if (remote) setConflict(remote);
        else set('error', 'The database changed. Sync again to retry.');
      } catch (fetchError) {
        set('error', fetchError.message);
      }
    } else if (error.status === 401) {
      state.authenticated = false;
      set('off', 'Your session expired. Sign in again.');
    } else if (!navigator.onLine || /fetch|network|offline/i.test(error.message)) {
      set('dirty', 'Offline. Your changes remain on this device and will sync when reconnected.');
    } else {
      set('error', error.message);
    }
  } finally {
    running = false;
  }
}

function schedulePush() {
  localVersion += 1;
  if (!state.authenticated || state.kind === 'conflict') return;
  localDirty = true;
  set('dirty', 'Changes not saved to Neon yet.');
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => { pushLocal(); }, 1200);
}

export async function connect(password) {
  try {
    const response = await request('/api/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    });
    if (typeof response.token !== 'string' || !response.token) {
      throw new Error('The server did not return a sign-in token.');
    }
    saveSessionToken(response.token);
    state.authenticated = true;
    state.ready = true;
    return await reconcile();
  } catch (error) {
    clearSessionToken();
    state.authenticated = false;
    set('error', error.message);
    return 'error';
  }
}

export async function logout() {
  clearTimeout(pushTimer);
  const cleared = clearSessionToken();
  state.authenticated = false;
  revision = null;
  set(cleared ? 'off' : 'error', cleared
    ? 'Signed out. This device keeps its local copy.'
    : 'Signed out in this tab, but the browser could not clear the saved session token.');
  return true;
}

export async function sync({ force } = {}) {
  if (!state.authenticated) return 'error';
  if (running) return 'same';
  clearTimeout(pushTimer);
  if (force === 'cloud' || force === 'device') running = true;
  if (force === 'cloud') {
    try {
      const remote = await fetchRemote();
      if (!remote) {
        if (localDirty) {
          set('error', 'Neon has no saved copy. Sync this device to restore its data.');
          return 'error';
        }
        revision = 0;
        set('ok');
        return 'same';
      }
      if (localDirty) return setConflict(remote);
      revision = remote.revision;
      store.restoreData(remote.portfolio);
      markSynced();
      return 'restored';
    } catch (error) {
      if (error.status === 401) state.authenticated = false;
      set('error', error.message);
      return 'error';
    } finally {
      running = false;
    }
  }
  if (force === 'device') {
    try {
      const local = store.snapshot();
      const snapshotVersion = localVersion;
      const remote = await fetchRemote();
      revision = remote?.revision ?? 0;
      await writeRemote(local, revision, snapshotVersion);
      return 'uploaded';
    } catch (error) {
      if (error.status === 409) {
        try {
          const remote = await fetchRemote();
          if (remote) return setConflict(remote);
        } catch (fetchError) {
          set('error', fetchError.message);
          return 'error';
        }
      }
      if (error.status === 401) state.authenticated = false;
      set('error', error.message);
      return 'error';
    } finally {
      running = false;
    }
  }
  return reconcile();
}

export async function init() {
  try {
    const session = await request('/api/session');
    state.authenticated = session.authenticated;
    state.ready = true;
    if (state.authenticated) await reconcile();
    else set('off', '');
  } catch (error) {
    state.ready = true;
    if (sessionToken && (!navigator.onLine || /fetch|network|offline/i.test(error.message))) {
      state.authenticated = true;
      set('off', 'Offline. This device copy is available; Neon sync will resume when connected.');
      return;
    }
    state.authenticated = false;
    set('error', error.message);
  }
}

store.subscribe(schedulePush);
window.addEventListener('online', () => {
  if (state.authenticated && state.kind !== 'conflict') reconcile();
});
