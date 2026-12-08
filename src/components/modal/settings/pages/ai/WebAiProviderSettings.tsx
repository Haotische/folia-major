import React from 'react';
import { Zap } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { AI_PROVIDER_PRESETS, canRunWebAiConnectionTest, modelAlwaysThinks, resolveWebAiConnection, retiredModelHint, runWebAiConnectionTest, type WebAiUserConfig } from '../../../../../services/aiText';
import { useWebAiSettingsStore, type WebAiSettingsValues } from '../../../../../stores/useWebAiSettingsStore';
import { Button, Group, NumberField, Reveal, Row, Select, TextField, Value, option, parseNumberText, type SettingsGroupDef, type SettingsOptionDef } from '../../kit';
import { AiConnectionTestReply, AiConnectionTestStatus } from '../AiConnectionTest';

// src/components/modal/settings/pages/ai/WebAiProviderSettings.tsx
// The web build's half of the AI 服务 page: the same one connection every AI feature reads, held
// in this browser's localStorage (stores/useWebAiSettingsStore) instead of a main process, and
// limited to the OpenAI-compatible providers — the only protocol our web routes speak, and the
// only one a route can forward a handed-in key to. Gemini stays desktop-only here. The group id
// stays `electronSettings`: commands and links name that anchor on both platforms; the group is
// drawn only on the web (its `available`), the desktop group's options only in Electron, so the
// settings search lists each platform's own rows.

const isWebRuntime = () => typeof window === 'undefined' || !window.electron;

const WEB_AI: SettingsGroupDef = { id: 'electronSettings', titleKey: 'options.aiServiceProviders', available: isWebRuntime };
const O = {
    provider: option(WEB_AI, 'webAiProvider', 'options.aiProvider'),
    endpoint: option(WEB_AI, 'webAiEndpoint', 'options.aiEndpoint'),
    key: option(WEB_AI, 'webOpenaiApiKey', 'options.aiApiKey'),
    url: option(WEB_AI, 'webOpenaiApiUrl', 'options.aiApiUrl'),
    model: option(WEB_AI, 'webAiModel', 'options.aiModel'),
    temperature: option(WEB_AI, 'webOpenaiApiTemperature', 'options.openaiApiTemperature'),
};
export const WEB_AI_SETTINGS_OPTIONS: SettingsOptionDef[] = Object.values(O);

/** The providers the web form offers: the OpenAI-compatible presets, custom last among them. */
const WEB_PRESETS = AI_PROVIDER_PRESETS.filter(preset => preset.protocol === 'openai');

/** Host name of an address, lower case; empty when it is not a URL. */
const hostOf = (url: string) => {
    try {
        return new URL(url).hostname.toLowerCase();
    } catch {
        return '';
    }
};

/**
 * Where an address sends its requests, for telling whether it is one of a provider's sites: origin
 * and path as the request completes them (no trailing slash, `/chat/completions` left off, an
 * empty path read as `/v1`), so a host with and without `/v1` is the same site.
 */
const requestAddressOf = (url: string) => {
    try {
        const parsed = new URL(url.trim());
        const path = parsed.pathname.replace(/\/+$/, '').replace(/\/(?:chat\/completions|messages)$/, '');
        return `${parsed.protocol}//${parsed.host.toLowerCase()}${path || '/v1'}`;
    } catch {
        return '';
    }
};

const MANUAL_MODEL = '__manual_model__';

const WebAiProviderSettings: React.FC = () => {
    const { t } = useTranslation();
    const saved = useWebAiSettingsStore(useShallow(state => ({
        presetId: state.presetId,
        apiKey: state.apiKey,
        apiUrl: state.apiUrl,
        model: state.model,
        temperature: state.temperature,
    })));
    const saveWebAiSettings = useWebAiSettingsStore(state => state.saveWebAiSettings);
    const clearWebAiApiKey = useWebAiSettingsStore(state => state.clearWebAiApiKey);
    // The form edits a draft; the store changes on save (and on clear, which is its own action).
    const [draft, setDraft] = React.useState<WebAiSettingsValues>(saved);
    const [saveStatus, setSaveStatus] = React.useState<'idle' | 'saved'>('idle');
    const [manualModel, setManualModel] = React.useState(false);
    const [running, setRunning] = React.useState(false);
    const [result, setResult] = React.useState<AiConnectionTestResult | null>(null);
    const requestSeqRef = React.useRef(0);
    const saveTimerRef = React.useRef<number | undefined>(undefined);

    const setAi = (patch: Partial<WebAiSettingsValues>) => setDraft(previous => ({ ...previous, ...patch }));

    const connection = resolveWebAiConnection({ presetId: draft.presetId, apiUrl: draft.apiUrl, model: draft.model });
    const preset = WEB_PRESETS.find(value => value.id === connection.presetId) ?? WEB_PRESETS[WEB_PRESETS.length - 1];
    const adapter = AI_PROVIDER_PRESETS.find(value => value.id === connection.adapterId) ?? preset;
    // The stored address decides the site (a built-in preset is only shown while the address is
    // one of its hosts); nothing stored is the preset's default site.
    const apiUrl = preset.id === 'custom' ? draft.apiUrl : draft.apiUrl.trim() || preset.baseUrl;
    const resolved = resolveWebAiConnection({ presetId: preset.id, apiUrl, model: draft.model });
    const temperature = adapter.temperature;

    const sites = preset.id === 'custom' ? [] : preset.endpoints;
    const siteHost = hostOf(apiUrl);
    const site = sites.find(endpoint => requestAddressOf(endpoint.baseUrl) === requestAddressOf(apiUrl));
    const unlistedAddress = sites.length > 0 && !site;
    const siteOptions = [
        ...(site ? [] : [{ value: '', label: siteHost || apiUrl }]),
        ...sites.map(endpoint => ({ value: endpoint.id, label: t('options.aiEndpoint_' + endpoint.id) })),
    ];

    const retired = retiredModelHint(resolved.adapterId, resolved.model);
    const alwaysThinks = modelAlwaysThinks(resolved.adapterId, resolved.model);

    const parsedTemperature = parseNumberText(draft.temperature);
    const testConfig: WebAiUserConfig = {
        apiKey: draft.apiKey.trim(),
        ...(apiUrl.trim() ? { apiUrl: apiUrl.trim() } : {}),
        ...(draft.model.trim() ? { model: draft.model.trim() } : {}),
        ...(parsedTemperature !== null && parsedTemperature >= 0 && parsedTemperature <= 2
            ? { temperature: parsedTemperature }
            : {}),
    };
    // A blank model is fine where the provider has a default one; a key is not — on the web the
    // form holds the key itself, so there is no saved one behind a blank field to fall back to.
    const connectionReady = Boolean(resolved.model) && Boolean(testConfig.apiKey)
        && (preset.id !== 'custom' || Boolean(apiUrl.trim()));

    // Editing the connection fields makes an old test result misleading, so drop it (and any
    // reply still in flight) when they change, as the desktop test does.
    React.useEffect(() => {
        requestSeqRef.current += 1;
        setRunning(false);
        setResult(null);
    }, [preset.id, draft.apiKey, apiUrl, draft.model]);
    React.useEffect(() => () => {
        requestSeqRef.current += 1;
        window.clearTimeout(saveTimerRef.current);
    }, []);

    const selectProvider = (id: string) => {
        const next = WEB_PRESETS.find(value => value.id === id);
        if (!next || next.id === preset.id) return;
        setManualModel(false);
        setAi({
            presetId: next.id,
            // Prefilled with the provider's recommended model, so a typed key can be tested right away.
            // Custom keeps the address in use, so an address the presets do not list can be edited
            // there rather than typed again.
            apiUrl: next.id === 'custom' ? draft.apiUrl : next.baseUrl,
            model: next.recommendedModel ?? '',
        });
    };

    const handleSave = () => {
        saveWebAiSettings({
            presetId: preset.id,
            apiKey: draft.apiKey.trim(),
            apiUrl,
            model: draft.model.trim(),
            temperature: draft.temperature,
        });
        setSaveStatus('saved');
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = window.setTimeout(() => setSaveStatus('idle'), 2000);
    };

    const handleClearKey = () => {
        clearWebAiApiKey();
        setAi({ apiKey: '' });
    };

    const runTest = async () => {
        if (running || !canRunWebAiConnectionTest()) {
            return;
        }
        const seq = requestSeqRef.current + 1;
        requestSeqRef.current = seq;
        setRunning(true);
        setResult(null);
        const next = await runWebAiConnectionTest(testConfig);
        if (requestSeqRef.current !== seq) {
            return;
        }
        setResult(next);
        setRunning(false);
    };

    // The model picker: the preset's suggestions and manual entry. The web build cannot list a
    // provider's models without handing the key to a route for that alone, so there is no fetch.
    const modelOptions = [
        { value: '', label: draft.model.trim() ? t('options.aiModelChoose') : resolved.model ? t('options.aiModelDefault', { model: resolved.model }) : t('options.aiModelChoose') },
        ...(preset.suggestedModels ?? []).map(id => ({ value: id, label: id })),
    ];
    if (draft.model.trim() && !modelOptions.some(entry => entry.value === draft.model.trim())) {
        modelOptions.splice(1, 0, { value: draft.model.trim(), label: draft.model.trim() });
    }
    modelOptions.push({ value: MANUAL_MODEL, label: t('options.aiModelManual') });

    return (
        <Group def={WEB_AI}>
            <Row option={O.provider}>
                <Select value={preset.id} options={WEB_PRESETS.map(value => ({ value: value.id, label: t('options.aiProvider_' + value.id) }))} onChange={selectProvider} />
            </Row>
            {sites.length > 1 && (
                <Row option={O.endpoint}>
                    <Select value={site?.id ?? ''} options={siteOptions} onChange={id => {
                        const next = sites.find(endpoint => endpoint.id === id);
                        if (next) setAi({ apiUrl: next.baseUrl });
                    }} />
                </Row>
            )}
            {unlistedAddress && (
                <Row sub option={O.url} hint={t('options.aiApiUrlUnlistedDesc')}>
                    <Value tip={apiUrl}>{apiUrl}</Value>
                </Row>
            )}
            {preset.id === 'custom' && (
                <Row option={O.url}>
                    <TextField value={draft.apiUrl} onChange={value => setAi({ apiUrl: value })} placeholder={preset.baseUrl} />
                </Row>
            )}
            <Row option={O.key} hint={t('options.aiApiKeyWebDesc')}>
                <span className="flex min-w-0 items-center gap-2">
                    <TextField type="password" value={draft.apiKey} onChange={value => setAi({ apiKey: value })} />
                    {saved.apiKey && <Button onClick={handleClearKey}>{t('options.aiApiKeyClear')}</Button>}
                </span>
            </Row>
            <Row option={O.model}>
                <Select
                    value={manualModel ? MANUAL_MODEL : draft.model.trim()}
                    options={modelOptions}
                    onChange={value => {
                        setManualModel(value === MANUAL_MODEL);
                        if (value !== MANUAL_MODEL) setAi({ model: value });
                    }}
                />
            </Row>
            {manualModel && (
                <Row sub label={t('options.aiModelManual')}>
                    <TextField value={draft.model} onChange={value => setAi({ model: value })} placeholder={resolved.model || t('options.aiModelPlaceholder')} />
                </Row>
            )}
            {retired && <Row notice={t('options.aiModelRetired', { model: retired.model, replacement: retired.replacement })} />}
            {alwaysThinks && <Row notice={t('options.aiModelAlwaysThinks')} />}
            {/* Shown only for providers that are sent a temperature, with their own range. */}
            <Reveal when={Boolean(temperature)}>
                <Row option={O.temperature} note={t('options.aiTemperatureNote')} hint={temperature ? t(adapter.temperaturePerModel ? 'options.aiTemperaturePerModelDesc' : 'options.aiTemperatureRangeDesc', temperature) : undefined}>
                    <NumberField value={parseNumberText(draft.temperature)}
                        onChange={value => setAi({ temperature: value === null ? '' : String(value) })}
                        min={temperature?.min ?? 0} max={temperature?.max ?? 2} step={0.1} placeholder="0.7" />
                </Row>
            </Reveal>
            <Row
                label={result && <AiConnectionTestStatus result={result} />}
                below={result && <AiConnectionTestReply result={result} />}
            >
                {saveStatus === 'saved' && <Value>{t('options.settingsSaved')}</Value>}
                <Button icon={Zap} tip={t('options.aiTestConnectionWebDesc')} onClick={() => void runTest()} disabled={running || !connectionReady}>
                    {t(running ? 'options.aiTestRunning' : 'options.aiTestConnection')}
                </Button>
                <Button variant="primary" onClick={handleSave} disabled={!connectionReady}>
                    {t('options.save')}
                </Button>
            </Row>
            {/* 这一份是所有 AI 功能共用的，不是某一个风格自己的。 */}
            <Row notice={t('options.aiServiceDesc')} />
            <Row notice={t('options.aiServiceWebDesc')} />
        </Group>
    );
};

export default WebAiProviderSettings;
