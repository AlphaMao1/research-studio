import { Button as AriaButton, Group, Input, NumberField } from 'react-aria-components';
import { Minus, Plus } from 'lucide-react';

interface NumberInputFieldProps {
  ariaLabel: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (next: number) => void;
}

/**
 * Accessible precision numeric stepper built on React Aria NumberField.
 * Keeps tabular numerals aligned and avoids native browser spin-button inconsistencies.
 */
export function NumberInputField({
  ariaLabel,
  value,
  min,
  max,
  step = 1,
  onChange,
}: NumberInputFieldProps) {
  return (
    <NumberField
      aria-label={ariaLabel}
      value={value}
      minValue={min}
      maxValue={max}
      step={step}
      formatOptions={{ maximumFractionDigits: 4, useGrouping: false }}
      onChange={(val) => {
        if (!Number.isNaN(val)) onChange(val);
      }}
      className="inline-flex shrink-0"
    >
      <Group className="inline-flex h-[28px] items-center overflow-hidden rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] focus-within:border-[var(--accent)]">
        <AriaButton
          slot="decrement"
          aria-label="减小"
          className="flex h-full w-[22px] cursor-pointer items-center justify-center text-[var(--ink-tertiary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] disabled:opacity-35"
        >
          <Minus className="h-3 w-3" />
        </AriaButton>
        <Input className="tabular-nums h-full w-[58px] border-x border-[var(--border-hairline)] bg-transparent px-1.5 text-center text-[12.5px] font-semibold text-[var(--ink-primary)] focus:outline-none" />
        <AriaButton
          slot="increment"
          aria-label="增大"
          className="flex h-full w-[22px] cursor-pointer items-center justify-center text-[var(--ink-tertiary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] disabled:opacity-35"
        >
          <Plus className="h-3 w-3" />
        </AriaButton>
      </Group>
    </NumberField>
  );
}
