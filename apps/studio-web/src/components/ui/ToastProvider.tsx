import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Info } from 'lucide-react';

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
 * Non-blocking Status Toast system (VibeDesign #016):
 * One icon + concise single-line confirmation, 3s auto-dismiss, blur-to-sharp entrance.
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

  return (
    <ToastContext.Provider value={{ notify }}>
      {children}
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed right-5 bottom-5 z-50 flex flex-col items-end gap-2"
      >
        {items.map((item) => {
          const Icon =
            item.tone === 'error'
              ? AlertCircle
              : item.tone === 'info'
                ? Info
                : CheckCircle2;
          const iconColor =
            item.tone === 'error'
              ? 'text-[var(--negative)]'
              : item.tone === 'info'
                ? 'text-[var(--accent)]'
                : 'text-[var(--positive)]';

          return (
            <div
              key={item.id}
              className="studio-toast-enter pointer-events-auto inline-flex items-center gap-2 rounded-[9px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-[12.5px] font-medium text-[var(--ink-primary)]"
              style={{ boxShadow: 'var(--shadow-overlay)' }}
            >
              <Icon className={`h-4 w-4 shrink-0 ${iconColor}`} />
              <span>{item.message}</span>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useStudioToast() {
  return useContext(ToastContext);
}
