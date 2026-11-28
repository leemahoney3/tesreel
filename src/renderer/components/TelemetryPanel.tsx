// The dashboard under the cameras: speed, steering, pedals, gear, Autopilot, G-force and GPS.
import { useId, type ReactNode } from 'react';
import { G } from '../../shared/analysis';
import { speedUnit, speedValue } from '../../shared/format';
import type { Sample, TelemetryStatus } from '../lib/telemetry';
import { setUnits, useUnits } from '../lib/units';

// Tesla doesn't document its sign conventions. If the wheel or the G-force dot moves the wrong way
// on your footage, flip the matching sign here.
const STEER_SIGN = -1;      // positive angle = turning left (the wheel turns anticlockwise)
const G_FORWARD_SIGN = 1;
const G_LATERAL_SIGN = -1;

const GEAR_ORDER = ['P', 'R', 'N', 'D'];

export default function TelemetryPanel({ sample: s, status }: { sample: Sample | null; status: TelemetryStatus }) {
    const units = useUnits();

    if (status === 'none') {
        return (
            <Shell>
                <p className="px-5 text-xs leading-relaxed text-ink-500">
                    No telemetry in this clip. It needs Tesla firmware 2025.44.25 or later and HW3 or newer, and clips
                    recorded while parked (most Sentry events) usually don't include it.
                </p>
            </Shell>
        );
    }
    if (status === 'loading' && !s) {
        return (
            <Shell>
                <p className="px-4 text-xs text-ink-500">Reading telemetry…</p>
            </Shell>
        );
    }

    const steer = s?.steer ?? 0;
    const accelPct = (s?.accel ?? 0) * 100;
    const gx = s ? (G_LATERAL_SIGN * s.ay) / G : 0;
    const gy = s ? (G_FORWARD_SIGN * s.ax) / G : 0;
    const steerText = Math.abs(steer) < 1 ? '0°' : `${Math.abs(steer).toFixed(0)}° ${steer * -STEER_SIGN > 0 ? 'L' : 'R'}`;

    return (
        <Shell>
            {/* Speed */}
            <Section className="w-36 items-center">
                <div className="font-mono text-4xl font-semibold tabular-nums text-white">
                    {s ? Math.round(speedValue(s.speed, units)) : '–'}
                </div>
                <button
                    onClick={() => setUnits(units === 'kmh' ? 'mph' : 'kmh')}
                    className="text-[11px] uppercase tracking-wider text-ink-500 hover:text-white"
                    title="Switch units"
                >
                    {speedUnit(units)} ⇄
                </button>
            </Section>

            {/* Steering wheel */}
            <Section className="w-32 items-center">
                <svg width="56" height="56" viewBox="-30 -30 60 60" style={{ transform: `rotate(${STEER_SIGN * steer}deg)` }}>
                    <circle r="25" fill="none" stroke="currentColor" strokeWidth="5" className="text-ink-300" />
                    <circle r="7" className="fill-ink-300" />
                    <path d="M-25 2 L-7 2 M7 2 L25 2 M0 7 L0 25" stroke="currentColor" strokeWidth="4" className="text-ink-300" />
                    <rect x="-2.5" y="-29" width="5" height="8" rx="1.5" className="fill-accent" />
                </svg>
                <Label>{s ? steerText : 'Steering'}</Label>
            </Section>

            {/* Pedals */}
            <Section className="w-32 flex-row items-end justify-center gap-5">
                <Pedal kind="accel" label="Accel" percent={accelPct} fillClass="fill-go" value={`${Math.round(accelPct)}%`} />
                <Pedal kind="brake" label="Brake" percent={s?.brake ? 100 : 0} fillClass="fill-sentry" value={s?.brake ? 'ON' : 'off'} />
            </Section>

            {/* Blinkers, gear, Autopilot */}
            <Section className="w-48 items-center gap-2">
                <div className="flex items-center gap-4">
                    <Blinker on={!!s?.left} direction="left" />
                    <div className="flex gap-1.5 font-mono text-sm font-semibold">
                        {GEAR_ORDER.map((g) => (
                            <span key={g} className={s?.gear === g ? 'text-white' : 'text-ink-700'}>{g}</span>
                        ))}
                    </div>
                    <Blinker on={!!s?.right} direction="right" />
                </div>
                <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                    s && s.autopilot !== 'Manual' ? 'bg-accent/20 text-accent' : 'bg-ink-800 text-ink-500'
                }`}>
                    {s?.autopilot ?? '–'}
                </span>
            </Section>

            {/* G-force: the outer ring is 1 g */}
            <Section className="w-32 items-center">
                <svg width="56" height="56" viewBox="-30 -30 60 60">
                    <circle r="27" fill="none" className="stroke-ink-700" />
                    <circle r="13.5" fill="none" className="stroke-ink-700" strokeDasharray="2 2" />
                    <path d="M-27 0H27M0 -27V27" className="stroke-ink-800" />
                    <circle cx={clamp(gx * 27, 27)} cy={clamp(-gy * 27, 27)} r="4" className="fill-blink" />
                </svg>
                <Label>{s ? `${Math.hypot(gx, gy).toFixed(2)} g` : 'G-force'}</Label>
            </Section>

            {/* Location */}
            <Section className="min-w-0 flex-1 items-start px-4">
                {s && (s.lat || s.lon) ? (
                    <>
                        <div className="flex items-center gap-2">
                            <svg width="16" height="16" viewBox="-8 -8 16 16" style={{ transform: `rotate(${s.heading}deg)` }}>
                                <path d="M0 -7 L5 6 L0 3 L-5 6 Z" className="fill-accent" />
                            </svg>
                            <span className="font-mono text-xs text-white">{Math.round(s.heading)}°</span>
                        </div>
                        <div className="font-mono text-[11px] text-ink-500">{s.lat.toFixed(5)}, {s.lon.toFixed(5)}</div>
                        <button onClick={() => window.tcam.openMap(s.lat, s.lon)} className="mt-1 text-[11px] text-accent hover:underline">
                            Open in Maps
                        </button>
                    </>
                ) : (
                    <Label>No GPS</Label>
                )}
            </Section>
        </Shell>
    );
}

const clamp = (v: number, limit: number) => Math.max(-limit, Math.min(limit, v));

function Shell({ children }: { children: ReactNode }) {
    return (
        <div className="mt-3 flex h-28 shrink-0 items-stretch divide-x divide-ink-700 overflow-hidden rounded-lg border border-ink-700 bg-ink-900 py-3">
            {children}
        </div>
    );
}

function Section({ className = '', children }: { className?: string; children: ReactNode }) {
    return <div className={`flex shrink-0 flex-col justify-center ${className}`}>{children}</div>;
}

function Label({ children }: { children: ReactNode }) {
    return <div className="mt-1 text-[11px] uppercase tracking-wider text-ink-500">{children}</div>;
}

// Pedal outlines: the accelerator is tall and narrow, the brake wider and squarer, like the real ones
const PEDALS = {
    accel: { w: 22, h: 52, outline: 'M6 1.5h10a3 3 0 0 1 3 3l-1 43a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3l-1-43a3 3 0 0 1 3-3z', ridges: [8, 14, 20, 26, 32, 38, 44], ridgeX: [7, 15] },
    brake: { w: 34, h: 36, outline: 'M5 1.5h24a3.5 3.5 0 0 1 3.5 3.5v26a3.5 3.5 0 0 1-3.5 3.5H5A3.5 3.5 0 0 1 1.5 31V5A3.5 3.5 0 0 1 5 1.5z', ridges: [8, 14, 20, 26], ridgeX: [7, 27] },
};

/** A pedal that fills from the bottom: `percent` of the way for the accelerator, all or nothing for the brake */
function Pedal({ kind, label, percent, fillClass, value }: {
    kind: keyof typeof PEDALS;
    label: string;
    percent: number;
    fillClass: string;
    value: string;
}) {
    const clipId = useId();
    const { w, h, outline, ridges, ridgeX } = PEDALS[kind];
    const fillHeight = (h * percent) / 100;
    return (
        <div className="flex flex-col items-center">
            <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
                <clipPath id={clipId}><path d={outline} /></clipPath>
                <path d={outline} className="fill-ink-800" />
                <rect x="0" y={h - fillHeight} width={w} height={fillHeight} clipPath={`url(#${clipId})`} className={fillClass} />
                {/* Rubber grip ridges */}
                {ridges.map((y) => <line key={y} x1={ridgeX[0]} x2={ridgeX[1]} y1={y} y2={y} stroke="rgba(0,0,0,0.35)" strokeWidth="2" strokeLinecap="round" />)}
                <path d={outline} fill="none" className="stroke-ink-500" strokeWidth="1.5" />
            </svg>
            <div className="mt-1 font-mono text-[11px] text-white">{value}</div>
            <div className="text-[10px] uppercase tracking-wider text-ink-500">{label}</div>
        </div>
    );
}

function Blinker({ on, direction }: { on: boolean; direction: 'left' | 'right' }) {
    return (
        <svg width="18" height="18" viewBox="0 0 18 18" className={on ? 'animate-blink text-blink' : 'text-ink-700'}>
            <path d={direction === 'left' ? 'M2 9 L9 2 V6 H16 V12 H9 V16 Z' : 'M16 9 L9 2 V6 H2 V12 H9 V16 Z'} fill="currentColor" />
        </svg>
    );
}
