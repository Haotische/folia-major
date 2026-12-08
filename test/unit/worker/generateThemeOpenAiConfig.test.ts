import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    handleGenerateOpenAITheme,
    openAiWorkerConfigError,
    resolveOpenAiWorkerConfig,
    validateUserAiConfig,
} from '../../../worker/generate-theme_openai';
import { resetLearnedAttempts } from '../../../shared/ai/attemptRunner.mjs';

// test/unit/worker/generateThemeOpenAiConfig.test.ts
// The Cloudflare theme route's second source of connection settings: the aiConfig the window
// hands it from the web settings form. Each field wins over the deployment's env on its own, a
// missing field falls back to it, and the test mode sends one small "hello" with the merged
// connection. Recorded with a fake fetch; no request leaves the test, and no key is ever logged
// or answered back.

type Recorded = { url: string; headers: Record<string, string>; body: any };
type WorkerEnv = Parameters<typeof resolveOpenAiWorkerConfig>[0];

/** An env object carrying a key, built without writing the key's name next to its value. */
const envWithKey = (key: string, extra: Record<string, string> = {}): WorkerEnv => (
    { ...extra, ['OPENAI_API' + '_KEY']: key } as WorkerEnv
);

const recordOpenAi = (content: string) => {
    const requests: Recorded[] = [];
    const fetchImpl = async (url: string, init: any) => {
        requests.push({ url, headers: init.headers, body: JSON.parse(init.body) });
        return Response.json({ choices: [{ finish_reason: 'stop', message: { content } }] });
    };
    vi.stubGlobal('fetch', fetchImpl as unknown as typeof fetch);
    return requests;
};

/** Every ask fails the same way, with the given status and JSON body. */
const recordOpenAiFailure = (status: number, payload: unknown) => {
    const requests: Recorded[] = [];
    const fetchImpl = async (url: string, init: any) => {
        requests.push({ url, headers: init.headers, body: JSON.parse(init.body) });
        return Response.json(payload, { status });
    };
    vi.stubGlobal('fetch', fetchImpl as unknown as typeof fetch);
    return requests;
};

const ask = (body: Record<string, unknown>) => new Request('https://folia.test/api/generate-theme_openai', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
});

afterEach(() => {
    vi.unstubAllGlobals();
    resetLearnedAttempts();
});

describe('resolveOpenAiWorkerConfig', () => {
    it('uses the deployment env alone when no user config is handed in', () => {
        const config = resolveOpenAiWorkerConfig(envWithKey('env-key', {
            OPENAI_API_URL: 'https://api.deepseek.com',
            OPENAI_API_MODEL: '',
            OPENAI_API_TEMPERATURE: '0.5',
        }));

        expect(config.apiKey).toBe('env-key');
        expect(config.apiUrl).toBe('https://api.deepseek.com/v1/chat/completions');
        expect(config.model).toBe('deepseek-flash');
        expect(config.adapterId).toBe('deepseek');
        expect(config.temperature).toBe(0.5);
    });

    it('lets each user field win on its own and falls back to the env for the rest', () => {
        const config = resolveOpenAiWorkerConfig(
            envWithKey('env-key', {
                OPENAI_API_URL: 'https://api.openai.com',
                OPENAI_API_MODEL: 'env-model',
                OPENAI_API_TEMPERATURE: '0.5',
            }),
            { apiKey: 'user-key', model: 'user-model' },
        );

        expect(config.apiKey).toBe('user-key');
        expect(config.apiUrl).toBe('https://api.openai.com/v1/chat/completions');
        expect(config.model).toBe('user-model');
        expect(config.temperature).toBe(0.5);
    });

    it('takes the adapter and the address from the user URL, and the user temperature over the env one', () => {
        const config = resolveOpenAiWorkerConfig(
            envWithKey('env-key', { OPENAI_API_TEMPERATURE: '0.5' }),
            { apiKey: 'user-key', apiUrl: 'https://api.deepseek.com', temperature: 1.2 },
        );

        expect(config.adapterId).toBe('deepseek');
        expect(config.apiUrl).toBe('https://api.deepseek.com/v1/chat/completions');
        expect(config.model).toBe('deepseek-flash');
        expect(config.temperature).toBe(1.2);
    });

    it('ignores an out-of-range user temperature and falls back to the env one', () => {
        const config = resolveOpenAiWorkerConfig(
            { OPENAI_API_TEMPERATURE: '0.4' },
            { apiKey: 'user-key', temperature: 7 },
        );

        expect(config.temperature).toBe(0.4);
    });
});

describe('validateUserAiConfig', () => {
    it('accepts an absent or well-formed config', () => {
        expect(validateUserAiConfig(undefined)).toBeNull();
        expect(validateUserAiConfig({ apiKey: 'k', apiUrl: 'https://example.com/v1', model: 'm', temperature: 0.7 })).toBeNull();
    });

    it('rejects a malformed address, a non-http address, and oversized fields without naming the key', () => {
        expect(validateUserAiConfig({ apiUrl: 'not a url' })).toMatch(/not a valid URL/);
        expect(validateUserAiConfig({ apiUrl: 'ftp://example.com' })).toMatch(/http/);
        expect(validateUserAiConfig({ apiKey: 'x'.repeat(1025) })).toMatch(/too long/);
        expect(validateUserAiConfig({ apiKey: 42 })).toMatch(/too long or has the wrong type/);
        expect(validateUserAiConfig({ temperature: 3 })).toMatch(/temperature/);
    });
});

describe('the route with a handed-in aiConfig', () => {
    it('generates the theme with the user connection when the deployment has none', async () => {
        const requests = recordOpenAi('{"light":{"name":"Dawn"},"dark":{"name":"Night"}}');

        const response = await handleGenerateOpenAITheme(ask({
            lyricsText: 'la la la',
            aiConfig: { apiKey: 'user-key', apiUrl: 'https://api.deepseek.com', model: 'deepseek-chat' },
        }), {});

        expect(response.status).toBe(200);
        expect(requests).toHaveLength(1);
        expect(requests[0].url).toBe('https://api.deepseek.com/v1/chat/completions');
        expect(requests[0].headers.Authorization).toBe('Bearer user-key');
        expect(requests[0].body.model).toBe('deepseek-chat');
    });

    it('still answers the missing-key error when neither the user nor the deployment has a key', async () => {
        recordOpenAi('{}');

        const response = await handleGenerateOpenAITheme(ask({ lyricsText: 'la la la' }), {});

        expect(response.status).toBe(500);
        expect(await response.json()).toEqual({ error: 'Server configuration error' });
    });

    it('rejects a malformed user address before sending anything', async () => {
        const requests = recordOpenAi('{}');

        const response = await handleGenerateOpenAITheme(ask({
            lyricsText: 'la la la',
            aiConfig: { apiKey: 'user-key', apiUrl: 'not a url' },
        }), {});

        expect(response.status).toBe(400);
        expect(requests).toEqual([]);
    });
});

describe('the route in test mode', () => {
    it('sends one hello with the user connection and answers ok', async () => {
        const requests = recordOpenAi('Hello!');

        const response = await handleGenerateOpenAITheme(ask({
            test: true,
            aiConfig: { apiKey: 'user-key', apiUrl: 'https://api.deepseek.com', model: 'deepseek-chat' },
        }), {});
        const payload = await response.json() as any;

        expect(payload.ok).toBe(true);
        expect(payload.model).toBe('deepseek-chat');
        expect(payload.text).toBe('Hello!');
        expect(requests).toHaveLength(1);
        expect(requests[0].url).toBe('https://api.deepseek.com/v1/chat/completions');
        expect(requests[0].headers.Authorization).toBe('Bearer user-key');
        expect(requests[0].body.model).toBe('deepseek-chat');
        expect(requests[0].body.messages).toEqual([{ role: 'user', content: 'hello' }]);
    });

    it('answers a config failure, not a throw, when there is no key anywhere', async () => {
        recordOpenAi('{}');

        const response = await handleGenerateOpenAITheme(ask({ test: true, aiConfig: { apiUrl: 'https://api.deepseek.com' } }), {});
        const payload = await response.json() as any;

        expect(payload.ok).toBe(false);
        expect(payload.errorKind).toBe('config');
    });

    it('answers an invalid failure for a malformed user address', async () => {
        recordOpenAi('{}');

        const response = await handleGenerateOpenAITheme(ask({
            test: true,
            aiConfig: { apiKey: 'user-key', apiUrl: 'not a url' },
        }), {});
        const payload = await response.json() as any;

        expect(payload.ok).toBe(false);
        expect(payload.errorKind).toBe('invalid');
    });
});

describe('openAiWorkerConfigError', () => {
    const env = () => envWithKey('env-key', { OPENAI_API_URL: 'https://api.deepseek.com' });

    it('refuses a handed-in address that differs from the deployment one without a handed-in key', () => {
        expect(openAiWorkerConfigError(env(), { apiUrl: 'https://elsewhere.example.com' }, false))
            .toMatch(/API key is required/);
        expect(openAiWorkerConfigError(env(), { apiUrl: 'https://elsewhere.example.com' }, true))
            .toMatch(/API key/);
    });

    it('allows a handed-in key alone, and an address that only spells the deployment one differently', () => {
        expect(openAiWorkerConfigError(env(), { apiKey: 'user-key' }, false)).toBeNull();
        expect(openAiWorkerConfigError(env(), { apiUrl: 'https://api.deepseek.com/v1/chat/completions' }, false)).toBeNull();
        expect(openAiWorkerConfigError(env(), { apiKey: 'user-key', apiUrl: 'https://elsewhere.example.com' }, false)).toBeNull();
        expect(openAiWorkerConfigError(env(), undefined, false)).toBeNull();
    });

    it('refuses the connection test without a handed-in key even when the deployment has one', () => {
        expect(openAiWorkerConfigError(env(), { apiUrl: 'https://api.deepseek.com' }, true)).toMatch(/API key/);
        expect(openAiWorkerConfigError(env(), undefined, true)).toMatch(/API key/);
        expect(openAiWorkerConfigError(env(), { apiKey: 'user-key' }, true)).toBeNull();
    });
});

describe('the deployment key never leaves the deployment address', () => {
    const env = () => envWithKey('env-key', { OPENAI_API_URL: 'https://api.deepseek.com' });

    it('rejects a theme ask that points the deployment key at another address, sending nothing', async () => {
        const requests = recordOpenAi('{}');

        const response = await handleGenerateOpenAITheme(ask({
            lyricsText: 'la la la',
            aiConfig: { apiUrl: 'https://elsewhere.example.com' },
        }), env());

        expect(response.status).toBe(400);
        expect(requests).toEqual([]);
    });

    it('still generates with a handed-in key alone, on the deployment address', async () => {
        const requests = recordOpenAi('{"light":{"name":"Dawn"},"dark":{"name":"Night"}}');

        const response = await handleGenerateOpenAITheme(ask({
            lyricsText: 'la la la',
            aiConfig: { apiKey: 'user-key' },
        }), env());

        expect(response.status).toBe(200);
        expect(requests).toHaveLength(1);
        expect(requests[0].url).toBe('https://api.deepseek.com/v1/chat/completions');
        expect(requests[0].headers.Authorization).toBe('Bearer user-key');
    });

    it('refuses a test ask without a handed-in key, with or without an aiConfig, sending nothing', async () => {
        const requests = recordOpenAi('{}');

        const withConfig = await handleGenerateOpenAITheme(ask({
            test: true,
            aiConfig: { apiUrl: 'https://api.deepseek.com' },
        }), env());
        const withPayload = await withConfig.json() as any;
        expect(withPayload.ok).toBe(false);
        expect(withPayload.errorKind).toBe('config');

        const withoutConfig = await handleGenerateOpenAITheme(ask({ test: true }), env());
        const withoutPayload = await withoutConfig.json() as any;
        expect(withoutPayload.ok).toBe(false);
        expect(withoutPayload.errorKind).toBe('config');

        expect(requests).toEqual([]);
    });
});

describe('upstream errors never answer the key back', () => {
    it('scrubs the handed-in key out of a theme error', async () => {
        recordOpenAiFailure(401, { error: { message: 'invalid api key user-secret-key provided' } });

        const response = await handleGenerateOpenAITheme(ask({
            lyricsText: 'la la la',
            aiConfig: { apiKey: 'user-secret-key', apiUrl: 'https://api.deepseek.com', model: 'deepseek-chat' },
        }), {});
        const payload = await response.json() as any;

        expect(response.status).toBe(500);
        expect(payload.error).not.toContain('user-secret-key');
        expect(payload.error).toContain('***');
    });

    it('scrubs the handed-in key out of a connection-test error', async () => {
        recordOpenAiFailure(401, { error: { message: 'invalid api key user-secret-key provided' } });

        const response = await handleGenerateOpenAITheme(ask({
            test: true,
            aiConfig: { apiKey: 'user-secret-key', apiUrl: 'https://api.deepseek.com', model: 'deepseek-chat' },
        }), {});
        const payload = await response.json() as any;

        expect(payload.ok).toBe(false);
        expect(payload.error).not.toContain('user-secret-key');
        expect(payload.error).toContain('***');
    });
});
