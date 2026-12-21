/**
 * main.js
 * Progressive enhancement for the portfolio: theme switch, navigation,
 * scroll progress, scrollspy, reveal-on-scroll and the hero spotlight.
 * The page is fully readable without JavaScript.
 */
(function initPortfolio() {
  const doc = document.documentElement;
  const THEME_KEY = 'lg-theme';
  const MOBILE_BREAKPOINT = 960;
  const reduceMotionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const prefersReducedMotion = () => Boolean(reduceMotionQuery && reduceMotionQuery.matches);

  /* ------------------------------------------------------------- theme */

  const themeToggle = document.querySelector('[data-theme-toggle]');
  const themeMeta = document.querySelector('meta[name="theme-color"]');

  function currentTheme() {
    return doc.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  }

  function applyTheme(theme, persist = true) {
    const next = theme === 'light' ? 'light' : 'dark';
    doc.setAttribute('data-theme', next);
    if (persist) {
      try {
        localStorage.setItem(THEME_KEY, next);
      } catch {
        /* storage unavailable: theme still applies for this page view */
      }
    }
    if (themeToggle) {
      const target = next === 'dark' ? 'light' : 'dark';
      const label = `Switch to ${target} theme`;
      themeToggle.setAttribute('aria-label', label);
      themeToggle.setAttribute('title', label);
    }
    if (themeMeta) themeMeta.setAttribute('content', next === 'light' ? '#eef2f9' : '#04070f');
  }

  if (themeToggle) {
    themeToggle.addEventListener('click', () => {
      applyTheme(currentTheme() === 'dark' ? 'light' : 'dark');
    });
  }
  applyTheme(currentTheme(), false);

  /* ------------------------------------------------------ header & menu */

  const header = document.querySelector('[data-header]');
  const menuToggle = document.querySelector('[data-menu-toggle]');
  const mobileMenu = document.querySelector('[data-mobile-menu]');
  const headerGithub = header ? header.querySelector('.header__github') : null;

  function menuIsOpen() {
    return Boolean(menuToggle && menuToggle.getAttribute('aria-expanded') === 'true');
  }

  function setMenu(open, { returnFocus = false } = {}) {
    if (!menuToggle || !mobileMenu) return;
    menuToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    menuToggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    menuToggle.classList.toggle('is-active', open);
    mobileMenu.hidden = !open;
    document.body.classList.toggle('menu-open', open);
    if (header) header.classList.toggle('menu-open', open);
    if (open) {
      const first = mobileMenu.querySelector('a[href], button');
      if (first) first.focus({ preventScroll: true });
    } else if (returnFocus) {
      menuToggle.focus({ preventScroll: true });
    }
  }

  if (menuToggle && mobileMenu) {
    menuToggle.addEventListener('click', () => {
      setMenu(!menuIsOpen(), { returnFocus: menuIsOpen() });
    });

    mobileMenu.querySelectorAll('[data-mobile-link]').forEach((link) => {
      link.addEventListener('click', () => setMenu(false));
    });

    document.addEventListener('click', (event) => {
      if (!menuIsOpen()) return;
      if (header && event.target instanceof Node && !header.contains(event.target)) setMenu(false);
    });

    window.addEventListener('resize', () => {
      if (window.innerWidth > MOBILE_BREAKPOINT && menuIsOpen()) setMenu(false);
    });
  }

  document.addEventListener('keydown', (event) => {
    if (!menuIsOpen()) return;
    if (event.key === 'Escape') {
      setMenu(false, { returnFocus: true });
      return;
    }
    if (event.key !== 'Tab') return;
    const focusable = [themeToggle, headerGithub, menuToggle, ...(mobileMenu ? mobileMenu.querySelectorAll('a[href], button') : [])]
      .filter((el) => el && !el.hidden && !el.closest('[hidden]') && window.getComputedStyle(el).display !== 'none');
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  /* -------------------------------------------- scroll progress & spy */

  const progressBar = document.querySelector('[data-scroll-progress]');
  const navLinks = Array.from(document.querySelectorAll('[data-nav-link]'));
  const navSections = navLinks
    .map((link) => {
      const href = link.getAttribute('href') || '';
      return href.startsWith('#') ? document.getElementById(href.slice(1)) : null;
    })
    .filter(Boolean);

  function updateActiveNav() {
    if (!navSections.length) return;
    const y = window.scrollY || window.pageYOffset || 0;
    const marker = y + window.innerHeight * 0.32;
    let currentId = navSections[0].id;
    for (const section of navSections) {
      const top = section.getBoundingClientRect().top + y;
      if (top <= marker) currentId = section.id;
    }
    const atBottom = window.innerHeight + y >= doc.scrollHeight - 4;
    if (atBottom) currentId = navSections[navSections.length - 1].id;
    for (const link of navLinks) {
      if (link.getAttribute('href') === `#${currentId}`) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
  }

  let scrollTicking = false;
  function onScroll() {
    if (scrollTicking) return;
    scrollTicking = true;
    window.requestAnimationFrame(() => {
      const y = window.scrollY || window.pageYOffset || 0;
      if (header) header.classList.toggle('is-scrolled', y > 12);
      if (progressBar) {
        const max = doc.scrollHeight - window.innerHeight;
        const ratio = max > 0 ? Math.min(1, Math.max(0, y / max)) : 0;
        progressBar.style.transform = `scaleX(${ratio})`;
      }
      updateActiveNav();
      scrollTicking = false;
    });
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);
  onScroll();

  /* -------------------------------------------------- reveal on scroll */

  const revealEls = Array.from(document.querySelectorAll('[data-reveal]'));
  let revealObserver = null;

  function revealAll() {
    revealEls.forEach((el) => el.classList.add('is-revealed'));
    if (revealObserver) {
      revealObserver.disconnect();
      revealObserver = null;
    }
    doc.classList.remove('reveal-ready');
  }

  if (revealEls.length) {
    if (prefersReducedMotion() || !('IntersectionObserver' in window)) {
      revealAll();
    } else {
      doc.classList.add('reveal-ready');
      revealObserver = new IntersectionObserver((entries, observer) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('is-revealed');
          observer.unobserve(entry.target);
        });
      }, { threshold: 0.12, rootMargin: '0px 0px -7% 0px' });
      revealEls.forEach((el) => revealObserver.observe(el));
      // Anything already inside the first viewport should reveal immediately.
      window.requestAnimationFrame(() => {
        revealEls.forEach((el) => {
          const rect = el.getBoundingClientRect();
          if (rect.top < window.innerHeight * 0.96) el.classList.add('is-revealed');
        });
      });
    }

    if (reduceMotionQuery && typeof reduceMotionQuery.addEventListener === 'function') {
      reduceMotionQuery.addEventListener('change', (event) => {
        if (event.matches) revealAll();
      });
    }
  }

  /* ---------------------------------------------------- hero spotlight */

  const hero = document.querySelector('.hero');
  const finePointer = window.matchMedia ? window.matchMedia('(pointer: fine)').matches : false;
  if (hero && finePointer && !prefersReducedMotion()) {
    let pointerFrame = 0;
    hero.addEventListener('pointermove', (event) => {
      if (pointerFrame) return;
      pointerFrame = window.requestAnimationFrame(() => {
        const rect = hero.getBoundingClientRect();
        const x = ((event.clientX - rect.left) / Math.max(1, rect.width)) * 100;
        const y = ((event.clientY - rect.top) / Math.max(1, rect.height)) * 100;
        hero.style.setProperty('--mx', `${x.toFixed(1)}%`);
        hero.style.setProperty('--my', `${y.toFixed(1)}%`);
        pointerFrame = 0;
      });
    }, { passive: true });
  }

  /* -------------------------------------------------------- footer year */

  const year = String(new Date().getFullYear());
  document.querySelectorAll('[data-year]').forEach((el) => {
    el.textContent = year;
  });
})();
