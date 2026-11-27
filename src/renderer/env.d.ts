import type { TcamApi } from '../shared/api';

declare global {
    interface Window {
        /** Provided by the preload script (src/preload/index.cts) */
        tcam: TcamApi;
    }
}
