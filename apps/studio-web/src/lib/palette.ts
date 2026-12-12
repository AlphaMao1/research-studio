import { useSyncExternalStore } from 'react';

export type StudioPalette = 'limestone' | 'graphite' | 'amber';

export const PALETTE_STORAGE_KEY = 'research-studio-palette';
const PALETTE_EVENT = 'studio:palette-change';

function parsePalette(raw: string | null | undefined): StudioPalette {
  if (raw === 'graphite' || raw === 'amber') return raw;
  return 'limestone';
}

function readStoredPalette(): StudioPalette {
  if (typeof window === 'undefined') return 'limestone';
  try {
    return parsePalette(window.localStorage.getItem(PALETTE_STORAGE_KEY));
  } catch {
    return 'limestone';
  }
}

export function applyPalette(palette: StudioPalette, persist = true): void {
  if (typeof document === 'undefined') return;
  if (palette === 'graphite' || palette === 'amber') {
    document.documentElement.dataset.palette = palette;
  } else {
    delete document.documentElement.dataset.palette;
  }
  if (persist) {
    try {
      window.localStorage.setItem(PALETTE_STORAGE_KEY, palette);
    } catch {
      // Ignore restricted storage environments.
    }
  }
  window.dispatchEvent(new CustomEvent(PALETTE_EVENT, { detail: palette }));
  window.dispatchEvent(new CustomEvent('studio:scheme-change', { detail: palette }));
}

export function initStudioPalette(): void {
  applyPalette(readStoredPalette(), false);
}

function subscribePalette(cb: () => void): () => void {
  window.addEventListener(PALETTE_EVENT, cb);
  window.addEventListener('storage', cb);
  return () => {
    window.removeEventListener(PALETTE_EVENT, cb);
    window.removeEventListener('storage', cb);
  };
}

function getPaletteSnapshot(): StudioPalette {
  if (typeof document === 'undefined') return 'limestone';
  return parsePalette(document.documentElement.dataset.palette);
}

export function useStudioPalette(): [StudioPalette, (next: StudioPalette) => void] {
  const palette = useSyncExternalStore<StudioPalette>(
    subscribePalette,
    getPaletteSnapshot,
    () => 'limestone',
  );
  return [palette, (next) => applyPalette(next, true)];
}
