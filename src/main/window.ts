// The app window, plus helpers to message it and show notifications.
import { BrowserWindow, Notification, shell } from 'electron';
import path from 'node:path';
import type { RendererEvents } from '../shared/api.js';

const DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL; // set by `npm run dev`
const here = import.meta.dirname;                        // dist-electron/main

let mainWindow: BrowserWindow | null = null;

export const hasWindow = () => mainWindow !== null;

export function createWindow(): void {
    mainWindow = new BrowserWindow({
        width: 1500,
        height: 940,
        minWidth: 1000,
        minHeight: 640,
        backgroundColor: '#0b0d10',
        // The app draws its own title bar area. macOS keeps its traffic lights at the top left;
        // Windows and Linux get native minimise / maximise / close buttons at the top right.
        titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
        trafficLightPosition: { x: 14, y: 14 },
        titleBarOverlay: process.platform === 'darwin' ? undefined : { color: '#111418', symbolColor: '#a3adbb', height: 48 },
        webPreferences: {
            preload: path.join(here, '../preload/index.cjs'),
            contextIsolation: true,
            nodeIntegration: false,
        },
    });
    mainWindow.on('closed', () => { mainWindow = null; });

    if (DEV_SERVER_URL) {
        mainWindow.loadURL(DEV_SERVER_URL);
        mainWindow.webContents.openDevTools({ mode: 'detach' });
    } else {
        mainWindow.loadFile(path.join(here, '../../dist/index.html'));
    }

    // Web links (e.g. the map attribution) open in the default browser, never inside the app
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
        if (/^https?:/.test(url)) shell.openExternal(url);
        return { action: 'deny' };
    });
    mainWindow.webContents.on('will-navigate', (e, url) => {
        if (DEV_SERVER_URL && url.startsWith(DEV_SERVER_URL)) return; // Vite reloading the page
        if (/^https?:/.test(url)) {
            e.preventDefault();
            shell.openExternal(url);
        }
    });
}

export function showWindow(): void {
    if (!mainWindow) return createWindow();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
}

/** Push an event to the renderer (see the on… listeners in the preload script) */
export function send<K extends keyof RendererEvents>(channel: K, data: RendererEvents[K]): void {
    mainWindow?.webContents.send(channel, data);
}

/** System notification; clicking it brings the app forward */
export function notify(title: string, body: string): void {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title, body });
    n.on('click', showWindow);
    n.show();
}
