export type ThemePreference = 'light' | 'dark' | 'system';

export const THEME_STORAGE_KEY = 'niftydesk.theme';

export function resolveEffectiveTheme(
  preference: ThemePreference,
  prefersDark: boolean
): 'light' | 'dark' {
  if (preference === 'system') return prefersDark ? 'dark' : 'light';
  return preference;
}

export function readThemePreference(): ThemePreference {
  if (typeof window === 'undefined') return 'light';
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
  } catch {
    // Ignore storage access errors in restricted iframes.
  }
  return 'light';
}

export function applyThemePreference(preference: ThemePreference): 'light' | 'dark' {
  if (typeof window === 'undefined') return preference === 'dark' ? 'dark' : 'light';
  const prefersDark =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  const effective = resolveEffectiveTheme(preference, prefersDark);
  const root = document.documentElement;
  root.classList.toggle('dark', effective === 'dark');
  root.style.colorScheme = effective;
  return effective;
}

export function saveThemePreference(preference: ThemePreference): 'light' | 'dark' {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, preference);
    } catch {
      // Ignore storage access errors.
    }
  }
  return applyThemePreference(preference);
}
