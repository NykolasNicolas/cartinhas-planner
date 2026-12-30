// Checador leve de atualizações via GitHub Releases API (CORS nativo — zero host_permissions).
// Consulta somente o repositório configurado abaixo; nunca acessa nenhum outro site.

export const UPDATE_CONFIG = {
  repo: 'NykolasNicolas/cartinhas-planner',
  checkIntervalMs: 6 * 60 * 60 * 1000 // checa automaticamente no máximo 1x a cada 6 horas
};

const CACHE_KEY = 'cartinhas_planner_update_cache_v1';

export function getCurrentVersion() {
  if (typeof chrome !== 'undefined' && chrome.runtime?.getManifest) {
    return chrome.runtime.getManifest().version || '1.1.2';
  }
  return '1.1.2';
}

export function normalizeVersion(v) {
  return String(v || '')
    .trim()
    .replace(/^v/i, '')
    .split('-')[0];
}

/**
 * Compara versões SemVer simples (ex.: "1.2.0" vs "1.1.9").
 * Retorna > 0 se a > b, 0 se iguais, < 0 se a < b.
 */
export function compareSemver(a, b) {
  const pa = normalizeVersion(a)
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const pb = normalizeVersion(b)
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da !== db) return da - db;
  }
  return 0;
}

function isRepoConfigured(repo) {
  const clean = String(repo || '').trim();
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(clean);
}

async function readCache() {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    const res = await chrome.storage.local.get(CACHE_KEY);
    return res[CACHE_KEY] || null;
  }
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

async function writeCache(data) {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    await chrome.storage.local.set({ [CACHE_KEY]: data });
    return;
  }
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(data));
  } catch {
    // ignora
  }
}

export async function dismissUpdateVersion(version) {
  const cache = (await readCache()) || {};
  cache.dismissedVersion = normalizeVersion(version);
  await writeCache(cache);
  return cache;
}

export async function getCachedUpdateInfo() {
  const currentVersion = getCurrentVersion();
  const repo = UPDATE_CONFIG.repo;
  if (!isRepoConfigured(repo)) {
    return { status: 'unconfigured', currentVersion, hasUpdate: false };
  }

  const cache = await readCache();
  if (!cache || !cache.latestVersion) {
    return { status: 'idle', currentVersion, hasUpdate: false, repo };
  }

  const hasUpdate = compareSemver(cache.latestVersion, currentVersion) > 0;
  const dismissed = cache.dismissedVersion && normalizeVersion(cache.dismissedVersion) === normalizeVersion(cache.latestVersion);
  return {
    status: hasUpdate ? 'update_available' : 'up_to_date',
    currentVersion,
    latestVersion: cache.latestVersion,
    downloadUrl: cache.downloadUrl,
    releaseUrl: cache.releaseUrl,
    notes: cache.notes || '',
    checkedAt: cache.checkedAt || null,
    hasUpdate,
    dismissed: Boolean(dismissed),
    repo
  };
}

/**
 * Verifica se há uma nova versão publicada em GitHub Releases.
 * Usa cache de 6h por padrão, a menos que `force = true`.
 */
export async function checkForUpdates({ force = false, repoOverride = null } = {}) {
  const currentVersion = getCurrentVersion();
  const repo = String(repoOverride ?? UPDATE_CONFIG.repo ?? '').trim();

  if (!isRepoConfigured(repo)) {
    return { status: 'unconfigured', currentVersion, hasUpdate: false };
  }

  const cache = (await readCache()) || {};
  const now = Date.now();
  if (!force && cache.checkedAt && now - cache.checkedAt < UPDATE_CONFIG.checkIntervalMs && cache.latestVersion) {
    return getCachedUpdateInfo();
  }

  try {
    const resp = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json' },
      cache: 'no-store'
    });

    if (resp.status === 404) {
      return {
        status: 'no_releases',
        currentVersion,
        hasUpdate: false,
        repo,
        error: 'Nenhum release encontrado (ou repositório privado).'
      };
    }

    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }

    const data = await resp.json();
    const latestVersion = normalizeVersion(data.tag_name || data.name || '');
    if (!latestVersion) {
      return { status: 'no_releases', currentVersion, hasUpdate: false, repo };
    }

    const zipAsset = Array.isArray(data.assets)
      ? data.assets.find((a) => typeof a.name === 'string' && a.name.toLowerCase().endsWith('.zip'))
      : null;

    const nextCache = {
      checkedAt: now,
      latestVersion,
      downloadUrl: zipAsset?.browser_download_url || data.zipball_url || data.html_url,
      releaseUrl: data.html_url,
      notes: typeof data.body === 'string' ? data.body.slice(0, 600) : '',
      dismissedVersion: cache.dismissedVersion || null
    };
    await writeCache(nextCache);

    const hasUpdate = compareSemver(latestVersion, currentVersion) > 0;
    const dismissed =
      nextCache.dismissedVersion && normalizeVersion(nextCache.dismissedVersion) === normalizeVersion(latestVersion);

    return {
      status: hasUpdate ? 'update_available' : 'up_to_date',
      currentVersion,
      latestVersion,
      downloadUrl: nextCache.downloadUrl,
      releaseUrl: nextCache.releaseUrl,
      notes: nextCache.notes,
      checkedAt: nextCache.checkedAt,
      hasUpdate,
      dismissed: Boolean(dismissed),
      repo
    };
  } catch (err) {
    return {
      status: 'error',
      currentVersion,
      hasUpdate: false,
      repo,
      error: err?.message || 'Falha ao consultar atualizações.'
    };
  }
}
