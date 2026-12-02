export type ThemeMode = 'light' | 'dark';
export type DepthMode = 'standard' | 'thorough';

const THEME_KEY = 'nursemate_pref_theme';
const DEPTH_KEY = 'nursemate_pref_depth';
const ONBOARDING_KEY = 'nursemate_pref_onboarding_done';

export function getStoredTheme(): ThemeMode {
  try {
    const val = localStorage.getItem(THEME_KEY);
    if (val === 'dark' || val === 'light') return val;
  } catch {
    // abaikan
  }
  return 'light';
}

export function applyTheme(mode: ThemeMode) {
  const root = document.documentElement;
  if (mode === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
  try {
    localStorage.setItem(THEME_KEY, mode);
  } catch {
    // abaikan
  }
}

export function getStoredDepthMode(): DepthMode {
  try {
    const val = localStorage.getItem(DEPTH_KEY);
    if (val === 'thorough' || val === 'standard') return val;
  } catch {
    // abaikan
  }
  return 'standard';
}

export function setStoredDepthMode(mode: DepthMode) {
  try {
    localStorage.setItem(DEPTH_KEY, mode);
  } catch {
    // abaikan
  }
}

export function isOnboardingDismissed(): boolean {
  try {
    return localStorage.getItem(ONBOARDING_KEY) === '1';
  } catch {
    return false;
  }
}

export function dismissOnboarding() {
  try {
    localStorage.setItem(ONBOARDING_KEY, '1');
  } catch {
    // abaikan
  }
}
