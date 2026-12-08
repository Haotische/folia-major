import { describe, expect, it } from 'vitest';
import worker from '../../../worker/index';
import { corsPreflight, corsResponseHeaders, isAllowedCorsOrigin, withCors } from '../../../worker/cors';

// test/unit/worker/cors.test.ts
// The Capacitor app calls the Worker APIs from https://localhost, so only
// that origin gets CORS headers on /api/* answers and preflights. Any other
// origin gets nothing: a browser then blocks it from reading answers, which
// matters because the theme routes spend the deployer's own server key with
// no auth and no rate limiting. Static assets keep their original response.
// Recorded against the real entry fetch with a stubbed ASSETS binding; no
// request leaves the test.

const apiOrigin = 'https://folia-major.haotische.workers.dev';
const appOrigin = 'https://localhost';

const requestFrom = (origin: string | null, url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    if (origin) {
        headers.set('Origin', origin);
    }
    return new Request(url, { ...init, headers });
};

const stubEnv = () => ({
    ASSETS: {
        fetch: async () => new Response('<html></html>', {
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
        }),
    },
}) as unknown as Parameters<typeof worker.fetch>[1];

describe('isAllowedCorsOrigin', () => {
    it('allows only the Capacitor app origin', () => {
        expect(isAllowedCorsOrigin('https://localhost')).toBe(true);
        expect(isAllowedCorsOrigin('https://evil.example')).toBe(false);
        expect(isAllowedCorsOrigin(apiOrigin)).toBe(false);
        expect(isAllowedCorsOrigin(null)).toBe(false);
    });
});

describe('corsResponseHeaders', () => {
    it('reflects the app origin and allows the QQ session header', () => {
        const headers = corsResponseHeaders(requestFrom(appOrigin, `${apiOrigin}/api/qq/login/channels`));
        expect(headers['Access-Control-Allow-Origin']).toBe('https://localhost');
        expect(headers['Access-Control-Allow-Headers']).toContain('X-QQ-Session');
        expect(headers['Vary']).toBe('Origin');
    });

    it('is empty for any other origin', () => {
        expect(corsResponseHeaders(requestFrom('https://evil.example', `${apiOrigin}/api/qq/login/channels`))).toEqual({});
        expect(corsResponseHeaders(requestFrom(null, `${apiOrigin}/api/qq/login/channels`))).toEqual({});
    });
});

describe('withCors', () => {
    it('keeps status and body, adds the CORS headers, leaves the original alone', async () => {
        const request = requestFrom(appOrigin, `${apiOrigin}/api/qq/login/channels`);
        const original = Response.json({ code: 200 }, {
            status: 201,
            headers: { 'Content-Type': 'application/json; charset=utf-8', 'Retry-After': '30' },
        });
        const wrapped = withCors(request, original);
        expect(wrapped.status).toBe(201);
        expect(await wrapped.json()).toEqual({ code: 200 });
        expect(wrapped.headers.get('Access-Control-Allow-Origin')).toBe('https://localhost');
        expect(wrapped.headers.get('Access-Control-Allow-Methods')).toContain('OPTIONS');
        // 原响应自带的头一个不少：限流退避读的 Retry-After 必须原样留下来。
        expect(wrapped.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
        expect(wrapped.headers.get('Retry-After')).toBe('30');
        expect(original.headers.get('Access-Control-Allow-Origin')).toBeNull();
    });

    it('exposes Retry-After so the app can read the 429 backoff cross-origin', async () => {
        const request = requestFrom(appOrigin, `${apiOrigin}/api/qq/login/channels`);
        const wrapped = withCors(request, new Response(null, { status: 429, headers: { 'Retry-After': '30' } }));
        expect(wrapped.headers.get('Access-Control-Expose-Headers')).toContain('Retry-After');
        expect(wrapped.headers.get('Retry-After')).toBe('30');
    });

    it('returns a disallowed origin the response unchanged, with no CORS headers', async () => {
        const request = requestFrom('https://evil.example', `${apiOrigin}/api/generate-theme_openai`);
        const original = Response.json({ ok: true });
        const wrapped = withCors(request, original);
        expect(wrapped).toBe(original);
        expect(wrapped.headers.get('Access-Control-Allow-Origin')).toBeNull();
    });
});

describe('corsPreflight', () => {
    it('answers an app OPTIONS preflight with the CORS headers', () => {
        const answer = corsPreflight(requestFrom(appOrigin, `${apiOrigin}/api/qq/login/channels`, { method: 'OPTIONS' }));
        expect(answer).not.toBeNull();
        expect(answer?.headers.get('Access-Control-Allow-Origin')).toBe('https://localhost');
        expect(answer?.headers.get('Access-Control-Max-Age')).toBe('86400');
    });

    it('ignores OPTIONS outside /api/*, non-OPTIONS requests, and disallowed origins', () => {
        expect(corsPreflight(requestFrom(appOrigin, `${apiOrigin}/`, { method: 'OPTIONS' }))).toBeNull();
        expect(corsPreflight(requestFrom(appOrigin, `${apiOrigin}/api/qq/login/channels`))).toBeNull();
        expect(corsPreflight(requestFrom('https://evil.example', `${apiOrigin}/api/qq/login/channels`, { method: 'OPTIONS' }))).toBeNull();
    });
});

describe('worker entry fetch', () => {
    it('answers an app API preflight without touching the asset binding', async () => {
        const response = await worker.fetch(
            requestFrom(appOrigin, `${apiOrigin}/api/generate-theme_openai`, { method: 'OPTIONS' }),
            stubEnv(),
        );
        expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://localhost');
    });

    it('gives a disallowed origin no CORS headers on the preflight path', async () => {
        const response = await worker.fetch(
            requestFrom('https://evil.example', `${apiOrigin}/api/generate-theme_openai`, { method: 'OPTIONS' }),
            stubEnv(),
        );
        expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
    });

    it('adds CORS headers to an API error answer for the app origin', async () => {
        const response = await worker.fetch(
            requestFrom(appOrigin, `${apiOrigin}/api/segment-lyrics`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: 'not json',
            }),
            stubEnv(),
        );
        expect(response.status).toBe(500);
        expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://localhost');
    });

    it('leaves static asset answers without CORS headers', async () => {
        const response = await worker.fetch(requestFrom(appOrigin, `${apiOrigin}/`), stubEnv());
        expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
        expect(await response.text()).toBe('<html></html>');
    });
});
