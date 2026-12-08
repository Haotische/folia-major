import { useEffect, useState } from 'react';

// src/utils/fullScreenHeight.ts
// The physical screen height (CSS px) for the full-bleed fixed background layers, or null
// when those layers should keep their plain CSS height (inset-stretched) untouched.
//
// On iOS home-screen (standalone) apps with viewport-fit=cover, a fixed element's top: 0
// anchors at the physical top of the screen, but its inset-stretched height stops short —
// measured on an iPhone 17: 812pt of an 874pt screen, a 62pt band of body background left
// at the bottom. No CSS unit escapes that short measure there (100vh and 100dvh resolve to
// the same 812pt; both were tried on device and changed nothing), so the height has to come
// from window.screen: its width/height are the physical screen's portrait dimensions and do
// not swap on rotation, so the screen's height in the current orientation is screen.height
// in portrait and screen.width in landscape.
//
// The override is deliberately narrow, so desktop / Electron and ordinary browser tabs see
// no change at all: it only applies to a standalone app (home-screen / installed) whose
// measured screen is taller than its viewport. A windowed browser also has
// screen.height > innerHeight — the window is smaller than the monitor — and must not be
// stretched to monitor height, hence the standalone gate on top of the size check.

export interface FullScreenHeightMetrics {
    screenWidth: number;
    screenHeight: number;
    innerWidth: number;
    innerHeight: number;
    /** Home-screen / installed app (display-mode: standalone, or iOS navigator.standalone). */
    standalone: boolean;
}

export const resolveFullScreenHeight = (metrics: FullScreenHeightMetrics): number | null => {
    if (!metrics.standalone) return null;
    const physicalHeight = metrics.innerWidth > metrics.innerHeight
        ? metrics.screenWidth
        : metrics.screenHeight;
    return physicalHeight > metrics.innerHeight ? physicalHeight : null;
};

const readFullScreenHeight = (): number | null => {
    if (typeof window === 'undefined' || typeof window.screen === 'undefined') return null;
    const nav = window.navigator as Navigator & { standalone?: boolean };
    return resolveFullScreenHeight({
        screenWidth: window.screen.width,
        screenHeight: window.screen.height,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        standalone: nav.standalone === true
            || (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches),
    });
};

/** The current full-bleed height override; re-read on resize and on orientation change. */
export const useFullScreenHeight = (): number | null => {
    const [height, setHeight] = useState<number | null>(readFullScreenHeight);
    useEffect(() => {
        const update = () => setHeight(readFullScreenHeight());
        window.addEventListener('resize', update);
        window.addEventListener('orientationchange', update);
        return () => {
            window.removeEventListener('resize', update);
            window.removeEventListener('orientationchange', update);
        };
    }, []);
    return height;
};
