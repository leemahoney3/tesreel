// A centred dialog over a dimmed background. Clicking outside or pressing Esc closes it, unless locked.
import { useEffect, type ReactNode } from 'react';

interface Props {
    title: string;
    width: number;
    locked?: boolean; // e.g. while an export runs
    onClose: () => void;
    children: ReactNode;
}

export default function Modal({ title, width, locked = false, onClose, children }: Props) {
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !locked) onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [locked, onClose]);

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={() => !locked && onClose()}>
            <div
                className="max-h-[90vh] overflow-y-auto rounded-xl border border-ink-700 bg-ink-900 p-5 shadow-2xl"
                style={{ width }}
                onClick={(e) => e.stopPropagation()}
            >
                <h2 className="mb-4 text-base font-semibold text-white">{title}</h2>
                {children}
            </div>
        </div>
    );
}
