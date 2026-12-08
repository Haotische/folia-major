// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Stores read localStorage at import time; see foliumUiRegistries.test.ts.
const storage = vi.hoisted(() => {
    const items = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: {
            getItem: (key: string) => items.get(key) ?? null,
            setItem: (key: string, value: string) => { items.set(key, String(value)); },
            removeItem: (key: string) => { items.delete(key); },
            clear: () => items.clear(),
            key: (index: number) => Array.from(items.keys())[index] ?? null,
            get length() { return items.size; },
        },
    });
    return items;
});

import {
    WEB_AI_API_KEY_STORAGE_KEY,
    WEB_AI_API_MODEL_STORAGE_KEY,
    WEB_AI_API_TEMPERATURE_STORAGE_KEY,
    WEB_AI_API_URL_STORAGE_KEY,
    WEB_AI_PROVIDER_PRESET_STORAGE_KEY,
    getWebAiUserConfig,
    useWebAiSettingsStore,
} from '@/stores/useWebAiSettingsStore';

// test/unit/stores/webAiSettingsStore.test.ts
// The web build's AI connection: what the settings form saves is what the window hands our web
// route, the key stays in this browser's localStorage under its own keys, and no key saved means
// no user config at all (the deployment's own connection answers instead).

const SAVED = {
    presetId: 'deepseek',
    apiKey: '  user-key  ',
    apiUrl: 'https://api.deepseek.com',
    model: 'deepseek-chat',
    temperature: '0.9',
};

beforeEach(() => {
    storage.clear();
    useWebAiSettingsStore.getState().resetWebAiSettings();
});

describe('useWebAiSettingsStore', () => {
    it('starts empty, and an empty store hands out no user config', () => {
        const state = useWebAiSettingsStore.getState();
        expect(state.presetId).toBe('');
        expect(state.apiKey).toBe('');
        expect(getWebAiUserConfig()).toBeNull();
    });

    it('saves every field under its own storage key', () => {
        useWebAiSettingsStore.getState().saveWebAiSettings(SAVED);

        expect(storage.get(WEB_AI_PROVIDER_PRESET_STORAGE_KEY)).toBe('deepseek');
        expect(storage.get(WEB_AI_API_KEY_STORAGE_KEY)).toBe(SAVED.apiKey);
        expect(storage.get(WEB_AI_API_URL_STORAGE_KEY)).toBe('https://api.deepseek.com');
        expect(storage.get(WEB_AI_API_MODEL_STORAGE_KEY)).toBe('deepseek-chat');
        expect(storage.get(WEB_AI_API_TEMPERATURE_STORAGE_KEY)).toBe('0.9');
        const state = useWebAiSettingsStore.getState();
        expect(state.apiKey).toBe(SAVED.apiKey);
        expect(state.model).toBe('deepseek-chat');
    });

    it('builds the user config trimmed, with the temperature as a number', () => {
        useWebAiSettingsStore.getState().saveWebAiSettings(SAVED);

        expect(getWebAiUserConfig()).toEqual({
            apiKey: 'user-key',
            apiUrl: 'https://api.deepseek.com',
            model: 'deepseek-chat',
            temperature: 0.9,
        });
    });

    it('leaves blank fields and an unusable temperature out of the user config', () => {
        useWebAiSettingsStore.getState().saveWebAiSettings({
            presetId: 'deepseek', apiKey: 'user-key', apiUrl: '', model: '', temperature: '9',
        });

        expect(getWebAiUserConfig()).toEqual({ apiKey: 'user-key' });
    });

    it('clearing the key removes it from storage and hands out no config, keeping the rest', () => {
        useWebAiSettingsStore.getState().saveWebAiSettings(SAVED);
        useWebAiSettingsStore.getState().clearWebAiApiKey();

        expect(storage.has(WEB_AI_API_KEY_STORAGE_KEY)).toBe(false);
        expect(useWebAiSettingsStore.getState().apiKey).toBe('');
        expect(useWebAiSettingsStore.getState().apiUrl).toBe('https://api.deepseek.com');
        expect(getWebAiUserConfig()).toBeNull();
    });

    it('reset empties every field and every storage key', () => {
        useWebAiSettingsStore.getState().saveWebAiSettings(SAVED);
        useWebAiSettingsStore.getState().resetWebAiSettings();

        expect(storage.size).toBe(0);
        expect(getWebAiUserConfig()).toBeNull();
    });
});
