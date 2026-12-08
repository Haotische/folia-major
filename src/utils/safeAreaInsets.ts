// The device safe-area insets (notch, Dynamic Island, home indicator) as pixel values.
// env() only exists in CSS, so a hidden probe element carries the insets as padding and
// getComputedStyle resolves them to pixels. The probe is created once and the values are
// cached until the next resize: on a given device the insets only change with rotation.

export type SafeAreaInsets = { top: number; right: number; bottom: number; left: number };

export const NO_SAFE_AREA_INSETS: SafeAreaInsets = { top: 0, right: 0, bottom: 0, left: 0 };

let probe: HTMLDivElement | null = null;
let cached: SafeAreaInsets | null = null;

const readInset = (value: string): number => {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

export const getSafeAreaInsets = (): SafeAreaInsets => {
    if (cached) return cached;
    if (typeof window === 'undefined' || typeof document === 'undefined') return NO_SAFE_AREA_INSETS;
    if (!probe) {
        const body = document.querySelector('body');
        if (!body) return NO_SAFE_AREA_INSETS;
        probe = document.createElement('div');
        probe.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;'
            + 'padding-top:env(safe-area-inset-top,0px);padding-right:env(safe-area-inset-right,0px);'
            + 'padding-bottom:env(safe-area-inset-bottom,0px);padding-left:env(safe-area-inset-left,0px);';
        body.appendChild(probe);
        window.addEventListener('resize', () => { cached = null; });
    }
    const style = window.getComputedStyle(probe);
    cached = {
        top: readInset(style.paddingTop),
        right: readInset(style.paddingRight),
        bottom: readInset(style.paddingBottom),
        left: readInset(style.paddingLeft),
    };
    return cached;
};
