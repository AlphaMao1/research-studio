import { useEffect, useId, useRef, type ReactNode } from 'react';
import { RiCloseLine } from '@remixicon/react';
import { useI18n } from '../../lib/i18n';

interface StudioDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  widthClass?: string;
  children: ReactNode;
}

export function StudioDialog({
  open,
  onClose,
  title,
  subtitle,
  widthClass,
  children,
}: StudioDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const { tr } = useI18n();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => onClose();
    dialog.addEventListener('close', handleClose);

    // Fallback for browsers where <dialog closedby="any"> is not yet supported
    let handleBackdropClick: ((event: MouseEvent) => void) | undefined;
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      handleBackdropClick = (event: MouseEvent) => {
        if (event.target !== dialog) return;
        const rect = dialog.getBoundingClientRect();
        const inside =
          rect.top <= event.clientY &&
          event.clientY <= rect.top + rect.height &&
          rect.left <= event.clientX &&
          event.clientX <= rect.left + rect.width;
        if (!inside) dialog.close();
      };
      dialog.addEventListener('click', handleBackdropClick);
    }

    return () => {
      dialog.removeEventListener('close', handleClose);
      if (handleBackdropClick) dialog.removeEventListener('click', handleBackdropClick);
    };
  }, [onClose]);

  const dialogClass =
    widthClass === 'max-w-4xl'
      ? 'studio-dialog studio-dialog-xl'
      : widthClass === 'max-w-xl'
        ? 'studio-dialog studio-dialog-lg'
        : 'studio-dialog';

  return (
    <dialog
      ref={dialogRef}
      className={dialogClass}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="flex items-start justify-between gap-4 border-b border-[var(--border-hairline)] px-5 py-4">
        <div>
          <h2 id={titleId} className="text-[15px] font-semibold tracking-tight text-[var(--ink-primary)]">
            {title}
          </h2>
          {subtitle && <p className="mt-0.5 text-[12px] text-[var(--ink-tertiary)]">{subtitle}</p>}
        </div>
        <button
          type="button"
          onClick={() => dialogRef.current?.close()}
          aria-label={tr('关闭对话框', 'Close dialog')}
          className="cursor-pointer rounded-[6px] p-1.5 text-[var(--ink-tertiary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]"
        >
          <RiCloseLine className="size-4" />
        </button>
      </div>
      <div className="p-5">{children}</div>
    </dialog>
  );
}
