// Bottom of the sidebar: a new version is ready to install, or available to download.
import { useEffect, useState } from 'react';
import type { UpdateStatus } from '../../shared/types';

export default function UpdateBanner() {
    const [status, setStatus] = useState<UpdateStatus | null>(null);
    const [dismissed, setDismissed] = useState<string | null>(null); // version hidden until the next launch

    useEffect(() => {
        window.tcam.updateStatus().then((s) => s && setStatus(s)); // found before this window opened
        return window.tcam.onUpdateStatus(setStatus);
    }, []);

    if (!status || status.version === dismissed) return null;

    return (
        <div className="mx-3 mb-2 flex items-center gap-2 rounded-md border border-accent/30 bg-accent/10 px-3 py-2 text-xs">
            <span className="min-w-0 flex-1 text-white">
                TesReel {status.version} {status.state === 'ready' ? 'is ready to install' : 'is available'}
            </span>
            {status.state === 'ready' ? (
                <button
                    onClick={() => window.tcam.installUpdate()}
                    className="shrink-0 rounded bg-accent px-2 py-1 font-medium text-white hover:brightness-110"
                    title="Otherwise it installs when you quit"
                >
                    Restart
                </button>
            ) : (
                // Web links open in the default browser (see src/main/window.ts)
                <a href={status.url} target="_blank" rel="noreferrer" className="shrink-0 rounded bg-accent px-2 py-1 font-medium text-white hover:brightness-110">
                    Download
                </a>
            )}
            <button onClick={() => setDismissed(status.version)} className="shrink-0 text-ink-500 hover:text-white" title="Hide">×</button>
        </div>
    );
}
