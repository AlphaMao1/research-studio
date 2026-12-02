import { useEffect, useState, type KeyboardEvent } from 'react';
import { RiAddLine, RiSubtractLine } from '@remixicon/react';
import { useI18n } from '../../lib/i18n';

interface NumberInputFieldProps {
  ariaLabel: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (next: number) => void;
}

function formatDisplay(num: number): string {
  if (!Number.isFinite(num)) return '';
  return Number(num.toFixed(4)).toString();
}

function clamp(num: number, min?: number, max?: number): number {
  let out = num;
  if (min !== undefined && Number.isFinite(min)) out = Math.max(min, out);
  if (max !== undefined && Number.isFinite(max)) out = Math.min(max, out);
  return out;
}

function roundStep(num: number, step: number): number {
  const decimals = (String(step).split('.')[1] ?? '').length;
  return Number(num.toFixed(Math.max(decimals, 4)));
}

/**
 * Compact precision numeric stepper that preserves exact decimal values (e.g. 10.2 with step 0.5)
 * without silently snapping displayed values to the step grid.
 */
export function NumberInputField({
  ariaLabel,
  value,
  min,
  max,
  step = 1,
  onChange,
}: NumberInputFieldProps) {
  const { tr } = useI18n();
  const [draft, setDraft] = useState(() => formatDisplay(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(formatDisplay(value));
    }
  }, [value, focused]);

  const commitText = (raw: string) => {
    const parsed = Number(raw.trim());
    if (!raw.trim() || !Number.isFinite(parsed)) {
      setDraft(formatDisplay(value));
      return;
    }
    const next = clamp(parsed, min, max);
    setDraft(formatDisplay(next));
    if (next !== value) onChange(next);
  };

  const nudge = (direction: -1 | 1) => {
    const base = Number.isFinite(value) ? value : 0;
    const next = clamp(roundStep(base + direction * step, step), min, max);
    setDraft(formatDisplay(next));
    if (next !== value) onChange(next);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const native = e.nativeEvent as globalThis.KeyboardEvent & { keyCode?: number };
    if (e.key === 'Enter') {
      if (native.isComposing || native.keyCode === 229) return;
      e.preventDefault();
      commitText(draft);
      e.currentTarget.blur();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      nudge(1);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      nudge(-1);
    } else if (e.key === 'Escape') {
      setDraft(formatDisplay(value));
      e.currentTarget.blur();
    }
  };

  const atMin = min !== undefined && value <= min;
  const atMax = max !== undefined && value >= max;

  return (
    <div className="inline-flex h-7 shrink-0 items-center overflow-hidden rounded-lg border border-border-button-default bg-background-primary-default shadow-2xs transition-[border-color,box-shadow] focus-within:border-accent-500 focus-within:ring-2 focus-within:ring-border-focus-ring/20">
      <button
        type="button"
        aria-label={tr(`减小 ${ariaLabel}`, `Decrease ${ariaLabel}`)}
        disabled={atMin}
        onClick={() => nudge(-1)}
        className="flex h-full w-6 cursor-pointer items-center justify-center text-foreground-icon-secondary transition-colors hover:bg-background-primary-hover hover:text-foreground-icon-primary disabled:cursor-not-allowed disabled:opacity-35"
      >
        <RiSubtractLine className="size-3.5" />
      </button>
      <input
        type="text"
        inputMode="decimal"
        aria-label={ariaLabel}
        value={draft}
        onFocus={() => setFocused(true)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          setFocused(false);
          commitText(draft);
        }}
        onKeyDown={handleKeyDown}
        className="tabular-nums h-full w-[58px] border-x border-separator-border bg-transparent px-1 text-center text-caption-1-semibold text-text-primary focus:outline-none"
      />
      <button
        type="button"
        aria-label={tr(`增大 ${ariaLabel}`, `Increase ${ariaLabel}`)}
        disabled={atMax}
        onClick={() => nudge(1)}
        className="flex h-full w-6 cursor-pointer items-center justify-center text-foreground-icon-secondary transition-colors hover:bg-background-primary-hover hover:text-foreground-icon-primary disabled:cursor-not-allowed disabled:opacity-35"
      >
        <RiAddLine className="size-3.5" />
      </button>
    </div>
  );
}
