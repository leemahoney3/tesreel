// Where the app keeps things on disk.
import { app } from 'electron';
import path from 'node:path';

/** Files shipped with the app (e.g. dashcam.proto) */
export const resourcePath = (...parts: string[]) => path.join(app.getAppPath(), 'resources', ...parts);

/** Per-user app data: ~/Library/Application Support/TesReel on macOS */
export const userDataPath = (...parts: string[]) => path.join(app.getPath('userData'), ...parts);

/** Default library location, until the user picks another */
export const defaultLibraryPath = () => path.join(app.getPath('videos'), 'TesReel Library');
