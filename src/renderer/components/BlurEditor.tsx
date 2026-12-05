// Drawing boxes to blur in an export (number plates, faces, houses). Sits over a camera tile, lined
// up with the video's picture (which is letterboxed inside the tile), and stores boxes as fractions
// of that picture so they land in the same place whatever size the export is.
import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import type { BlurBox } from '../../shared/types';

const MIN_SIZE = 0.02; // smaller drags are treated as clicks, not boxes

interface Props {
    aspect: number;    // the video's width ÷ height
    boxes: BlurBox[];
    onChange: (boxes: BlurBox[]) => void;
}

export default function BlurEditor({ aspect, boxes, onChange }: Props) {
    const tileRef = useRef<HTMLDivElement>(null);
    const [tile, setTile] = useState({ w: 0, h: 0 });
    const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);

    // Measure straight away, then follow resizes
    useLayoutEffect(() => {
        const el = tileRef.current!;
        setTile({ w: el.clientWidth, h: el.clientHeight });
        const observer = new ResizeObserver(([e]) => setTile({ w: e.contentRect.width, h: e.contentRect.height }));
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    // Where the picture sits inside the tile (object-fit: contain)
    const wide = tile.w / tile.h > aspect;
    const picture = {
        w: wide ? tile.h * aspect : tile.w,
        h: wide ? tile.h : tile.w / aspect,
    };
    const left = (tile.w - picture.w) / 2;
    const top = (tile.h - picture.h) / 2;

    /** Pointer position as fractions of the picture, kept inside it */
    const at = (e: PointerEvent) => {
        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
        const clamp = (v: number) => Math.max(0, Math.min(1, v));
        return { x: clamp((e.clientX - rect.left) / rect.width), y: clamp((e.clientY - rect.top) / rect.height) };
    };
    const current = drag && {
        x: Math.min(drag.x0, drag.x1), y: Math.min(drag.y0, drag.y1),
        w: Math.abs(drag.x1 - drag.x0), h: Math.abs(drag.y1 - drag.y0),
    };

    return (
        <div ref={tileRef} className="absolute inset-0 z-30" onClick={(e) => e.stopPropagation()}>
            <div
                className="absolute cursor-crosshair outline outline-1 outline-dashed outline-white/30"
                style={{ left, top, width: picture.w, height: picture.h }}
                onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    const p = at(e);
                    setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
                }}
                onPointerMove={(e) => drag && setDrag({ ...drag, x1: at(e).x, y1: at(e).y })}
                onPointerUp={() => {
                    if (current && current.w > MIN_SIZE && current.h > MIN_SIZE) onChange([...boxes, current]);
                    setDrag(null);
                }}
            >
                {[...boxes, ...(current ? [current] : [])].map((b, i) => (
                    <div
                        key={i}
                        className="absolute border-2 border-accent bg-white/5 backdrop-blur-md"
                        style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}
                    >
                        {i < boxes.length && (
                            <button
                                className="absolute -right-2 -top-2 flex h-5 w-5 items-center justify-center rounded-full bg-accent text-xs text-white"
                                title="Remove"
                                onPointerDown={(e) => e.stopPropagation()}
                                onClick={() => onChange(boxes.filter((_, k) => k !== i))}
                            >
                                ×
                            </button>
                        )}
                    </div>
                ))}
            </div>
        </div>
    );
}
