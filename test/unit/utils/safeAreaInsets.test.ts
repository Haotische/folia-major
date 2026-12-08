// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { getSafeAreaInsets, NO_SAFE_AREA_INSETS } from '../../../src/utils/safeAreaInsets';

// jsdom does not implement env(safe-area-inset-*): the probe resolves every side to 0,
// which is also the desktop / no-notch answer.
describe('safe area insets', () => {
    it('reports zero insets where env() is unsupported', () => {
        expect(getSafeAreaInsets()).toEqual(NO_SAFE_AREA_INSETS);
    });
    it('caches the probe result between calls', () => {
        expect(getSafeAreaInsets()).toBe(getSafeAreaInsets());
    });
});
