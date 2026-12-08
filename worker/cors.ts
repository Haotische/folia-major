// worker/cors.ts
// CORS for the Cloudflare Worker's /api/* routes.
//
// Only one cross-origin caller exists: the Capacitor app, whose pages are
// served from https://localhost. The PWA runs on the Worker's own origin and
// never triggers CORS. Any other origin gets no CORS headers, so a browser
// blocks it from reading answers.
//
// The allowlist matters because two of these routes spend the deployer's own
// server key with no auth and no rate limiting (Gemini/OpenAI theme
// generation, lyric segmentation): with `Access-Control-Allow-Origin: *` any
// third-party page could call them from its visitors' browsers and burn the
// deployer's AI quota. Non-browser clients (curl etc.) are unaffected by CORS
// either way; this only closes the browser path.

/** The only cross-origin caller: the Capacitor app's WebView origin. */
const ALLOWED_CORS_ORIGIN = 'https://localhost';

const corsHeaderValues: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET,OPTIONS,PATCH,DELETE,POST,PUT',
    'Access-Control-Allow-Headers': [
        'X-CSRF-Token',
        'X-Requested-With',
        'Accept',
        'Accept-Version',
        'Content-Length',
        'Content-MD5',
        'Content-Type',
        'Date',
        'X-Api-Version',
        'KG-Rec',
        'KG-RC',
        'KG-CLIENTTIMEMS',
        'mid',
        'x-router',
        'X-QQ-Session',
    ].join(', '),
    // QQ 限流回 429 时只在 Retry-After 头里给退避秒数：跨域下 JS 默认读不到
    // 非安全列表的响应头，必须显式暴露，App 才能按后端要求的时长退避。
    'Access-Control-Expose-Headers': 'Retry-After',
    // 带 X-QQ-Session 的请求每次都要预检，缓存一天，避免每个请求多一次往返。
    'Access-Control-Max-Age': '86400',
};

/** Whether this request's Origin may read API answers cross-origin. */
export const isAllowedCorsOrigin = (origin: string | null): boolean =>
    origin === ALLOWED_CORS_ORIGIN;

/** CORS headers for this request's Origin; empty when the origin is not allowed. */
export const corsResponseHeaders = (request: Request): Record<string, string> => {
    const origin = request.headers.get('Origin');
    if (origin !== ALLOWED_CORS_ORIGIN) {
        return {};
    }
    return {
        'Access-Control-Allow-Origin': origin,
        'Vary': 'Origin',
        ...corsHeaderValues,
    };
};

/** Answer an OPTIONS preflight for an /api/* route; null when it is not one. */
export const corsPreflight = (request: Request): Response | null => {
    const url = new URL(request.url);
    if (request.method !== 'OPTIONS' || !url.pathname.startsWith('/api/')) {
        return null;
    }
    const headers = corsResponseHeaders(request);
    if (Object.keys(headers).length === 0) {
        return null;
    }
    return new Response(null, { headers });
};

/**
 * Copy a response, adding the CORS headers for an allowed Origin without
 * touching body or status; a disallowed Origin gets the response unchanged.
 */
export const withCors = (request: Request, response: Response): Response => {
    const headers = corsResponseHeaders(request);
    if (Object.keys(headers).length === 0) {
        return response;
    }
    const out = new Headers(response.headers);
    for (const [key, value] of Object.entries(headers)) {
        out.set(key, value);
    }
    return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: out,
    });
};
