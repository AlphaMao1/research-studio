import type { ReactNode } from 'react';
import { ToggleButton, ToggleButtonGroup } from 'react-aria-components';

export interface SegmentedOption<T extends string = string> {
  id: T;
  label: string;
  icon?: ReactNode;
  badge?: string | number;
}

interface SegmentedControlProps<T extends string = string> {
  ariaLabel: string;
  value: T;
  onChange: (next: T) => void;
  options: ReadonlyArray<SegmentedOption<T>>;
  size?: 'sm' | 'md';
  className?: string;
}

/**
 * Single-select segmented control for 2–5 concise options (VibeDesign #004 & #020).
 * Outer radius 9px - padding 3px = inner active pill radius 6px (concentric curvature).
 */
export function SegmentedControl<T extends string = string>({
  ariaLabel,
  value,
  onChange,
  options,
  size = 'md',
  className = '',
}: SegmentedControlProps<T>) {
  const heightCls = size === 'sm' ? 'h-[30px] text-[12px]' : 'h-[34px] text-[12.5px]';
  const itemPad = size === 'sm' ? 'px-2.5' : 'px-3';

  return (
    <ToggleButtonGroup
      aria-label={ariaLabel}
      selectionMode="single"
      disallowEmptySelection
      selectedKeys={new Set([value])}
      onSelectionChange={(keys) => {
        const first = Array.from(keys)[0];
        if (typeof first === 'string') onChange(first as T);
      }}
      className={`inline-flex items-center gap-0.5 rounded-[9px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-[3px] ${heightCls} ${className}`.trim()}
    >
      {options.map((opt) => {
        const active = opt.id === value;
        return (
          <ToggleButton
            key={opt.id}
            id={opt.id}
            className={`inline-flex h-full cursor-pointer items-center gap-1.5 rounded-[6px] ${itemPad} whitespace-nowrap transition-all duration-200 ease-[var(--ease-continuity)] focus-visible:outline-2 focus-visible:outline-[var(--accent)] ${
              active
                ? 'bg-[var(--bg-surface)] font-semibold text-[var(--ink-primary)] shadow-xs'
                : 'font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            {opt.icon && <span className="inline-flex shrink-0 items-center">{opt.icon}</span>}
            <span>{opt.label}</span>
            {opt.badge !== undefined && (
              <span className="tabular-nums rounded-[4px] bg-[var(--bg-canvas)] px-1.5 py-0 font-mono text-[10.5px] font-normal text-[var(--ink-tertiary)]">
                {opt.badge}
              </span>
            )}
          </ToggleButton>
        );
      })}
    </ToggleButtonGroup>
  );
}
