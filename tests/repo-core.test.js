import test from 'node:test';
import assert from 'node:assert/strict';

import {
  GITHUB_USER,
  CACHE_KEY,
  CACHE_TTL_MS,
  NO_LANGUAGE,
  GitHubApiError,
  parseNextLink,
  normalizeRepo,
  fetchAllRepos,
  describeRepoError,
  formatResetTime,
  readRepoCache,
  writeRepoCache,
  clearRepoCache,
  filterAndSortRepos,
  getLanguageOptions,
  formatCount,
  formatUpdatedDate,
  formatRelativeTime,
  formatSyncAge,
  getLanguageColor,
} from '../assets/js/repo-core.js';

/* ------------------------------------------------------------- helpers */

function makeRepo(overrides = {}) {
  return {
    id: overrides.id ?? Math.random(),
    name: 'demo-repo',
    full_name: `${GITHUB_USER}/demo-repo`,
    html_url: `https://github.com/${GITHUB_USER}/demo-repo`,
    description: 'A demo repository',
    language: 'Kotlin',
    stargazers_count: 0,
    forks_count: 0,
    fork: false,
    archived: false,
    updated_at: '2026-12-20T10:00:00Z',
    pushed_at: '2026-12-20T10:00:00Z',
    created_at: '2026-12-01T10:00:00Z',
    homepage: null,
    topics: [],
    parent: null,
    ...overrides,
  };
}

function jsonResponse(data, { status = 200, headers = {} } = {}) {
  const lower = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => (lower.has(String(name).toLowerCase()) ? lower.get(String(name).toLowerCase()) : null) },
    json: async () => data,
  };
}

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    _map: map,
  };
}

/* ------------------------------------------------------- parseNextLink */

test('parseNextLink returns null for missing or malformed headers', () => {
  assert.equal(parseNextLink(null), null);
  assert.equal(parseNextLink(undefined), null);
  assert.equal(parseNextLink(''), null);
  assert.equal(parseNextLink('garbage'), null);
  assert.equal(parseNextLink('<https://api.github.com/x>; rel="prev"'), null);
});

test('parseNextLink extracts the rel="next" URL from a multi-link header', () => {
  const header = '<https://api.github.com/user/1/repos?page=2>; rel="next", <https://api.github.com/user/1/repos?page=5>; rel="last"';
  assert.equal(parseNextLink(header), 'https://api.github.com/user/1/repos?page=2');
});

test('parseNextLink accepts unquoted rel values and extra parameters', () => {
  const header = '<https://api.github.com/a>; rel=prev, <https://api.github.com/b>; title="x"; rel=next';
  assert.equal(parseNextLink(header), 'https://api.github.com/b');
});

/* --------------------------------------------------------- normalizeRepo */

test('normalizeRepo trims fields and fills safe defaults', () => {
  const repo = normalizeRepo({
    id: 7,
    name: '  demo ',
    html_url: 'https://github.com/likith007/demo',
    description: '  hello  ',
    language: '  ',
    stargazers_count: 'x',
    fork: 1,
    archived: 0,
    topics: ['a', 2, 'b'],
    updated_at: '2026-12-20T10:00:00Z',
  });
  assert.equal(repo.name, '  demo ');
  assert.equal(repo.description, 'hello');
  assert.equal(repo.language, null);
  assert.equal(repo.stargazers_count, 0);
  assert.equal(repo.fork, true);
  assert.equal(repo.archived, false);
  assert.deepEqual(repo.topics, ['a', 'b']);
  assert.equal(repo.full_name, `${GITHUB_USER}/  demo `);
  assert.equal(repo.parent, null);
});

test('normalizeRepo keeps fork parent information', () => {
  const repo = normalizeRepo({
    id: 8,
    name: 'forked',
    html_url: 'https://github.com/likith007/forked',
    fork: true,
    parent: { full_name: 'upstream/project', html_url: 'https://github.com/upstream/project' },
  });
  assert.deepEqual(repo.parent, { full_name: 'upstream/project', html_url: 'https://github.com/upstream/project' });
});

test('normalizeRepo rejects payloads without a name or URL', () => {
  assert.throws(() => normalizeRepo(null), GitHubApiError);
  assert.throws(() => normalizeRepo({ name: 'x' }), GitHubApiError);
  assert.throws(() => normalizeRepo({ html_url: 'https://example.com' }), GitHubApiError);
});

/* ---------------------------------------------------------- fetchAllRepos */

test('fetchAllRepos fetches a single page and reports progress', async () => {
  const calls = [];
  const progress = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return jsonResponse([makeRepo({ id: 1, name: 'a' }), makeRepo({ id: 2, name: 'b' })]);
  };
  const result = await fetchAllRepos({ fetchImpl, onProgress: (p) => progress.push(p) });
  assert.equal(result.complete, true);
  assert.equal(result.pages, 1);
  assert.equal(result.repos.length, 2);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /api\.github\.com\/users\/likith007\/repos\?per_page=100&page=1$/);
  assert.equal(calls[0].init.headers.Accept, 'application/vnd.github+json');
  assert.deepEqual(progress, [{ page: 1, loaded: 2 }]);
});

test('fetchAllRepos follows Link rel="next" across pages and de-duplicates by id', async () => {
  const page1 = [makeRepo({ id: 1, name: 'a' }), makeRepo({ id: 2, name: 'b' })];
  const page2 = [makeRepo({ id: 2, name: 'b' }), makeRepo({ id: 3, name: 'c' })];
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    if (urls.length === 1) {
      return jsonResponse(page1, { headers: { Link: '<https://api.github.com/users/likith007/repos?per_page=100&page=2>; rel="next"' } });
    }
    return jsonResponse(page2);
  };
  const result = await fetchAllRepos({ fetchImpl });
  assert.equal(urls.length, 2);
  assert.equal(result.pages, 2);
  assert.deepEqual(result.repos.map((r) => r.id), [1, 2, 3]);
});

test('fetchAllRepos falls back to page increments when Link header is absent and page is full', async () => {
  const fullPage = Array.from({ length: 100 }, (_, i) => makeRepo({ id: i + 1, name: `repo-${i + 1}` }));
  const tailPage = [makeRepo({ id: 101, name: 'repo-101' })];
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    return jsonResponse(urls.length === 1 ? fullPage : tailPage);
  };
  const result = await fetchAllRepos({ fetchImpl });
  assert.equal(urls.length, 2);
  assert.match(urls[1], /per_page=100&page=2$/);
  assert.equal(result.repos.length, 101);
});

test('fetchAllRepos stops when the last Link header has no rel="next"', async () => {
  const fullPage = Array.from({ length: 100 }, (_, i) => makeRepo({ id: i + 1, name: `repo-${i + 1}` }));
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return jsonResponse(fullPage, { headers: { Link: '<https://api.github.com/users/likith007/repos?page=1>; rel="prev"' } });
  };
  const result = await fetchAllRepos({ fetchImpl });
  assert.equal(calls, 1);
  assert.equal(result.repos.length, 100);
});

test('fetchAllRepos rejects instead of returning partial data when a later page fails', async () => {
  const page1 = [makeRepo({ id: 1, name: 'a' })];
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (calls === 1) {
      return jsonResponse(page1, { headers: { Link: '<https://api.github.com/users/likith007/repos?page=2>; rel="next"' } });
    }
    return jsonResponse({ message: 'boom' }, { status: 500 });
  };
  await assert.rejects(
    () => fetchAllRepos({ fetchImpl }),
    (error) => {
      assert.ok(error instanceof GitHubApiError);
      assert.equal(error.type, 'http');
      assert.equal(error.status, 500);
      assert.equal(error.page, 2);
      return true;
    },
  );
});

test('fetchAllRepos classifies a 403 rate limit and records the reset time', async () => {
  const resetSeconds = 1_800_000_000;
  const fetchImpl = async () => jsonResponse(
    { message: 'API rate limit exceeded' },
    { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(resetSeconds) } },
  );
  await assert.rejects(
    () => fetchAllRepos({ fetchImpl }),
    (error) => {
      assert.equal(error.type, 'rate-limit');
      assert.equal(error.status, 403);
      assert.equal(error.resetAt, resetSeconds * 1000);
      return true;
    },
  );
});

test('fetchAllRepos classifies a 403 without exhausted quota as a plain HTTP error', async () => {
  const fetchImpl = async () => jsonResponse({ message: 'forbidden' }, { status: 403, headers: { 'x-ratelimit-remaining': '12' } });
  await assert.rejects(
    () => fetchAllRepos({ fetchImpl }),
    (error) => error.type === 'http' && error.status === 403,
  );
});

test('fetchAllRepos classifies a 429 with Retry-After as a rate limit', async () => {
  const before = Date.now();
  const fetchImpl = async () => jsonResponse({ message: 'slow down' }, { status: 429, headers: { 'retry-after': '30' } });
  await assert.rejects(
    () => fetchAllRepos({ fetchImpl }),
    (error) => {
      assert.equal(error.type, 'rate-limit');
      assert.equal(error.status, 429);
      assert.equal(error.retryAfter, 30_000);
      assert.ok(error.resetAt >= before + 29_000);
      return true;
    },
  );
});

test('fetchAllRepos reports network failures and aborts distinctly', async () => {
  await assert.rejects(
    () => fetchAllRepos({ fetchImpl: async () => { throw new TypeError('Failed to fetch'); } }),
    (error) => error.type === 'network' && error.page === 1,
  );
  await assert.rejects(
    () => fetchAllRepos({ fetchImpl: async () => { const err = new Error('aborted'); err.name = 'AbortError'; throw err; } }),
    (error) => error.type === 'aborted',
  );
});

test('fetchAllRepos rejects non-array and unreadable payloads as parse errors', async () => {
  await assert.rejects(
    () => fetchAllRepos({ fetchImpl: async () => jsonResponse({ message: 'not an array' }) }),
    (error) => error.type === 'parse',
  );
  await assert.rejects(
    () => fetchAllRepos({ fetchImpl: async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => { throw new SyntaxError('bad'); } }) }),
    (error) => error.type === 'parse',
  );
});

test('fetchAllRepos rejects an empty repository list cleanly', async () => {
  const result = await fetchAllRepos({ fetchImpl: async () => jsonResponse([]) });
  assert.deepEqual(result, { repos: [], pages: 1, complete: true });
});

/* --------------------------------------------------------- cache helpers */

test('writeRepoCache and readRepoCache round-trip and expire after the TTL', () => {
  const storage = memoryStorage();
  const repos = [makeRepo({ id: 1, name: 'a' })];
  const t0 = 1_700_000_000_000;
  assert.equal(writeRepoCache(storage, repos, t0), true);
  const fresh = readRepoCache(storage, t0 + CACHE_TTL_MS - 1);
  assert.equal(fresh.repos.length, 1);
  assert.equal(fresh.stale, false);
  assert.equal(fresh.fetchedAt, t0);
  const stale = readRepoCache(storage, t0 + CACHE_TTL_MS);
  assert.equal(stale.stale, true);
  assert.equal(stale.repos[0].name, 'a');
});

test('readRepoCache ignores corrupt, wrong-version and invalid entries', () => {
  const storage = memoryStorage();
  assert.equal(readRepoCache(storage), null);
  storage.setItem(CACHE_KEY, '{not json');
  assert.equal(readRepoCache(storage), null);
  storage.setItem(CACHE_KEY, JSON.stringify({ v: 2, fetchedAt: Date.now(), repos: [] }));
  assert.equal(readRepoCache(storage), null);
  storage.setItem(CACHE_KEY, JSON.stringify({ v: 1, fetchedAt: 'yesterday', repos: [] }));
  assert.equal(readRepoCache(storage), null);
  storage.setItem(CACHE_KEY, JSON.stringify({ v: 1, fetchedAt: Date.now(), repos: [{ name: 'x' }] }));
  assert.equal(readRepoCache(storage), null);
});

test('cache helpers tolerate unavailable storage', () => {
  const broken = {
    getItem: () => { throw new Error('blocked'); },
    setItem: () => { throw new Error('quota'); },
    removeItem: () => { throw new Error('blocked'); },
  };
  assert.equal(readRepoCache(broken), null);
  assert.equal(writeRepoCache(broken, [makeRepo()]), false);
  assert.equal(clearRepoCache(broken), false);
  assert.equal(readRepoCache(null), null);
  assert.equal(writeRepoCache(null, []), false);
});

test('clearRepoCache removes the stored list', () => {
  const storage = memoryStorage();
  writeRepoCache(storage, [makeRepo()], 123);
  assert.equal(clearRepoCache(storage), true);
  assert.equal(storage.getItem(CACHE_KEY), null);
});

/* ------------------------------------------------ filtering and sorting */

const SAMPLE = [
  makeRepo({ id: 1, name: 'zeta-launcher', description: 'Automotive launcher for head units', language: 'Kotlin', stargazers_count: 5, updated_at: '2026-12-10T00:00:00Z' }),
  makeRepo({ id: 2, name: 'alpha-docs', description: 'Documentation and notes', language: 'HTML', stargazers_count: 12, updated_at: '2026-12-21T00:00:00Z' }),
  makeRepo({ id: 3, name: 'old-fork', description: 'A forked experiment', language: 'Kotlin', fork: true, archived: true, stargazers_count: 0, updated_at: '2025-01-01T00:00:00Z' }),
  makeRepo({ id: 4, name: 'profile-readme', description: null, language: null, stargazers_count: 1, updated_at: '2026-12-15T00:00:00Z' }),
  makeRepo({ id: 5, name: 'Archived Tool', description: 'Kept for history', language: 'Java', archived: true, stargazers_count: 3, updated_at: '2026-11-01T00:00:00Z' }),
];

test('filterAndSortRepos sorts by recently updated by default', () => {
  const result = filterAndSortRepos(SAMPLE, {});
  assert.deepEqual(result.map((r) => r.id), [2, 4, 1, 5, 3]);
});

test('filterAndSortRepos sorts by stars and by name', () => {
  assert.deepEqual(filterAndSortRepos(SAMPLE, { sort: 'stars' }).map((r) => r.id), [2, 1, 5, 4, 3]);
  assert.deepEqual(filterAndSortRepos(SAMPLE, { sort: 'name' }).map((r) => r.id), [2, 5, 3, 4, 1]);
});

test('filterAndSortRepos does not mutate the input array', () => {
  const input = [...SAMPLE];
  const snapshot = input.map((r) => r.id);
  filterAndSortRepos(input, { sort: 'name', type: 'fork' });
  assert.deepEqual(input.map((r) => r.id), snapshot);
});

test('filterAndSortRepos filters by type chips', () => {
  assert.deepEqual(filterAndSortRepos(SAMPLE, { type: 'original', sort: 'name' }).map((r) => r.id), [2, 5, 4, 1]);
  assert.deepEqual(filterAndSortRepos(SAMPLE, { type: 'fork' }).map((r) => r.id), [3]);
  assert.deepEqual(filterAndSortRepos(SAMPLE, { type: 'archived', sort: 'name' }).map((r) => r.id), [5, 3]);
});

test('filterAndSortRepos filters by language and handles repos without a language', () => {
  assert.deepEqual(filterAndSortRepos(SAMPLE, { language: 'kotlin', sort: 'name' }).map((r) => r.id), [3, 1]);
  assert.deepEqual(filterAndSortRepos(SAMPLE, { language: 'HTML' }).map((r) => r.id), [2]);
  assert.deepEqual(filterAndSortRepos(SAMPLE, { language: NO_LANGUAGE }).map((r) => r.id), [4]);
  assert.deepEqual(filterAndSortRepos(SAMPLE, { language: 'Cobol' }), []);
});

test('filterAndSortRepos matches every search term against name and description', () => {
  assert.deepEqual(filterAndSortRepos(SAMPLE, { query: 'AUTOMOTIVE' }).map((r) => r.id), [1]);
  assert.deepEqual(filterAndSortRepos(SAMPLE, { query: 'android launcher' }), []);
  assert.deepEqual(filterAndSortRepos(SAMPLE, { query: 'automotive launcher' }).map((r) => r.id), [1]);
  assert.deepEqual(filterAndSortRepos(SAMPLE, { query: 'history archived', type: 'archived' }).map((r) => r.id), [5]);
  assert.deepEqual(filterAndSortRepos(SAMPLE, { query: '   ' }).length, 5);
});

test('filterAndSortRepos combines filters', () => {
  const result = filterAndSortRepos(SAMPLE, { query: 'experiment', language: 'Kotlin', type: 'fork', sort: 'name' });
  assert.deepEqual(result.map((r) => r.id), [3]);
});

test('filterAndSortRepos tolerates non-array input', () => {
  assert.deepEqual(filterAndSortRepos(null, {}), []);
  assert.deepEqual(filterAndSortRepos(undefined, { query: 'x' }), []);
});

/* ------------------------------------------------------ language options */

test('getLanguageOptions counts languages and puts "No language" last', () => {
  const options = getLanguageOptions(SAMPLE);
  assert.deepEqual(options, [
    { value: 'Kotlin', count: 2 },
    { value: 'HTML', count: 1 },
    { value: 'Java', count: 1 },
    { value: NO_LANGUAGE, count: 1 },
  ]);
  assert.deepEqual(getLanguageOptions([]), []);
  assert.deepEqual(getLanguageOptions(null), []);
});

/* ------------------------------------------------------------ formatting */

test('formatCount formats small and large numbers', () => {
  assert.equal(formatCount(0), '0');
  assert.equal(formatCount(-3), '0');
  assert.equal(formatCount('abc'), '0');
  assert.equal(formatCount(7), '7');
  assert.equal(formatCount(1234), '1.2K');
  assert.equal(formatCount(2_500_000), '2.5M');
});

test('formatUpdatedDate returns a stable UTC date or Unknown', () => {
  assert.equal(formatUpdatedDate('2026-12-21T07:35:14Z'), 'Dec 21, 2026');
  assert.equal(formatUpdatedDate(''), 'Unknown');
  assert.equal(formatUpdatedDate('not a date'), 'Unknown');
});

test('formatRelativeTime and formatSyncAge describe recent activity', () => {
  const now = Date.parse('2026-12-21T12:00:00Z');
  assert.equal(formatRelativeTime('2026-12-21T11:59:40Z', now), 'just now');
  assert.equal(formatRelativeTime('2026-12-21T11:30:00Z', now), '30 min ago');
  assert.equal(formatRelativeTime('2026-12-21T11:00:00Z', now), '1 hour ago');
  assert.equal(formatRelativeTime('2026-12-21T09:00:00Z', now), '3 hours ago');
  assert.equal(formatRelativeTime('2026-12-20T12:00:00Z', now), '1 day ago');
  assert.equal(formatRelativeTime('2026-11-16T12:00:00Z', now), '1 month ago');
  assert.equal(formatRelativeTime('2024-12-21T12:00:00Z', now), '2 years ago');
  assert.equal(formatRelativeTime('garbage', now), '');
  assert.equal(formatSyncAge(now - 20_000, now), 'just now');
  assert.equal(formatSyncAge(now - 5 * 60_000, now), '5 min ago');
  assert.equal(formatSyncAge(now - 2 * 3_600_000, now), '2 hours ago');
  assert.equal(formatSyncAge(now - 3 * 86_400_000, now), '3 days ago');
});

test('formatResetTime formats a valid timestamp and tolerates bad input', () => {
  // Build timestamps in local time so the same-day / next-day branches are deterministic in any timezone.
  const now = new Date(2026, 11, 21, 12, 0, 0).getTime();
  const reset = new Date(2026, 11, 21, 12, 42, 0).getTime();
  const formatted = formatResetTime(reset, now);
  assert.ok(formatted.length > 0);
  assert.match(formatted, /12:42/);
  assert.equal(formatResetTime('nope', now), '');
  const lateNight = new Date(2026, 11, 21, 23, 59, 0).getTime();
  const nextDayReset = new Date(2026, 11, 22, 0, 30, 0).getTime();
  assert.match(formatResetTime(nextDayReset, lateNight), /Dec 22/);
});

test('describeRepoError maps every error type to helpful copy', () => {
  const now = Date.parse('2026-12-21T12:00:00Z');
  const rateLimited = new GitHubApiError('rate', { type: 'rate-limit', resetAt: now + 600_000 });
  assert.match(describeRepoError(rateLimited, now), /rate limit was reached.*resets at/i);
  const rateLimitedPast = new GitHubApiError('rate', { type: 'rate-limit', resetAt: now - 600_000 });
  assert.match(describeRepoError(rateLimitedPast, now), /try again in a few minutes/i);
  assert.match(describeRepoError(new GitHubApiError('x', { type: 'network' }), now), /couldn't reach the github api/i);
  assert.match(describeRepoError(new GitHubApiError('x', { type: 'http', status: 404 }), now), /could not be found/i);
  const page2 = new GitHubApiError('x', { type: 'http', status: 502, page: 2 });
  assert.match(describeRepoError(page2, now), /HTTP 502\).*page 2.*No partial results/i);
  assert.match(describeRepoError(new GitHubApiError('x', { type: 'parse' }), now), /unexpected response/i);
  assert.match(describeRepoError(new GitHubApiError('x', { type: 'pagination' }), now), /more pages than expected/i);
  assert.match(describeRepoError(new GitHubApiError('x', { type: 'aborted' }), now), /cancelled/i);
  assert.match(describeRepoError(null, now), /something went wrong/i);
});

test('getLanguageColor returns known GitHub colours and a fallback', () => {
  assert.equal(getLanguageColor('Kotlin'), '#A97BFF');
  assert.equal(getLanguageColor('HTML'), '#E34C26');
  assert.equal(getLanguageColor('UnknownLang'), '#8B98B3');
  assert.equal(getLanguageColor(null), '#8B98B3');
});
