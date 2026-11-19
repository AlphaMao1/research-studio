import type { ReactNode } from 'react';
import {
  SegmentedControl as BuiSegmentedControl,
  SegmentedControlItem as BuiSegmentedControlItem,
} from '@/components/base/segmented-control/segmented-control';
import { cx } from '@/utils/cx';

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
 * Powered directly by official BoardUI SegmentedControl (sliding measured white pill thumb).
 */
export function SegmentedControl<T extends string = string>({
  ariaLabel,
  value,
  onChange,
  options,
  size = 'md',
  className,
}: SegmentedControlProps<T>) {
  return (
    <BuiSegmentedControl
      aria-label={ariaLabel}
      selectedKeys={new Set([value])}
      onSelectionChange={(keys) => {
        const first = Array.from(keys)[0];
        if (typeof first === 'string') onChange(first as T);
      }}
      className={cx(size === 'sm' && 'p-0.5', className)}
    >
      {options.map((opt) => (
        <BuiSegmentedControlItem
          key={opt.id}
          id={opt.id}
          className={cx(
            'gap-1.5',
            size === 'sm' ? 'px-2.5 py-1 text-caption-1-medium' : 'px-3 py-1 text-body-2-medium',
          )}
        >
          {opt.icon && <span className="inline-flex shrink-0 items-center">{opt.icon}</span>}
          <span>{opt.label}</span>
          {opt.badge !== undefined && (
            <span className="tabular-nums rounded-full bg-background-secondary-default px-1.5 py-0 text-caption-2-medium text-text-secondary">
              {opt.badge}
            </span>
          )}
        </BuiSegmentedControlItem>
      ))}
    </BuiSegmentedControl>
  );
}
