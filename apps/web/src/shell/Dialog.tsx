import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

export function Dialog({ open, inline = false, onClose, label, className, children }: {
  open: boolean;
  inline?: boolean;
  onClose: () => void;
  label: string;
  className: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog) return;
    if (inline) dialog.show();
    else dialog.showModal();
    return () => dialog.close();
  }, [open, inline]);

  return <dialog ref={ref} className={className} aria-label={label}
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => {
      if (event.target !== event.currentTarget) return;
      const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
      if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) onClose();
    }}>
    {children}
  </dialog>;
}
