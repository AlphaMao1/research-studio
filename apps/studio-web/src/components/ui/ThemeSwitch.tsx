import { useEffect, useState } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';

type SchemePreference = 'system' | 'light' | 'dark';

function readStoredScheme(): SchemePreference {
  try {
    const val = localStorage.getItem('color-scheme');
    if (val === 'light' || val === 'dark') return val;
  } catch {}
  return 'system';
}

function applySchemeMeta(pref: SchemePreference) {
  const meta = document.querySelector('meta[name="color-scheme"]');
  const content = pref === 'system' ? 'light dark' : pref;
  if (meta) meta.setAttribute('content', content);
  try {
    if (pref === 'system') {
      localStorage.removeItem('color-scheme');
    } else {
      localStorage.setItem('color-scheme', pref);
    }
  } catch {}
  window.dispatchEvent(new CustomEvent('studio:scheme-change', { detail: content }));
}

export function ThemeSwitch() {
  const [scheme, setScheme] = useState<SchemePreference>(readStoredScheme);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'color-scheme') {
        const next = readStoredScheme();
        setScheme(next);
        const meta = document.querySelector('meta[name="color-scheme"]');
        if (meta) meta.setAttribute('content', next === 'system' ? 'light dark' : next);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const choose = (next: SchemePreference) => {
    setScheme(next);
    applySchemeMeta(next);
  };

  return (
    <div
      role="group"
      aria-label="界面主题配色"
      className="inline-flex items-center gap-0.5 rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-0.5"
    >
      {(
        [
          { id: 'system', label: '跟随系统', Icon: Monitor },
          { id: 'light', label: '纸感浅色', Icon: Sun },
          { id: 'dark', label: '石墨深色', Icon: Moon },
        ] as const
      ).map(({ id, label, Icon }) => {
        const active = scheme === id;
        return (
          <button
            key={id}
            type="button"
            title={label}
            aria-label={label}
            aria-pressed={active}
            onClick={() => choose(id)}
            className={`rounded-[5px] p-1.5 transition-colors ${
              active
                ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-xs'
                : 'text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}
