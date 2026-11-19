import { ThemeToggle, type ThemeToggleProps } from '@/components/application/theme/theme-toggle';

/**
 * Wrapper around BoardUI's official ThemeToggle (820ms Gaussian-circle View Transition).
 */
export function ThemeSwitch(props: Partial<ThemeToggleProps>) {
  return <ThemeToggle appearance="sidebar-segmented" size="small" {...props} />;
}
