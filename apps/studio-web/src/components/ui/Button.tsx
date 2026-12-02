import { useEffect, useState, type ReactNode } from 'react';
import { RiLoader4Line } from '@remixicon/react';
import { Button as BuiButton } from '@/components/base/buttons/button';
import { cx } from '@/utils/cx';

export type ButtonVariant = 'primary' | 'secondary' | 'tertiary' | 'ghost' | 'text';
export type ButtonSize = 'xs' | 'sm' | 'md';

export interface StudioButtonProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  isDisabled?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
  className?: string;
  title?: string;
  type?: 'button' | 'submit' | 'reset';
  onPress?: () => void;
  onClick?: () => void;
  children?: ReactNode;
}

/**
 * Unified button wrapping official BoardUI Button tokens & press physics.
 */
export function Button({
  variant = 'secondary',
  size = 'sm',
  loading = false,
  isDisabled,
  disabled,
  icon,
  className,
  title,
  type = 'button',
  onPress,
  onClick,
  children,
}: StudioButtonProps) {
  const [spinning, setSpinning] = useState(false);

  useEffect(() => {
    if (loading) {
      setSpinning(true);
      return;
    }
    if (!spinning) return;
    const timer = window.setTimeout(() => setSpinning(false), 600);
    return () => window.clearTimeout(timer);
  }, [loading, spinning]);

  if (variant === 'text') {
    return (
      <button
        type={type}
        title={title}
        disabled={isDisabled || disabled || loading}
        onClick={onPress ?? onClick}
        className={cx(
          'inline-flex cursor-pointer items-center gap-1 rounded-sm text-body-2-medium text-[var(--accent)] underline-offset-4 transition-colors hover:text-[var(--accent-hover)] hover:underline disabled:cursor-not-allowed disabled:opacity-45',
          className,
        )}
      >
        {icon}
        {children}
      </button>
    );
  }

  const buiVariant =
    variant === 'primary'
      ? 'primary'
      : variant === 'ghost'
        ? 'ghost'
        : 'secondary';

  const buiSize = size === 'md' ? 'medium' : size === 'xs' ? 'xs' : 'small';

  return (
    <BuiButton
      type={type}
      title={title}
      variant={buiVariant}
      size={buiSize}
      disabled={isDisabled || disabled || loading}
      onClick={onPress ?? onClick}
      className={cx(
        variant === 'tertiary' &&
          'border-transparent bg-background-secondary-default shadow-none hover:bg-background-secondary-hover',
        variant === 'ghost' &&
          'bg-transparent text-text-secondary hover:bg-background-secondary-default hover:text-text-primary',
        className,
      )}
    >
      <span className="inline-flex items-center gap-1.5">
        {spinning ? (
          <RiLoader4Line className="size-4 shrink-0 animate-spin" aria-hidden />
        ) : icon ? (
          <span className="inline-flex shrink-0 items-center" aria-hidden>
            {icon}
          </span>
        ) : null}
        {children != null && <span>{children}</span>}
      </span>
    </BuiButton>
  );
}
