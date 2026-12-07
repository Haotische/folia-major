import { useEffect } from 'react';
import type { DualTheme, VisualizerMode } from '../types';
import { isBuiltinVisualizerMode } from '../types/visualizerModes';

// src/hooks/useAiVisualizerMode.ts
// Applies the lyric style the current song's AI theme picked, as an override on top of the
// user's own stored style: the stored preference is never written, so a song without a picked
// style (or the setting turned off) leaves the player exactly on the user's choice.

// Keeps the override equal to the current song's AI-picked style while the feature is on.
export function useAiVisualizerMode({
    enabled,
    aiTheme,
    hasLocalAiTheme,
    override,
    setOverride,
}: {
    enabled: boolean;
    aiTheme: DualTheme | null;
    /** Whether the loaded AI theme is the current song's own (themeSourceModel.hasLocalAiTheme). */
    hasLocalAiTheme: boolean;
    override: VisualizerMode | null;
    setOverride: (mode: VisualizerMode | null) => void;
}) {
    useEffect(() => {
        const picked = enabled && hasLocalAiTheme ? aiTheme?.visualizerMode : undefined;
        // Themes are sanitized on the way in, but a theme can also arrive from storage or sync
        // written by another build: only a builtin id may ever reach the renderer.
        const next = isBuiltinVisualizerMode(picked) ? picked : null;
        if (next !== override) {
            setOverride(next);
        }
    }, [enabled, aiTheme, hasLocalAiTheme, override, setOverride]);
}
