/**
 * repos.js
 * DOM controller for the public GitHub repository explorer.
 * All network, cache, filtering and sorting logic lives in repo-core.js.
 */
import {
  NO_LANGUAGE,
  fetchAllRepos,
  readRepoCache,
  writeRepoCache,
  filterAndSortRepos,
  getLanguageOptions,
  describeRepoError,
  formatCount,
  formatUpdatedDate,
  formatRelativeTime,
  formatSyncAge,
  getLanguageColor,
} from './repo-core.js';

const root = document.querySelector('[data-repo-explorer]');
if (root) initRepoExplorer(root);

function initRepoExplorer(rootEl) {
  const $ = (selector) => rootEl.querySelector(selector);
  const els = {
    search: $('[data-repo-search]'),
    clear: $('[data-repo-clear]'),
    language: $('[data-repo-language]'),
    sort: $('[data-repo-sort]'),
    refresh: $('[data-repo-refresh]'),
    typeButtons: Array.from(rootEl.querySelectorAll('[data-repo-type]')),
    status: $('[data-repo-status]'),
    notice: $('[data-repo-notice]'),
    grid: $('[data-repo-grid]'),
    state: $('[data-repo-state]'),
    source: $('[data-repo-source]'),
    cardTpl: document.getElementById('repo-card-template'),
    skeletonTpl: document.getElementById('repo-skeleton-template'),
    errorTpl: document.getElementById('repo-error-template'),
    emptyTpl: document.getElementById('repo-empty-template'),
  };

  if (!els.grid || !els.cardTpl || !els.skeletonTpl || !els.errorTpl || !els.emptyTpl) return;

  const state = {
    repos: [],
    fetchedAt: null,
    fromCache: false,
    stale: false,
    loading: false,
    error: null,
    filters: { query: '', language: 'all', type: 'all', sort: 'updated' },
  };

  function getStorage() {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  }

  function setType(type) {
    state.filters.type = type;
    for (const button of els.typeButtons) {
      const active = button.dataset.repoType === type;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    applyFilters();
  }

  function updateClearButton() {
    if (els.clear) els.clear.hidden = !state.filters.query;
  }

  function applyFilters() {
    updateClearButton();
    if (state.repos.length > 0) renderResults();
  }

  function resetFilters() {
    state.filters.query = '';
    state.filters.language = 'all';
    state.filters.type = 'all';
    if (els.search) els.search.value = '';
    if (els.language) els.language.value = 'all';
    for (const button of els.typeButtons) {
      const active = button.dataset.repoType === 'all';
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    applyFilters();
    if (els.search) els.search.focus();
  }

  function setRefreshBusy(busy) {
    if (!els.refresh) return;
    els.refresh.disabled = busy;
    els.refresh.classList.toggle('is-busy', busy);
    els.refresh.setAttribute('aria-busy', busy ? 'true' : 'false');
  }

  function showLoadingState() {
    els.state.hidden = true;
    els.state.replaceChildren();
    els.notice.hidden = true;
    els.notice.replaceChildren();
    els.grid.hidden = false;
    els.grid.setAttribute('aria-busy', 'true');
    els.grid.replaceChildren();
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < 6; i += 1) fragment.appendChild(els.skeletonTpl.content.cloneNode(true));
    els.grid.appendChild(fragment);
    els.status.textContent = 'Loading public repositories from GitHub…';
  }

  function showState(kind, overrides = {}) {
    const template = kind === 'empty' ? els.emptyTpl : els.errorTpl;
    const node = template.content.cloneNode(true);
    const heading = node.querySelector('h3');
    const text = node.querySelector('p');
    if (overrides.title && heading) heading.textContent = overrides.title;
    if (overrides.message && text) text.textContent = overrides.message;
    if (overrides.hideAction) node.querySelector('[data-repo-clear-filters]')?.remove();
    els.state.replaceChildren(node);
    els.state.hidden = false;
  }

  function showErrorState(error) {
    els.grid.hidden = true;
    els.grid.replaceChildren();
    els.notice.hidden = true;
    els.notice.replaceChildren();
    const node = els.errorTpl.content.cloneNode(true);
    const message = node.querySelector('[data-error-message]');
    if (message) message.textContent = describeRepoError(error);
    els.state.replaceChildren(node);
    els.state.hidden = false;
    els.status.textContent = 'Repositories could not be loaded.';
    els.source.textContent = 'Public data from the GitHub REST API. Nothing was loaded, so no repository list is shown.';
  }

  function showNotice(error) {
    els.notice.hidden = false;
    els.notice.replaceChildren();
    const text = document.createElement('p');
    text.textContent = `Refresh failed: ${describeRepoError(error)} Showing the cached copy instead.`;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn--ghost btn--sm';
    button.dataset.repoRetry = '';
    button.textContent = 'Retry';
    els.notice.append(text, button);
  }

  function renderLanguageOptions() {
    if (!els.language) return;
    const options = getLanguageOptions(state.repos);
    const current = state.filters.language;
    els.language.replaceChildren();
    const allOption = document.createElement('option');
    allOption.value = 'all';
    allOption.textContent = 'All languages';
    els.language.appendChild(allOption);
    for (const option of options) {
      const el = document.createElement('option');
      el.value = option.value;
      const label = option.value === NO_LANGUAGE ? 'No language' : option.value;
      el.textContent = `${label} (${option.count})`;
      els.language.appendChild(el);
    }
    const stillExists = current === 'all' || options.some((option) => option.value === current);
    if (!stillExists) state.filters.language = 'all';
    els.language.value = state.filters.language;
  }

  function buildRepoCard(repo, now) {
    const node = els.cardTpl.content.firstElementChild.cloneNode(true);
    const q = (selector) => node.querySelector(selector);

    node.dataset.repo = repo.name;
    q('[data-repo-name]').textContent = repo.name;
    q('[data-repo-link]').href = repo.html_url;

    q('[data-repo-original]').hidden = repo.fork;
    q('[data-repo-fork-badge]').hidden = !repo.fork;
    q('[data-repo-archived-badge]').hidden = !repo.archived;
    node.classList.toggle('is-archived', repo.archived);
    node.classList.toggle('is-fork', repo.fork);

    if (repo.fork) {
      const from = q('[data-repo-fork-from]');
      from.hidden = false;
      from.textContent = repo.parent && repo.parent.full_name ? `Forked from ${repo.parent.full_name}` : 'Forked repository';
    }

    const desc = q('[data-repo-desc]');
    if (repo.description) {
      desc.textContent = repo.description;
    } else {
      desc.textContent = 'No description provided.';
      desc.classList.add('is-muted');
    }

    const langWrap = q('[data-repo-lang-wrap]');
    q('[data-repo-lang]').textContent = repo.language || 'No language detected';
    if (!repo.language) langWrap.classList.add('is-muted');
    q('[data-repo-lang-dot]').style.backgroundColor = getLanguageColor(repo.language);

    q('[data-repo-stars]').textContent = formatCount(repo.stargazers_count);
    q('[data-repo-forks]').textContent = formatCount(repo.forks_count);

    const updated = q('[data-repo-updated]');
    if (repo.updated_at) {
      updated.textContent = formatUpdatedDate(repo.updated_at);
      updated.dateTime = repo.updated_at;
      updated.title = `Last updated ${formatRelativeTime(repo.updated_at, now)}`;
    } else {
      updated.textContent = 'Unknown';
    }

    q('[data-repo-archived-note]').hidden = !repo.archived;
    return node;
  }

  function updateStatus(visibleCount, totalCount, now) {
    const total = totalCount;
    const base = total === 0
      ? 'No public repositories'
      : `Showing ${visibleCount} of ${total} public ${total === 1 ? 'repository' : 'repositories'}`;
    let suffix;
    if (state.error && state.repos.length > 0) {
      suffix = `cached copy from ${formatSyncAge(state.fetchedAt, now)} — refresh failed`;
    } else if (state.fromCache) {
      suffix = `cached copy from ${formatSyncAge(state.fetchedAt, now)}`;
    } else {
      suffix = `synced with GitHub ${formatSyncAge(state.fetchedAt, now)}`;
    }
    els.status.textContent = `${base} · ${suffix}`;
  }

  function updateSourceNote(now = Date.now()) {
    if (!state.fetchedAt) return;
    const age = formatSyncAge(state.fetchedAt, now);
    let summary;
    if (state.stale) summary = 'Showing cached results because the last refresh failed.';
    else if (state.fromCache) summary = `Serving the cached copy from ${age}.`;
    else summary = `Synced with GitHub ${age}.`;
    els.source.textContent = `Public data from the GitHub REST API. ${summary} Cached locally for 10 minutes — no account or token required.`;
  }

  function renderResults() {
    const now = Date.now();
    const all = state.repos;
    const visible = filterAndSortRepos(all, state.filters);

    els.grid.replaceChildren();
    els.state.replaceChildren();
    els.state.hidden = true;

    if (all.length === 0) {
      els.grid.hidden = true;
      showState('empty', {
        title: 'No public repositories yet',
        message: 'This GitHub account has no public repositories right now. Check back later or visit the GitHub profile directly.',
        hideAction: true,
      });
    } else if (visible.length === 0) {
      els.grid.hidden = true;
      showState('empty');
    } else {
      els.grid.hidden = false;
      const fragment = document.createDocumentFragment();
      for (const repo of visible) fragment.appendChild(buildRepoCard(repo, now));
      els.grid.appendChild(fragment);
    }

    updateStatus(visible.length, all.length, now);
    updateSourceNote(now);
    updateClearButton();
  }

  async function load({ force = false } = {}) {
    if (state.loading) return;
    const now = Date.now();
    const cached = force ? null : readRepoCache(getStorage(), now);

    if (cached) {
      state.repos = cached.repos;
      state.fetchedAt = cached.fetchedAt;
      state.fromCache = true;
      state.stale = cached.stale;
      state.error = null;
      renderLanguageOptions();
      renderResults();
      if (!cached.stale) {
        rootEl.dataset.state = 'ready';
        els.grid.setAttribute('aria-busy', 'false');
        return;
      }
    }

    state.loading = true;
    rootEl.dataset.state = 'loading';
    setRefreshBusy(true);

    if (state.repos.length === 0) {
      showLoadingState();
    } else {
      els.grid.setAttribute('aria-busy', 'true');
      els.status.textContent = 'Refreshing repositories from GitHub…';
    }

    try {
      const result = await fetchAllRepos();
      state.loading = false;
      state.repos = result.repos;
      state.fetchedAt = Date.now();
      state.fromCache = false;
      state.stale = false;
      state.error = null;
      writeRepoCache(getStorage(), result.repos, state.fetchedAt);
      rootEl.dataset.state = 'ready';
      renderLanguageOptions();
      renderResults();
      els.notice.hidden = true;
      els.notice.replaceChildren();
    } catch (error) {
      state.loading = false;
      state.error = error;
      if (state.repos.length > 0) {
        state.stale = true;
        rootEl.dataset.state = 'stale';
        renderLanguageOptions();
        renderResults();
        showNotice(error);
      } else {
        rootEl.dataset.state = 'error';
        showErrorState(error);
      }
    } finally {
      state.loading = false;
      setRefreshBusy(false);
      els.grid.setAttribute('aria-busy', 'false');
    }
  }

  /* ------------------------------------------------------------- events */

  if (els.search) {
    els.search.addEventListener('input', () => {
      state.filters.query = els.search.value;
      applyFilters();
    });
  }

  if (els.clear) {
    els.clear.addEventListener('click', () => {
      if (!els.search) return;
      els.search.value = '';
      state.filters.query = '';
      applyFilters();
      els.search.focus();
    });
  }

  if (els.language) {
    els.language.addEventListener('change', () => {
      state.filters.language = els.language.value;
      applyFilters();
    });
  }

  if (els.sort) {
    els.sort.addEventListener('change', () => {
      state.filters.sort = els.sort.value;
      applyFilters();
    });
  }

  if (els.refresh) {
    els.refresh.addEventListener('click', () => {
      load({ force: true });
    });
  }

  rootEl.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    if (target.closest('[data-repo-retry]')) {
      load({ force: true });
      return;
    }
    if (target.closest('[data-repo-clear-filters]')) {
      resetFilters();
      return;
    }
    const typeButton = target.closest('[data-repo-type]');
    if (typeButton && rootEl.contains(typeButton)) {
      setType(typeButton.dataset.repoType || 'all');
    }
  });

  /* ------------------------------------------------------------- start */

  updateClearButton();

  let started = false;
  const start = () => {
    if (started) return;
    started = true;
    load({ force: false });
  };

  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        start();
      }
    }, { rootMargin: '320px 0px' });
    observer.observe(rootEl);
  } else {
    start();
  }
}
