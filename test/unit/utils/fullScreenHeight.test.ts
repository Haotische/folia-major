import { describe, expect, it } from 'vitest';
import { resolveFullScreenHeight } from '../../../src/utils/fullScreenHeight';

// test/unit/utils/fullScreenHeight.test.ts
// iOS standalone 下 fixed 全屏背景层的高度短缺（真机实测 874pt 屏只给 812pt）只能靠
// window.screen 实测补：竖屏取 screen.height、横屏取 screen.width（iOS 上 screen 宽高是
// 物理屏的竖屏常量、不随旋转互换）。干预范围刻意收窄：只有 standalone 且屏高大于视口高时
// 才返回高度，其余（桌面窗口、普通浏览器标签）一律 null、保持纯 CSS 行为。

describe('resolveFullScreenHeight', () => {
    it('returns the portrait screen height when a standalone viewport stops short', () => {
        // iPhone 17 竖屏实测口径：屏 402×874，视口高 812。
        expect(resolveFullScreenHeight({
            screenWidth: 402, screenHeight: 874, innerWidth: 402, innerHeight: 812, standalone: true,
        })).toBe(874);
    });

    it('uses screen.width as the screen height in landscape (iOS screen size never rotates)', () => {
        expect(resolveFullScreenHeight({
            screenWidth: 402, screenHeight: 874, innerWidth: 874, innerHeight: 380, standalone: true,
        })).toBe(402);
    });

    it('stays out when the screen is not taller than the viewport', () => {
        expect(resolveFullScreenHeight({
            screenWidth: 402, screenHeight: 874, innerWidth: 402, innerHeight: 874, standalone: true,
        })).toBeNull();
        expect(resolveFullScreenHeight({
            screenWidth: 402, screenHeight: 874, innerWidth: 874, innerHeight: 402, standalone: true,
        })).toBeNull();
    });

    it('never intervenes outside standalone, even when the screen is taller than the window', () => {
        // 桌面窗口天然 screen.height > innerHeight（窗口小于显示器），不能把层拉到显示器高。
        expect(resolveFullScreenHeight({
            screenWidth: 1920, screenHeight: 1080, innerWidth: 1280, innerHeight: 800, standalone: false,
        })).toBeNull();
        expect(resolveFullScreenHeight({
            screenWidth: 402, screenHeight: 874, innerWidth: 402, innerHeight: 812, standalone: false,
        })).toBeNull();
    });
});
