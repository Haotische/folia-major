// src/stores/useWebAiSettingsStore.ts
// The web build's own AI connection: provider preset, API key, address, model and temperature.
// The desktop app keeps these in its main process (electron/aiCredentialStore.cjs); the web build
// has no main process, so they live in this browser's localStorage instead, and the window hands
// them to our own web route with each ask (services/aiText.ts), which forwards them to the
// provider and keeps nothing.
//
// @note web_ai_* 是凭据与连接设置，不进外观配置导入导出（appearanceCodec / visualConfigTransfer）、
// 不进同步快照（services/sync/settingsSnapshot）：配置码和同步文档会离开这台设备，API Key 不能
// 跟着走。这是凭据类键的既定处理（同 navidrome 密码、同步 token），不要按
// settings-feature-integration「视觉设置必须进导入导出」的规则把它们补进去。

import { create } from 'zustand';

import { getStoredString, removeStoredKey, setStoredString } from './storagePrimitives';

export const WEB_AI_PROVIDER_PRESET_STORAGE_KEY = 'web_ai_provider_preset';
export const WEB_AI_API_KEY_STORAGE_KEY = 'web_ai_api_key';
export const WEB_AI_API_URL_STORAGE_KEY = 'web_ai_api_url';
export const WEB_AI_API_MODEL_STORAGE_KEY = 'web_ai_api_model';
export const WEB_AI_API_TEMPERATURE_STORAGE_KEY = 'web_ai_api_temperature';

/** The values the web AI settings form holds, as they are saved. A blank model or temperature stands for the provider's default. */
export type WebAiSettingsValues = {
    presetId: string;
    apiKey: string;
    apiUrl: string;
    model: string;
    temperature: string;
};

/** What the window hands our own web route for one ask: the user's own connection, key included. */
export type WebAiUserConfig = {
    apiKey: string;
    apiUrl?: string;
    model?: string;
    temperature?: number;
};

type WebAiSettingsState = WebAiSettingsValues & {
    saveWebAiSettings: (values: WebAiSettingsValues) => void;
    clearWebAiApiKey: () => void;
    resetWebAiSettings: () => void;
};

const persistValue = (key: string, value: string) => {
    if (value) {
        setStoredString(key, value);
    } else {
        removeStoredKey(key);
    }
};

const persistValues = (values: WebAiSettingsValues) => {
    persistValue(WEB_AI_PROVIDER_PRESET_STORAGE_KEY, values.presetId);
    persistValue(WEB_AI_API_KEY_STORAGE_KEY, values.apiKey);
    persistValue(WEB_AI_API_URL_STORAGE_KEY, values.apiUrl);
    persistValue(WEB_AI_API_MODEL_STORAGE_KEY, values.model);
    persistValue(WEB_AI_API_TEMPERATURE_STORAGE_KEY, values.temperature);
};

export const useWebAiSettingsStore = create<WebAiSettingsState>((set) => ({
    presetId: getStoredString(WEB_AI_PROVIDER_PRESET_STORAGE_KEY, ''),
    apiKey: getStoredString(WEB_AI_API_KEY_STORAGE_KEY, ''),
    apiUrl: getStoredString(WEB_AI_API_URL_STORAGE_KEY, ''),
    model: getStoredString(WEB_AI_API_MODEL_STORAGE_KEY, ''),
    temperature: getStoredString(WEB_AI_API_TEMPERATURE_STORAGE_KEY, ''),
    saveWebAiSettings: (values) => {
        persistValues(values);
        set({ ...values });
    },
    // Clearing is its own action, as on the desktop form: the saved key goes at once, not on save.
    clearWebAiApiKey: () => {
        removeStoredKey(WEB_AI_API_KEY_STORAGE_KEY);
        set({ apiKey: '' });
    },
    resetWebAiSettings: () => {
        const empty: WebAiSettingsValues = { presetId: '', apiKey: '', apiUrl: '', model: '', temperature: '' };
        persistValues(empty);
        set({ ...empty });
    },
}));

/**
 * The connection the saved web settings describe, for one ask: null while no key is saved, which
 * is what sends the caller back to the deployment's own route and key. Blank fields are left out
 * so the route can fall back to the deployment's value for each one on its own.
 */
export const getWebAiUserConfig = (): WebAiUserConfig | null => {
    const { apiKey, apiUrl, model, temperature } = useWebAiSettingsStore.getState();
    const key = apiKey.trim();
    if (!key) {
        return null;
    }
    const parsedTemperature = Number.parseFloat(temperature);
    return {
        apiKey: key,
        ...(apiUrl.trim() ? { apiUrl: apiUrl.trim() } : {}),
        ...(model.trim() ? { model: model.trim() } : {}),
        ...(Number.isFinite(parsedTemperature) && parsedTemperature >= 0 && parsedTemperature <= 2
            ? { temperature: parsedTemperature }
            : {}),
    };
};
