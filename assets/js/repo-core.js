/**
 * repo-core.js
 * Pure, DOM-free logic for the public GitHub repository explorer.
 * Shared by the browser controller (repos.js) and the Node test suite.
 */

export const GITHUB_USER = 'likith007';
export const API_BASE = 'https://api.github.com';
export const REPOS_ENDPOINT = `${API_BASE}/users/${GITHUB_USER}/repos`;
export const PER_PAGE = 100;
export const MAX_PAGES = 50;
export const CACHE_KEY = 'lg-public-repos-v1';
export const CACHE_TTL_MS = 10 * 60 * 1000;
export const NO_LANGUAGE = '__none__';

/** Error type thrown by every failure mode of fetchAllRepos. */
export class GitHubApiError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'GitHubApiError';
    this.type = details.type || 'unknown';
    this.status = details.status ?? null;
    this.page = details.page ?? null;
    this.resetAt = details.resetAt ?? null;
    this.retryAfter = details.retryAfter ?? null;
  }
}

/** Extract the rel="next" URL from a GitHub Link header, or null. */
export function parseNextLink(linkHeader) {
  if (!linkHeader || typeof linkHeader !== 'string') return null;
  for (const part of linkHeader.split(',')) {
    const urlMatch = part.match(/<([^>]+)>/);
    const relMatch = part.match(/rel\s*=\s*"?([^";]+)"?/i);
    if (!urlMatch || !relMatch) continue;
    if (relMatch[1].trim().split(/\s+/).includes('next')) return urlMatch[1].trim();
  }
  return null;
}

/** Trim a raw GitHub repository object down to the fields the UI needs. */
export function normalizeRepo(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.name !== 'string' || typeof raw.html_url !== 'string') {
    throw new GitHubApiError('GitHub returned a repository in an unexpected format.', { type: 'parse' });
  }
  const parent = raw.parent && typeof raw.parent === 'object' && typeof raw.parent.full_name === 'string'
    ? { full_name: raw.parent.full_name, html_url: typeof raw.parent.html_url === 'string' ? raw.parent.html_url : null }
    : null;
  return {
    id: raw.id ?? raw.html_url,
    name: raw.name,
    full_name: typeof raw.full_name === 'string' ? raw.full_name : `${GITHUB_USER}/${raw.name}`,
    html_url: raw.html_url,
    description: typeof raw.description === 'string' && raw.description.trim() ? raw.description.trim() : null,
    language: typeof raw.language === 'string' && raw.language.trim() ? raw.language.trim() : null,
    stargazers_count: Number.isFinite(raw.stargazers_count) ? raw.stargazers_count : 0,
    forks_count: Number.isFinite(raw.forks_count) ? raw.forks_count : 0,
    fork: Boolean(raw.fork),
    archived: Boolean(raw.archived),
    updated_at: typeof raw.updated_at === 'string' ? raw.updated_at : (typeof raw.pushed_at === 'string' ? raw.pushed_at : null),
    pushed_at: typeof raw.pushed_at === 'string' ? raw.pushed_at : null,
    created_at: typeof raw.created_at === 'string' ? raw.created_at : null,
    homepage: typeof raw.homepage === 'string' && raw.homepage.trim() ? raw.homepage.trim() : null,
    topics: Array.isArray(raw.topics) ? raw.topics.filter((t) => typeof t === 'string') : [],
    parent,
  };
}

/** Read rate-limit headers from a Headers-like object. */
export function readRateLimit(headers) {
  const get = (name) => {
    try {
      return headers && typeof headers.get === 'function' ? headers.get(name) : null;
    } catch {
      return null;
    }
  };
  const parseNumber = (value) => (value !== null && value !== undefined && /^\d+$/.test(String(value).trim()) ? Number(value) : null);
  const reset = parseNumber(get('x-ratelimit-reset'));
  const retryAfter = parseNumber(get('retry-after'));
  return {
    limit: parseNumber(get('x-ratelimit-limit')),
    remaining: parseNumber(get('x-ratelimit-remaining')),
    resetAt: reset !== null ? reset * 1000 : null,
    retryAfterMs: retryAfter !== null ? retryAfter * 1000 : null,
  };
}

/**
 * Fetch every public repository for likith007, following pagination.
 * Never returns partial data: if any page fails, the promise rejects with a
 * GitHubApiError that records which page failed and why.
 *
 * @param {object} [options]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {(progress: {page: number, loaded: number}) => void} [options.onProgress]
 * @param {AbortSignal} [options.signal]
 */
export async function fetchAllRepos(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new GitHubApiError('Fetch is not available in this environment.', { type: 'network' });
  }
  const { onProgress, signal } = options;
  const repos = [];
  const seen = new Set();
  let nextUrl = `${REPOS_ENDPOINT}?per_page=${PER_PAGE}&page=1`;
  let page = 0;

  while (nextUrl) {
    page += 1;
    if (page > MAX_PAGES) {
      throw new GitHubApiError(`GitHub pagination exceeded the ${MAX_PAGES}-page safety limit.`, { type: 'pagination', page });
    }

    let response;
    try {
      response = await fetchImpl(nextUrl, {
        method: 'GET',
        headers: { Accept: 'application/vnd.github+json' },
        signal,
      });
    } catch (error) {
      if (error && error.name === 'AbortError') {
        throw new GitHubApiError('The request was cancelled.', { type: 'aborted', page });
      }
      throw new GitHubApiError('Network error while contacting the GitHub API.', { type: 'network', page });
    }

    const headers = response.headers;
    const linkHeader = headers && typeof headers.get === 'function' ? headers.get('link') : null;

    if (!response.ok) {
      const rate = readRateLimit(headers);
      const rateRemaining = headers && typeof headers.get === 'function' ? headers.get('x-ratelimit-remaining') : null;
      const isRateLimit = response.status === 429 || (response.status === 403 && (rateRemaining === '0' || rate.remaining === 0));
      if (isRateLimit) {
        const resetAt = rate.resetAt ?? (rate.retryAfterMs !== null ? Date.now() + rate.retryAfterMs : null);
        throw new GitHubApiError('GitHub API rate limit reached.', {
          type: 'rate-limit',
          status: response.status,
          page,
          resetAt,
          retryAfter: rate.retryAfterMs,
        });
      }
      throw new GitHubApiError(`GitHub API responded with HTTP ${response.status}.`, { type: 'http', status: response.status, page });
    }

    let data;
    try {
      data = await response.json();
    } catch {
      throw new GitHubApiError('GitHub returned a response that could not be read.', { type: 'parse', page });
    }
    if (!Array.isArray(data)) {
      throw new GitHubApiError('GitHub returned an unexpected payload.', { type: 'parse', page });
    }

    for (const raw of data) {
      const repo = normalizeRepo(raw);
      const key = repo.id ?? repo.full_name;
      if (!seen.has(key)) {
        seen.add(key);
        repos.push(repo);
      }
    }
    if (typeof onProgress === 'function') onProgress({ page, loaded: repos.length });

    const linkNext = parseNextLink(linkHeader);
    if (linkNext) {
      nextUrl = linkNext;
    } else if (!linkHeader && data.length === PER_PAGE) {
      // No Link header at all: keep paging while pages come back full.
      const next = new URL(REPOS_ENDPOINT);
      next.searchParams.set('per_page', String(PER_PAGE));
      next.searchParams.set('page', String(page + 1));
      nextUrl = next.toString();
    } else {
      nextUrl = null;
    }
  }

  return { repos, pages: page, complete: true };
}

/** Human-readable, rate-limit-aware error message. */
export function describeRepoError(error, now = Date.now()) {
  if (!error) return 'Something went wrong while loading repositories. Please try again.';
  switch (error.type) {
    case 'rate-limit': {
      if (error.resetAt && error.resetAt > now) {
        return `GitHub's public API rate limit was reached. It resets at ${formatResetTime(error.resetAt)} — or you can browse the repositories directly on GitHub.`;
      }
      return "GitHub's public API rate limit was reached. Please try again in a few minutes, or browse the repositories directly on GitHub.";
    }
    case 'network':
      return "Couldn't reach the GitHub API. Check your connection and try again.";
    case 'http': {
      if (error.status === 404) return 'The GitHub profile or its repositories could not be found.';
      const where = error.page && error.page > 1 ? ` while loading page ${error.page} of the repository list` : '';
      const partial = error.page && error.page > 1 ? ' No partial results were shown.' : '';
      return `GitHub returned an error (HTTP ${error.status})${where}.${partial} Please try again in a moment.`;
    }
    case 'parse':
      return 'GitHub returned an unexpected response. Please try again in a moment.';
    case 'pagination':
      return 'GitHub returned more pages than expected, so the list was stopped. Please try again or browse GitHub directly.';
    case 'aborted':
      return 'The request was cancelled.';
    default:
      return 'Something went wrong while loading repositories. Please try again.';
  }
}

/** Format a rate-limit reset timestamp as a local clock time. */
export function formatResetTime(resetAt, now = Date.now()) {
  const reset = new Date(resetAt);
  if (Number.isNaN(reset.getTime())) return '';
  const sameDay = reset.toDateString() === new Date(now).toDateString();
  try {
    return new Intl.DateTimeFormat('en', sameDay
      ? { hour: 'numeric', minute: '2-digit' }
      : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(reset);
  } catch {
    return reset.toLocaleTimeString();
  }
}

/* ------------------------------------------------------------------ cache */

/**
 * Read the cached repository list. Returns null for missing, corrupt or
 * wrong-version data. Never throws, even if storage access is blocked.
 */
export function readRepoCache(storage, now = Date.now(), { key = CACHE_KEY, ttl = CACHE_TTL_MS } = {}) {
  if (!storage || typeof storage.getItem !== 'function') return null;
  let raw;
  try {
    raw = storage.getItem(key);
  } catch {
    return null;
  }
  if (!raw) return null;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || parsed.v !== 1 || !Array.isArray(parsed.repos) || typeof parsed.fetchedAt !== 'number' || !Number.isFinite(parsed.fetchedAt)) {
    return null;
  }
  const valid = parsed.repos.every((repo) => repo && typeof repo === 'object' && typeof repo.name === 'string' && typeof repo.html_url === 'string');
  if (!valid) return null;
  const age = Math.max(0, now - parsed.fetchedAt);
  return { repos: parsed.repos, fetchedAt: parsed.fetchedAt, age, stale: age >= ttl };
}

/** Persist the repository list. Returns true when the write succeeded. */
export function writeRepoCache(storage, repos, now = Date.now(), { key = CACHE_KEY } = {}) {
  if (!storage || typeof storage.setItem !== 'function' || !Array.isArray(repos)) return false;
  try {
    storage.setItem(key, JSON.stringify({ v: 1, fetchedAt: now, repos }));
    return true;
  } catch {
    return false;
  }
}

/** Remove the cached list. */
export function clearRepoCache(storage, { key = CACHE_KEY } = {}) {
  if (!storage || typeof storage.removeItem !== 'function') return false;
  try {
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/* ----------------------------------------------------- filtering & sorting */

function timestamp(value) {
  const t = Date.parse(value || '');
  return Number.isFinite(t) ? t : 0;
}

function compareNames(a, b) {
  return String(a.name || '').localeCompare(String(b.name || ''), 'en', { sensitivity: 'base' })
    || String(a.name || '').localeCompare(String(b.name || ''), 'en');
}

/**
 * Filter and sort repositories without mutating the input.
 * @param {Array} repos
 * @param {{query?: string, language?: string, type?: 'all'|'original'|'fork'|'archived', sort?: 'updated'|'stars'|'name'}} [filters]
 */
export function filterAndSortRepos(repos, filters = {}) {
  const list = Array.isArray(repos) ? repos : [];
  const query = String(filters.query ?? '').trim().toLowerCase();
  const terms = query.split(/\s+/).filter(Boolean);
  const language = filters.language || 'all';
  const type = filters.type || 'all';
  const sort = filters.sort || 'updated';

  const filtered = list.filter((repo) => {
    if (!repo) return false;

    if (language !== 'all') {
      if (language === NO_LANGUAGE) {
        if (repo.language) return false;
      } else if (String(repo.language || '').toLowerCase() !== String(language).toLowerCase()) {
        return false;
      }
    }

    if (type === 'original' && repo.fork) return false;
    if (type === 'fork' && !repo.fork) return false;
    if (type === 'archived' && !repo.archived) return false;

    if (terms.length) {
      const haystack = `${repo.name || ''} ${repo.description || ''}`.toLowerCase();
      if (!terms.every((term) => haystack.includes(term))) return false;
    }
    return true;
  });

  const sorted = [...filtered];
  if (sort === 'name') {
    sorted.sort(compareNames);
  } else if (sort === 'stars') {
    sorted.sort((a, b) => (b.stargazers_count || 0) - (a.stargazers_count || 0) || compareNames(a, b));
  } else {
    sorted.sort((a, b) => timestamp(b.updated_at) - timestamp(a.updated_at) || compareNames(a, b));
  }
  return sorted;
}

/** Build language filter options with counts, most common first. */
export function getLanguageOptions(repos) {
  const counts = new Map();
  for (const repo of Array.isArray(repos) ? repos : []) {
    if (!repo) continue;
    const key = repo.language || NO_LANGUAGE;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => {
      if (a.value === NO_LANGUAGE) return 1;
      if (b.value === NO_LANGUAGE) return -1;
      return b.count - a.count || a.value.localeCompare(b.value, 'en', { sensitivity: 'base' });
    });
}

/* -------------------------------------------------------------- formatting */

export function formatCount(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n < 1000) return String(Math.round(n));
  try {
    return new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
  } catch {
    return `${Math.round(n / 100) / 10}K`;
  }
}

export function formatUpdatedDate(iso) {
  if (!iso) return 'Unknown';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Unknown';
  try {
    return new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function formatRelativeTime(iso, now = Date.now()) {
  const then = Date.parse(iso || '');
  if (!Number.isFinite(then)) return '';
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  const days = Math.round(hours / 24);
  if (days < 31) return `${days} ${days === 1 ? 'day' : 'days'} ago`;
  const months = Math.round(days / 30);
  if (months < 12) return `${months} ${months === 1 ? 'month' : 'months'} ago`;
  const years = Math.round(months / 12);
  return `${years} ${years === 1 ? 'year' : 'years'} ago`;
}

export function formatSyncAge(fetchedAt, now = Date.now()) {
  if (!Number.isFinite(fetchedAt)) return 'just now';
  const seconds = Math.max(0, Math.round((now - fetchedAt) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  const days = Math.round(hours / 24);
  return `${days} ${days === 1 ? 'day' : 'days'} ago`;
}

const LANGUAGE_COLORS = {
  Kotlin: '#A97BFF',
  Java: '#B07219',
  HTML: '#E34C26',
  CSS: '#663399',
  JavaScript: '#F1E05A',
  TypeScript: '#3178C6',
  Python: '#3572A5',
  Shell: '#89E051',
  C: '#555555',
  'C++': '#F34B7D',
  'C#': '#178600',
  Dart: '#00B4AB',
  Go: '#00ADD8',
  Rust: '#DEA584',
  Swift: '#F05138',
  Ruby: '#701516',
  'Jupyter Notebook': '#DA5B0B',
  Vue: '#41B883',
  SCSS: '#C6538C',
  MDX: '#FCB32C',
  Lua: '#000080',
  PHP: '#4F5D95',
};

export function getLanguageColor(language) {
  return (language && LANGUAGE_COLORS[language]) || '#8B98B3';
}
