// Tesla-specific names and conventions, used by both the main process and the renderer.
import type { Camera } from './types.js';

export const CAMERAS: Camera[] = ['front', 'back', 'left_repeater', 'right_repeater', 'left_pillar', 'right_pillar'];

export const CAMERA_LABELS: Record<Camera, string> = {
    front: 'Front',
    back: 'Rear',
    left_repeater: 'Left Repeater',
    right_repeater: 'Right Repeater',
    left_pillar: 'Left Pillar',
    right_pillar: 'Right Pillar',
};

/** 3×2 grid as seen from the driver's seat: pillars beside the front camera, repeaters beside the rear */
export const GRID_ORDER: Camera[] = ['left_pillar', 'front', 'right_pillar', 'left_repeater', 'back', 'right_repeater'];

/** event.json "camera" number → the camera that triggered the event */
export const EVENT_CAMERA_INDEX: Record<string, Camera> = {
    0: 'front',
    1: 'front',
    2: 'front',
    3: 'left_pillar',
    4: 'right_pillar',
    5: 'left_repeater',
    6: 'right_repeater',
    7: 'back',
};

/** Index = SEI gear_state value */
export const GEARS = ['P', 'D', 'R', 'N'] as const;
/** Index = SEI autopilot_state value */
export const AUTOPILOT = ['Manual', 'FSD', 'Autosteer', 'TACC'] as const;

/** Accelerator pedal position (stored as a percentage) → 0..1 */
export const pedalFraction = (percent: number) => Math.max(0, Math.min(1, percent / 100));

const REASONS: Record<string, string> = {
    sentry_aware_object_detection: 'Sentry · object detected',
    sentry_aware_accel: 'Sentry · vehicle bumped',
    sentry_aware_accel_level_1: 'Sentry · vehicle bumped',
    sentry_aware_accel_level_2: 'Sentry · impact detected',
    sentry_panic_accel: 'Sentry · impact detected',
    user_interaction_dashcam_icon_tapped: 'Saved · dashcam icon',
    user_interaction_dashcam_panel_save: 'Saved · dashcam panel',
    user_interaction_dashcam_launcher_action_tapped: 'Saved · dashcam',
    user_interaction_honk: 'Saved · horn',
};

/** Human-readable event.json reason. Unknown reasons are tidied up: "sentry_foo_bar" → "Sentry foo bar". */
export function reasonLabel(reason: string | null | undefined): string | null {
    if (!reason) return null;
    if (REASONS[reason]) return REASONS[reason];
    const s = reason.replace(/_/g, ' ');
    return s.charAt(0).toUpperCase() + s.slice(1);
}
