export const themeKey = 'growiz-theme';

export function isThemeChoice(value) {
  return value === 'light' || value === 'dark' || value === 'system';
}

export function themeCookie(choice, secure = true) {
  return `growiz-theme=${isThemeChoice(choice) ? choice : 'system'}; Path=/; Max-Age=31536000; SameSite=Lax${secure ? '; Secure' : ''}`;
}

function initializeTheme() {
  const key = 'growiz-theme';
  const valid = value => ['light', 'dark', 'system'].includes(value);
  const media = matchMedia('(prefers-color-scheme: dark)');
  const fromCookie = () => document.cookie.match(/(?:^|;\s*)growiz-theme=(light|dark|system)(?:;|$)/)?.[1];
  let stored;
  try { stored = localStorage.getItem(key); } catch {}
  let choice = fromCookie() || (valid(stored) ? stored : 'system');
  const apply = () => {
    const root = document.documentElement;
    const dark = choice === 'dark' || (choice === 'system' && media.matches);
    root.classList.toggle('dark', dark);
    root.classList.toggle('light', !dark);
    root.dataset.theme = dark ? 'dark' : 'light';
    root.dataset.themePreference = choice;
    window.dispatchEvent(new Event('growiz:theme'));
  };
  window.GROWIZ_SET_THEME = next => {
    if (!valid(next)) return;
    choice = next;
    try { localStorage.setItem(key, next); } catch {}
    document.cookie = `${key}=${next}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`;
    apply();
  };
  media.addEventListener('change', () => { if (choice === 'system') apply(); });
  window.addEventListener('storage', event => {
    if (event.key !== key) return;
    choice = fromCookie() || (valid(event.newValue) ? event.newValue : 'system');
    apply();
  });
  apply();
}

export const themeBootstrap = `(${initializeTheme.toString()})();`;
