export type DensityMode = 'compact' | 'comfortable';

export const DENSITY_STORAGE_KEY = 'quantaxis.density';

export function readDensityPreference(): DensityMode {
  if (typeof window === 'undefined') return 'compact';
  try {
    const raw = window.localStorage.getItem(DENSITY_STORAGE_KEY);
    if (raw === 'compact' || raw === 'comfortable') return raw;
  } catch {
    // Ignore storage access errors in restricted iframes.
  }
  return 'compact';
}

export function applyDensityPreference(mode: DensityMode): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.density = mode;
}

export function saveDensityPreference(mode: DensityMode): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(DENSITY_STORAGE_KEY, mode);
    } catch {
      // Ignore storage access errors.
    }
  }
  applyDensityPreference(mode);
}
