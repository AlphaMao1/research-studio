import { useEffect, useState, type ReactNode } from 'react';
import { Button as AriaButton, type ButtonProps as AriaButtonProps } from 'react-aria-components';
import { Loader2 } from 'lucide-react';

export type ButtonVariant = 'primary' | 'secondary' | 'tertiary' | 'ghost' | 'text';
export type ButtonSize = 'xs' | 'sm' | 'md';

export interface StudioButtonProps extends Omit<AriaButtonProps, 'children' | 'className'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
  className?: string;
  title?: string;
  children?: ReactNode;
}

/**
 * Tactile 5-tier button built on React Aria Components (VibeDesign #001 & #017).
 * Keeps spinner rotating at least 640ms (one full turn) once triggered to avoid visual jitter.
 */
export function Button({
  variant = 'secondary',
  size = 'sm',
  loading = false,
  icon,
  className = '',
  isDisabled,
  children,
  ...rest
}: StudioButtonProps) {
  const [spinning, setSpinning] = useState(false);

  useEffect(() => {
    if (loading) {
      setSpinning(true);
      return;
    }
    if (!spinning) return;
    const timer = window.setTimeout(() => setSpinning(false), 640);
    return () => window.clearTimeout(timer);
  }, [loading, spinning]);

  return (
    <AriaButton
      {...rest}
      isDisabled={isDisabled || loading}
      data-variant={variant}
      data-size={size}
      className={`studio-btn ${className}`.trim()}
    >
      {spinning ? (
        <Loader2 className="studio-spin-turn h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      ) : icon ? (
        <span className="inline-flex shrink-0 items-center" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      {children != null && <span>{children}</span>}
    </AriaButton>
  );
}
