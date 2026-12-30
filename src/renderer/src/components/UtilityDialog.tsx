import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '../lib/i18nContext';

export function UtilityDialog({ label, onDismiss, children }: {
  label: string;
  onDismiss: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const { tr } = useI18n();
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} className="utility-dialog" aria-label={label} onCancel={onDismiss}>
      <header>
        <h2>{label}</h2>
        <button type="button" aria-label={tr.close} onClick={onDismiss}><X aria-hidden="true" /></button>
      </header>
      <div className="utility-content">{children}</div>
    </dialog>
  );
}
