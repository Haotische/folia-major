import React, { useEffect, useRef } from 'react';
import { isMainAppSurface } from '../../../../utils/appSurface';
import { useFullScreenHeight } from '../../../../utils/fullScreenHeight';
import { attachSurfaceBox } from './surfaceMount';
import { setSurfaceBoxShown } from './surfaceShowing';

// src/components/app/playback/surface/SurfacePlaybackHost.tsx
// The box a `playback.surface` source shows its picture in (Folium 2 plan §4.2): mounted once at the app's root
// and kept for as long as the window lives, under the player page's layer (which leaves its own background out
// while a picture shows, VisualizerBackdrop.tsx), so a picture is never moved or reloaded as the views change.
// Off the player page (home, a library page) it is hidden, not removed: the sound goes on, and the stage keeps
// its own background there (what the home wall's windows and seams show). The source's DOM sits in a
// ShadowRoot, apart from the host's styles, and never takes the pointer (the player page above it does). Only the
// main window has one: OBS sources, the remote and the export window show no picture.

interface SurfacePlaybackHostProps {
    /** The player page is the view now. */
    visible: boolean;
}

const SurfacePlaybackHost: React.FC<SurfacePlaybackHostProps> = ({ visible }) => {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const fullScreenHeight = useFullScreenHeight();

    useEffect(() => {
        const host = hostRef.current;
        if (!host || !isMainAppSurface) return undefined;
        // attachShadow runs once per element; a remount in development reuses it.
        const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
        const box = document.createElement('div');
        // `all: initial` would set visibility back to visible: the host's hidden is inherited again.
        box.style.cssText = 'all: initial; visibility: inherit; position: absolute; inset: 0; display: block; overflow: hidden; pointer-events: none;';
        root.replaceChildren(box);
        const detach = attachSurfaceBox(box);
        return () => {
            detach();
            box.remove();
        };
    }, []);

    useEffect(() => {
        if (!isMainAppSurface) return undefined;
        setSurfaceBoxShown(visible);
        return () => setSurfaceBoxShown(false);
    }, [visible]);

    if (!isMainAppSurface) return null;
    return (
        <div
            ref={hostRef}
            // 显示时（只在播放页）改用 fixed 铺满整块物理屏，和 player-visual-surface 一致：
            // 根盒被钉在安全区里，absolute 只能铺满根盒，刘海屏边缘会露出底色。
            // 高度另给实测物理屏高（useFullScreenHeight）：iOS standalone 下 fixed 的 inset
            // 拉伸高度停在物理屏高 − 约 62pt，100vh / 100dvh 真机实测同为短口径、无效；测不到
            // 短缺时为 null、不设 height（同 playerVisualizerBackdrop）。
            // 隐藏时保持 absolute，即今天的几何，源按原尺寸量这块盒子不受影响。
            className={`${visible ? 'fixed' : 'absolute'} inset-0 z-0 pointer-events-none`}
            data-testid="surface-playback-host"
            style={{ visibility: visible ? 'visible' : 'hidden', height: visible ? (fullScreenHeight ?? undefined) : undefined }}
            aria-hidden
        />
    );
};

export default SurfacePlaybackHost;
