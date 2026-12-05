// Moments marked on the timeline: driving highlights (from telemetry) and movement in Sentry footage.
// Each kind has its own colour and shape, so they can be told apart without relying on colour alone.
import type { Camera } from '../../shared/types';

export type MarkerShape = 'triangle' | 'diamond' | 'circle' | 'square';

export interface Marker {
    key: string;
    t: number;            // seconds on the event timeline
    color: string;
    shape: MarkerShape;
    title: string;        // e.g. "Hard braking · 0.41 g from 62 km/h"
    camera?: Camera;      // jumping to it enlarges this camera (movement marks)
}

/** Colour and shape per kind; colours checked for colour-blind separation, with the shape as a second cue */
export const MARKER_STYLE = {
    brake: { color: '#ff4d4f', shape: 'triangle' },
    swerve: { color: '#d39b00', shape: 'diamond' },
    gforce: { color: '#a855f7', shape: 'circle' },
    activity: { color: '#0fa894', shape: 'square' },
} as const satisfies Record<string, { color: string; shape: MarkerShape }>;

const PATHS: Record<MarkerShape, string> = {
    triangle: 'M1 1h8L5 9z',
    diamond: 'M5 0.5L9.5 5L5 9.5L0.5 5z',
    circle: 'M5 1a4 4 0 1 0 0.01 0z',
    square: 'M1.5 1.5h7v7h-7z',
};

export default function MarkerIcon({ shape, color, size = 10 }: { shape: MarkerShape; color: string; size?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 10 10" className="shrink-0">
            <path d={PATHS[shape]} fill={color} />
        </svg>
    );
}
