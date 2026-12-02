import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { RiCheckboxCircleFill, RiErrorWarningFill, RiInformationFill } from '@remixicon/react';

export type ToastTone = 'success' | 'info' | 'error';

interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

interface ToastContextValue {
  notify: (message: string, tone?: ToastTone) => void;
}

const ToastContext = createContext<ToastContextValue>({
  notify: () => {},
});

let nextToastId = 1;

/**
 * Non-blocking Status Toast system with spring entrance & crisp BoardUI surface.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const notify = useCallback((message: string, tone: ToastTone = 'success') => {
    const id = nextToastId++;
    setItems((prev) => [...prev.slice(-2), { id, message, tone }]);
    window.setTimeout(() => {
      setItems((prev) => prev.filter((item) => item.id !== id));
    }, 3000);
  }, []);

  const contextValue = useMemo(() => ({ notify }), [notify]);

  return (
    <ToastContext.Provider value={contextValue}>
      {children}
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed top-16 right-6 z-50 flex flex-col items-end gap-2"
      >
        <AnimatePresence>
          {items.map((item) => {
            const Icon =
              item.tone === 'error'
                ? RiErrorWarningFill
                : item.tone === 'info'
                  ? RiInformationFill
                  : RiCheckboxCircleFill;
            const iconColor =
              item.tone === 'error'
                ? 'text-rose-600 dark:text-rose-400'
                : item.tone === 'info'
                  ? 'text-[var(--accent)]'
                  : 'text-emerald-700 dark:text-emerald-400';

            return (
              <motion.div
                key={item.id}
                initial={{ opacity: 0, y: 12, scale: 0.96, filter: 'blur(4px)' }}
                animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
                exit={{ opacity: 0, y: 6, scale: 0.97 }}
                transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                className="pointer-events-auto inline-flex items-center gap-2 rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] px-3.5 py-2 text-body-2-medium text-text-primary shadow-lg"
              >
                <Icon className={`size-4 shrink-0 ${iconColor}`} />
                <span>{item.message}</span>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

export function useStudioToast() {
  return useContext(ToastContext);
}
