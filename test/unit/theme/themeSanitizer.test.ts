import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { sanitizeDualTheme } from '@/services/themeSanitizer';
import { BUILTIN_VISUALIZER_MODES } from '@/types/visualizerModes';
import * as sharedEsm from '../../../shared/themeSanitizer.mjs';

// test/unit/theme/themeSanitizer.test.ts
// The visualizerMode an AI generation picks for a song: kept only when it names a builtin style,
// dropped (never failing the theme) otherwise. The sanitizer exists three times — src/services
// for the app, shared/*.mjs for the web routes and workers, shared/*.cjs for Electron — so the
// same cases run against all of them, plus a drift check on the builtin id list itself.

const sharedCjs = createRequire(import.meta.url)('../../../shared/themeSanitizer.cjs') as typeof sharedEsm;

const rawTheme = (visualizerMode?: unknown) => ({
    light: { name: 'Light', backgroundColor: '#ffffff', primaryColor: '#111111', accentColor: '#222222', secondaryColor: '#333333' },
    dark: { name: 'Dark', backgroundColor: '#000000', primaryColor: '#eeeeee', accentColor: '#dddddd', secondaryColor: '#cccccc' },
    ...(visualizerMode !== undefined ? { visualizerMode } : {}),
});

const sanitizers = {
    app: sanitizeDualTheme,
    sharedEsm: sharedEsm.sanitizeDualTheme,
    sharedCjs: sharedCjs.sanitizeDualTheme,
} as const;

describe('sanitizeDualTheme visualizerMode', () => {
    for (const [name, sanitize] of Object.entries(sanitizers)) {
        it(`${name}: keeps a builtin mode the model picked`, () => {
            const theme = sanitize(rawTheme('nebbia') as never);
            expect(theme.visualizerMode).toBe('nebbia');
            expect(theme.light.name).toBe('Light');
            expect(theme.dark.name).toBe('Dark');
        });

        it(`${name}: drops an invented or mod mode but keeps the theme`, () => {
            for (const bad of ['mod:pack:nebbia', 'rainy-window', 42, null, {}]) {
                const theme = sanitize(rawTheme(bad) as never);
                expect(theme.visualizerMode).toBeUndefined();
                expect(theme.light.backgroundColor).toBe('#ffffff');
            }
        });

        it(`${name}: a theme without the field stays without it`, () => {
            const theme = sanitize(rawTheme() as never);
            expect('visualizerMode' in theme).toBe(false);
        });

        it(`${name}: every builtin id survives`, () => {
            for (const mode of BUILTIN_VISUALIZER_MODES) {
                expect(sanitize(rawTheme(mode) as never).visualizerMode).toBe(mode);
            }
        });
    }

    it('the shared id list matches BUILTIN_VISUALIZER_MODES', () => {
        expect([...sharedEsm.BUILTIN_VISUALIZER_MODE_IDS].sort()).toEqual([...BUILTIN_VISUALIZER_MODES].sort());
        expect([...sharedCjs.BUILTIN_VISUALIZER_MODE_IDS].sort()).toEqual([...BUILTIN_VISUALIZER_MODES].sort());
    });
});
