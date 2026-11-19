import { Button as AriaButton, Group, Input, NumberField } from 'react-aria-components';
import { RiAddLine, RiSubtractLine } from '@remixicon/react';

interface NumberInputFieldProps {
  ariaLabel: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (next: number) => void;
}

/**
 * Compact precision numeric stepper built on React Aria NumberField and BoardUI tokens.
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
      <Group className="inline-flex h-7 items-center overflow-hidden rounded-lg border border-border-button-default bg-background-primary-default shadow-2xs transition-colors focus-within:border-accent-500">
        <AriaButton
          slot="decrement"
          aria-label="减小"
          className="flex h-full w-6 cursor-pointer items-center justify-center text-foreground-icon-secondary transition-colors hover:bg-background-primary-hover hover:text-foreground-icon-primary disabled:opacity-35"
        >
          <RiSubtractLine className="size-3.5" />
        </AriaButton>
        <Input className="tabular-nums h-full w-[54px] border-x border-separator-border bg-transparent px-1 text-center text-caption-1-semibold text-text-primary focus:outline-none" />
        <AriaButton
          slot="increment"
          aria-label="增大"
          className="flex h-full w-6 cursor-pointer items-center justify-center text-foreground-icon-secondary transition-colors hover:bg-background-primary-hover hover:text-foreground-icon-primary disabled:opacity-35"
        >
          <RiAddLine className="size-3.5" />
        </AriaButton>
      </Group>
    </NumberField>
  );
}
