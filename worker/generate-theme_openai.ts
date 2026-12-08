import { sendOpenAICompatibleRequest } from '../shared/openAICompatibleRequest.mjs';
import { budgetFor } from '../shared/ai/aiTasks.mjs';
import { runAttempts, walkAttempts } from '../shared/ai/attemptRunner.mjs';
import { MAX_ERROR_BODY_CHARS, buildCompatibleBody, exhaustedByReasoning, rejectsCompatibleParameter, withErrorHint } from '../shared/ai/compatibleBody.mjs';
import { getAiAdapter, resolveAiConnection } from '../shared/ai/providerRegistry.mjs';
import { sanitizeDualTheme } from '../shared/themeSanitizer.mjs';

type WorkerEnv = {
    OPENAI_API_KEY?: string;
    OPENAI_API_URL?: string;
    OPENAI_API_MODEL?: string;
    OPENAI_API_TEMPERATURE?: string;
};

/**
 * A connection the window hands this route with one ask: the listener's own, saved in their
 * browser by the web settings form. Each field wins over the deployment's env value on its own,
 * and a field left out falls back to it — with one limit on the key, which only ever travels to
 * the deployment's own address (see openAiWorkerConfigError). The key is only ever forwarded to
 * the provider — it is never logged and never stored here.
 */
type UserAiConfig = {
    apiKey?: unknown;
    apiUrl?: unknown;
    model?: unknown;
    temperature?: unknown;
};

/** The connection one ask runs on, after the user's values and the deployment's are merged. */
export type ResolvedOpenAiWorkerConfig = {
    apiKey: string;
    apiUrl: string;
    model: string;
    adapterId: string;
    temperature: number;
};

// The same field limits the desktop form's connection test validates against.
const USER_CONFIG_MAX_FIELD_CHARS = { apiKey: 1024, apiUrl: 2048, model: 256 };

const readUserConfigString = (value: unknown, maxLength: number): string => (
    typeof value === 'string' && value.length <= maxLength ? value.trim() : ''
);

/** Why a handed-in aiConfig cannot be used, or null when it can. Never names the key itself. */
export const validateUserAiConfig = (aiConfig: UserAiConfig | null | undefined): string | null => {
    if (aiConfig === undefined || aiConfig === null) {
        return null;
    }
    if (typeof aiConfig !== 'object') {
        return 'Invalid aiConfig.';
    }
    for (const field of ['apiKey', 'apiUrl', 'model'] as const) {
        const value = aiConfig[field];
        if (value !== undefined && (typeof value !== 'string' || value.length > USER_CONFIG_MAX_FIELD_CHARS[field])) {
            return 'A setting value is too long or has the wrong type.';
        }
    }
    const apiUrl = readUserConfigString(aiConfig.apiUrl, USER_CONFIG_MAX_FIELD_CHARS.apiUrl);
    if (apiUrl) {
        let parsed: URL;
        try {
            parsed = new URL(apiUrl);
        } catch {
            return 'API URL is not a valid URL.';
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return 'API URL must start with http:// or https://.';
        }
    }
    if (aiConfig.temperature !== undefined
        && (typeof aiConfig.temperature !== 'number' || !Number.isFinite(aiConfig.temperature)
            || aiConfig.temperature < 0 || aiConfig.temperature > 2)) {
        return 'Invalid temperature.';
    }
    return null;
};

/**
 * Merges a handed-in aiConfig over the deployment's env, field by field, and resolves the
 * connection the same way every other surface does (the address's host picks the adapter; this
 * route speaks only the OpenAI-compatible protocol, so anything else is the custom adapter).
 */
export const resolveOpenAiWorkerConfig = (env: WorkerEnv, aiConfig?: UserAiConfig | null): ResolvedOpenAiWorkerConfig => {
    const userKey = readUserConfigString(aiConfig?.apiKey, USER_CONFIG_MAX_FIELD_CHARS.apiKey);
    const apiUrl = readUserConfigString(aiConfig?.apiUrl, USER_CONFIG_MAX_FIELD_CHARS.apiUrl) || env.OPENAI_API_URL;
    const model = readUserConfigString(aiConfig?.model, USER_CONFIG_MAX_FIELD_CHARS.model) || env.OPENAI_API_MODEL;
    const connection = resolveAiConnection({
        AI_PROVIDER: 'openai',
        OPENAI_API_URL: apiUrl,
        OPENAI_API_MODEL: model,
    }, { protocols: ['openai'] });
    const userTemperature = typeof aiConfig?.temperature === 'number' && Number.isFinite(aiConfig.temperature)
        && aiConfig.temperature >= 0 && aiConfig.temperature <= 2
        ? aiConfig.temperature
        : undefined;
    const envTemperature = Number.parseFloat(env.OPENAI_API_TEMPERATURE?.trim() || '');
    const temperature = userTemperature
        ?? (Number.isFinite(envTemperature) && envTemperature >= 0 && envTemperature <= 2
            ? envTemperature
            : DEFAULT_OPENAI_TEMPERATURE);
    return {
        apiKey: userKey || env.OPENAI_API_KEY || '',
        apiUrl: normalizeOpenAIChatCompletionsUrl(apiUrl),
        model: connection.model,
        adapterId: connection.adapterId,
        temperature,
    };
};

/**
 * Why the merged connection must not run even though every value is well-formed, or null when
 * it may. The deployment's key is only ever sent to the deployment's own address: a handed-in
 * address that resolves elsewhere has to bring its own key, or the deployment's key would leak
 * to whoever supplied the address. The connection test spends the key it runs with on a real
 * ask, so it only ever runs on a handed-in key, never the deployment's.
 */
export const openAiWorkerConfigError = (
    env: WorkerEnv,
    aiConfig: UserAiConfig | null | undefined,
    isTest: boolean,
): string | null => {
    const userKey = readUserConfigString(aiConfig?.apiKey, USER_CONFIG_MAX_FIELD_CHARS.apiKey);
    if (isTest && !userKey) {
        return 'The connection test needs an API key from the settings form.';
    }
    const userUrl = readUserConfigString(aiConfig?.apiUrl, USER_CONFIG_MAX_FIELD_CHARS.apiUrl);
    if (userUrl && !userKey
        && normalizeOpenAIChatCompletionsUrl(userUrl) !== normalizeOpenAIChatCompletionsUrl(env.OPENAI_API_URL)) {
        return 'An API key is required when the API URL differs from the server configuration.';
    }
    return null;
};

/** A provider answer can echo the request back; the key must not ride along into a log or a reply. */
const scrubSecret = (text: string, secret: string): string => (secret ? text.split(secret).join('***') : text);

const DEFAULT_OPENAI_CHAT_COMPLETIONS_URL = 'https://api.openai.com/v1/chat/completions';
const DEFAULT_OPENAI_TEMPERATURE = 0.7;
const THEME_JSON_SCHEMA_NAME = 'dual_theme';
// What the theme answer itself needs. Attempts that leave the model thinking get room for that on
// top (shared/ai/aiTasks.mjs), so this is the same 8192 the desktop asks with.
const THEME_MAX_OUTPUT_TOKENS = 8192;

const THEME_JSON_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    properties: {
        visualizerMode: {
            type: 'string',
            description: 'The id of the one lyric visualizer style that best fits this song, chosen from the LYRIC VISUALIZER MODE list in the instructions',
            enum: ['cadenza', 'cappella', 'claddagh', 'classic', 'diorama', 'nebbia', 'fume', 'hanabi', 'lumiere', 'machi', 'metaphor', 'monet', 'partita', 'pendolo', 'sonnet', 'still', 'tempera', 'tilt']
        },
        light: {
            type: 'object',
            additionalProperties: false,
            description: 'Theme optimized for light/daylight mode',
            properties: {
                name: { type: 'string', description: 'A creative name for this light theme in Chinese, strictly limited to 10 characters or less' },
                description: { type: 'string', description: 'A creative 1-sentence description of the mood or visual concept in Chinese, strictly limited to 15 to 30 Chinese characters' },
                backgroundColor: { type: 'string', description: 'Hex code for light background' },
                primaryColor: { type: 'string', description: 'Hex code for main text (dark)' },
                accentColor: { type: 'string', description: 'Hex code for highlighted text/effects' },
                secondaryColor: { type: 'string', description: 'Hex code for secondary elements' },
                wordColors: {
                    type: 'array',
                    description: 'List of exact emotional standalone words from the source text and their specific colors; Latin-script words must not contain punctuation or spaces',
                    items: {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            word: { type: 'string' },
                            color: { type: 'string' }
                        },
                        required: ['word', 'color']
                    }
                },
                lyricsIcons: {
                    type: 'array',
                    description: 'List of Lucide icon names related to the source text',
                    items: { type: 'string' }
                }
            },
            required: ['name', 'description', 'backgroundColor', 'primaryColor', 'accentColor', 'secondaryColor', 'wordColors', 'lyricsIcons']
        },
        dark: {
            type: 'object',
            additionalProperties: false,
            description: 'Theme optimized for dark/midnight mode',
            properties: {
                name: { type: 'string', description: 'A creative name for this dark theme in Chinese, strictly limited to 10 characters or less' },
                description: { type: 'string', description: 'A creative 1-sentence description of the mood or visual concept in Chinese, strictly limited to 15 to 30 Chinese characters' },
                backgroundColor: { type: 'string', description: 'Hex code for dark background' },
                primaryColor: { type: 'string', description: 'Hex code for main text (light)' },
                accentColor: { type: 'string', description: 'Hex code for highlighted text/effects' },
                secondaryColor: { type: 'string', description: 'Hex code for secondary elements' },
                wordColors: {
                    type: 'array',
                    description: 'List of exact emotional standalone words from the source text and their specific colors; Latin-script words must not contain punctuation or spaces',
                    items: {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            word: { type: 'string' },
                            color: { type: 'string' }
                        },
                        required: ['word', 'color']
                    }
                },
                lyricsIcons: {
                    type: 'array',
                    description: 'List of Lucide icon names related to the source text',
                    items: { type: 'string' }
                }
            },
            required: ['name', 'description', 'backgroundColor', 'primaryColor', 'accentColor', 'secondaryColor', 'wordColors', 'lyricsIcons']
        }
    },
    required: ['light', 'dark', 'visualizerMode']
} as const;

const normalizeOpenAIChatCompletionsUrl = (rawUrl?: string) => {
    const trimmedUrl = rawUrl?.trim();
    if (!trimmedUrl) {
        return DEFAULT_OPENAI_CHAT_COMPLETIONS_URL;
    }

    try {
        const parsed = new URL(trimmedUrl);
        const normalizedPath = parsed.pathname.replace(/\/+$/, '');

        if (!normalizedPath || normalizedPath === '/') {
            parsed.pathname = '/v1/chat/completions';
            return parsed.toString();
        }

        if (/\/v\d+$/.test(normalizedPath)) {
            parsed.pathname = `${normalizedPath}/chat/completions`;
            return parsed.toString();
        }

        parsed.pathname = normalizedPath;
        return parsed.toString();
    } catch {
        return trimmedUrl.replace(/\/+$/, '');
    }
};

const extractProviderErrorMessage = (payload: unknown) => {
    if (!payload || typeof payload !== 'object') {
        return null;
    }

    const error = (payload as { error?: unknown; }).error;
    if (typeof error === 'string') {
        return error;
    }

    if (error && typeof error === 'object') {
        const message = (error as { message?: unknown; }).message;
        if (typeof message === 'string') {
            return message;
        }
    }

    const message = (payload as { message?: unknown; }).message;
    return typeof message === 'string' ? message : null;
};

const formatOpenAICompatibleErrorText = (response: Response, rawText: string) => {
    let detail = rawText.trim();

    try {
        const parsed = JSON.parse(rawText);
        detail = extractProviderErrorMessage(parsed) || detail;
    } catch {
        // Leave non-JSON responses as-is.
    }

    return detail
        ? `OpenAI compatible API error (${response.status}): ${detail}`
        : `OpenAI compatible API error (${response.status}): ${response.statusText}`;
};

const buildThemeSystemPrompt = (includeSchemaText = false) => {
    const instructionPrompt = `Analyze the mood of the provided song source text and generate TWO visual theme configurations for a music player - one for LIGHT mode and one for DARK mode.

DUAL THEME REQUIREMENTS:
1. Generate TWO complete themes: one optimized for LIGHT/DAYLIGHT mode, one for DARK/MIDNIGHT mode.
2. Both themes should capture the SAME emotional essence of the source text, but with appropriate color palettes for their respective modes.
3. The theme names must be in Chinese and strictly limited to 10 characters or less. They should reflect both the mood AND the mode (e.g., "忧郁破晓" for light, "忧郁子夜" for dark).
4. The theme description must be a brief, emotional sentence in Chinese (strictly limited to 15 to 30 Chinese characters) reflecting a stream-of-consciousness style with youth and literary characteristics, capturing a listener's immediate emotional reaction to this song. Do not write formal analytical text. Must be written from a first-person listener perspective.
   GUIDELINES FOR THE EXPRESSIVE STYLE:
   - Stream of Consciousness & Literary Vibe: Emphasize poetic, reflective, or introspective thoughts (e.g., emotional connection, existential thoughts, quiet solitude).
   - Youth & Nostalgia: Associate the mood with nostalgic memories of youth, dreams, seasons, or romantic longing.
   - Spatial & Situational Synesthesia: Translate the music's vibe into a vivid situation, atmosphere, weather, or imagery (e.g., summer breeze, starry sky, quiet room).
   Examples for reference: "戴上耳机的那一刻，喧嚣的世界瞬间消失了。", "然后，这份爱编织了太阳和所有星星", "你的世界，也包括我在内吗？", "微醺的夏夜吹拂过一阵海风。", "青春是一种眺望的姿态！", "仿佛回到了那个满是汽水味和单车后座的夏天。"。

SOURCE MODE:
1. If 'Pure instrumental' is yes, the source text below is the song title of a pure instrumental track, not lyrics.
2. If 'Pure instrumental' is no, the source text below is a lyrics snippet.
3. Base your mood inference only on the provided source text.

COLOR & THEME GENERATION WORKFLOW:
1. First, identify 10-20 key emotional standalone words from the source text that represent the core mood and atmosphere of the song.
2. Assign a specific, representative color to each of these key emotional standalone words under 'wordColors'.
3. Based on the emotional direction and colors of these identified words, construct the overall color palettes (backgroundColor, primaryColor, secondaryColor, accentColor) for the light and dark themes.
4. Coordinated Colors: The colors assigned in 'wordColors' must be designed in coordination and harmony with the overall color schemes of the themes.

LIGHT THEME RULES:
- Use LIGHT backgrounds. Avoid defaulting to pure white background for every light theme. Generate diverse and rich light-colored backgrounds (e.g., warm creams, soft pastel blues, pale sage greens, gentle peach, warm sands, pale lavenders) that directly match the song's mood.
- Ensure text/icons are dark enough for contrast, but avoid defaulting to pure black (#000000). Generate a very dark tone that coordinates with the background color's hue (e.g., deep navy, dark charcoal, dark plum).
- 'accentColor' must be visible against the light background.

DARK THEME RULES:
- Use DARK backgrounds. Avoid generic pure black backgrounds; use rich, diverse dark colors (e.g., deep midnight blue, dark forest green, charcoal gray, dark plum, deep chocolate, burgundy) matching the song's mood.
- Ensure text/icons are light enough for contrast, but avoid defaulting to pure white (#ffffff). Generate a very bright, soft tone that coordinates with the background color's hue (e.g., soft sky blue, pale mint green, light warm cream).
- 'accentColor' must contrast with the dark background and should be creatively derived from the song's specific mood (e.g., soft blues, mint greens, warm corals, lavender, pale gold) rather than defaulting to generic bright yellow.

SHARED RULES FOR BOTH THEMES:
1. CRITICAL for 'secondaryColor': This color is used for secondary TEXT (e.g., album name, artist name).
    - It MUST have sufficient contrast against 'backgroundColor' to be easily readable.
    - Aim for a contrast ratio of at least 4.5:1 for accessibility.
2. 'wordColors' and 'lyricsIcons' should be the SAME for both themes (they represent the source text's meaning).

IMPORTANT for 'wordColors':
1. Extract 10-20 emotional standalone words. For Latin-script text, each 'word' MUST be one complete word only, not a phrase.
2. CRITICAL: Do NOT include punctuation, apostrophes, curly quotes, hyphens, or spaces in Latin-script 'word' values. Use clean whole words like "train", "gone", "hidden", "cities"; do NOT return "train’s gone", "well-hidden", "set me free", or "shun the light".
3. Avoid function words such as articles, prepositions, pronouns, particles, and auxiliaries (for example: the, a, an, to, me, and, of, in, on).
4. For CJK lyrics, short meaningful semantic terms may contain multiple CJK characters, but do not select single particles unless they are emotionally meaningful.
5. The 'word' field MUST match text from the source snippet after removing surrounding punctuation. If the pure-instrumental title is very short, using the exact full title as a phrase is allowed.

IMPORTANT for 'lyricsIcons':
1. Identify 3-5 visual concepts/objects mentioned in or strongly implied by the source text.
2. Return them as valid Lucide React icon names (PascalCase, e.g., 'CloudLightning', 'HeartHandshake').

LYRIC VISUALIZER MODE:
Also pick the ONE lyric visualizer (the playback animation style the lyrics are shown with) that best fits this song's mood, energy and genre feel, and return its id as the top-level 'visualizerMode' field — a single value shared by the light and dark themes. Choose ONLY from these ids:
- "cadenza": lyric fragments scattered across a dreamlike mindscape; fragmented and introspective — abstract, dreamy, inward songs.
- "cappella": lyrics as playful group-chat message bubbles with avatars and emoji — cheerful, chatty, story-telling songs.
- "claddagh": lyric lines carried around a slowly rotating ring — cyclical, eternal, longing themes.
- "classic": the classic karaoke look, words glowing one by one as they are sung — the safe all-purpose choice.
- "diorama": a 3D miniature stage with particles and a moving camera — immersive, theatrical, spacious songs.
- "nebbia": handwriting appearing in fog on a rainy night window — melancholic, rainy, intimate ballads.
- "fume": the whole lyric typeset as a newspaper article, the camera gliding through the text — literary, narrative, calm songs.
- "hanabi": a Japanese lyric-PV look with bold colour-block text and fireworks over a rising world — festive, energetic, celebratory songs.
- "lumiere": cinematic film scenes with staged light and camera moves per paragraph — emotional, grand, movie-like songs.
- "machi": a miniature 3D street corner at night, lyrics lighting up on shop signs and LED screens — nostalgic city-night songs.
- "metaphor": experimental ink blobs and halftone print graphics with hard-cut shots — avant-garde, abstract, intellectual songs.
- "monet": a soft impressionist painting built around the cover portrait with a scrolling lyric rail — romantic, gentle, painterly songs.
- "partita": lyrics flowing through elegant multi-column cloud steps with glowing words — classical, airy, graceful songs.
- "pendolo": clockwork gears, dials and a pendulum keeping time with the music — rhythmic, precise, mechanical-feeling songs.
- "sonnet": poetic film shots with dissolves and framed compositions — lyrical, poetic, heartfelt songs.
- "still": completely static text with no animation and no background — very quiet, fragile, minimal songs.
- "tempera": a compiled storyboard collage of bold poster-like print shots — artistic, graphic, design-driven songs.
- "tilt": lyric lines leaning at a tilt, splitting and confiding — intimate, confessional, diary-like songs.
Judge by the source text's emotion and imagery and by the tempo/genre feel it implies. When nothing stands out, use "classic".`;

    const schemaPrompt = includeSchemaText ? `
Response MUST be a valid JSON object. Do not include markdown formatting like \`\`\`json. Just the raw JSON.

JSON Schema:
${JSON.stringify(THEME_JSON_SCHEMA, null, 2)}` : '';

    return `${instructionPrompt}${schemaPrompt}`;
};

const buildThemeSourcePrompt = (snippet: string, isPureMusic: boolean, songTitle?: string) => `Pure instrumental: ${isPureMusic ? 'yes' : 'no'}
${isPureMusic && songTitle ? `Song title: ${songTitle}\n` : ''}Source snippet:
${snippet}`;

const extractResponseContentText = (message: { content?: unknown; refusal?: unknown; } | undefined) => {
    if (!message) {
        return null;
    }

    if (typeof message.refusal === 'string' && message.refusal.trim()) {
        throw new Error(`Model refused request: ${message.refusal}`);
    }

    if (typeof message.content === 'string') {
        return message.content;
    }

    if (Array.isArray(message.content)) {
        const text = message.content
            .filter((part): part is { type?: unknown; text?: unknown; } => !!part && typeof part === 'object')
            .filter((part) => part.type === 'text' && typeof part.text === 'string')
            .map((part) => part.text)
            .join('');
        return text || null;
    }

    return null;
};

/**
 * The theme JSON text, walking the provider adapter's theme attempts through the shared runner:
 * the provider comes from the address's host (the registry the desktop uses; this route speaks
 * only the OpenAI-compatible protocol, so anything else is the custom adapter), and an attempt
 * whose reasoning switch is rejected by name, or whose reasoning ate the budget, gives way to the
 * next. Any other failure is thrown as the provider's own error line.
 */
const requestThemeContent = async (
    { apiUrl, apiKey, model, adapterId, temperature, systemPrompt, sourcePrompt, redact }:
    { apiUrl: string; apiKey: string; model: string; adapterId: string; temperature: number; systemPrompt: string; sourcePrompt: string; redact?: string; },
) => {
    const adapter = getAiAdapter(adapterId)!;
    return runAttempts({
        adapter,
        task: 'theme',
        url: apiUrl,
        model,
        attempts: adapter.attempts('theme', model),
        log: (line: string) => console.log(line),
        describeEmpty: (result) => (result.exhausted
            ? `Model "${model}" used its entire output budget on reasoning and returned no theme.`
            : 'Failed to generate theme JSON'),
        send: async (attempt) => {
            const response = await sendOpenAICompatibleRequest({
                apiUrl,
                provider: adapter.id,
                rejectsFormat: adapter.rejectedParameter,
                body: buildCompatibleBody(adapter, {
                    task: 'theme',
                    model,
                    attempt,
                    systemPrompt,
                    sourcePrompt,
                    schema: THEME_JSON_SCHEMA,
                    schemaName: THEME_JSON_SCHEMA_NAME,
                    budget: budgetFor('theme', THEME_MAX_OUTPUT_TOKENS, attempt),
                    temperature,
                }),
                init: {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${apiKey}`,
                    },
                    signal: AbortSignal.timeout(120_000),
                },
            });

            if (!response.ok) {
                // errorText is for people; errorBody keeps error.param and error.code for the runner.
                // A handed-in key is scrubbed out of the text: it can be logged and answered with.
                const rawText = await response.text();
                const errorText = redact
                    ? scrubSecret(formatOpenAICompatibleErrorText(response, rawText), redact)
                    : formatOpenAICompatibleErrorText(response, rawText);
                // A warning, not an error: the runner may still move on to the next attempt. A final
                // failure is logged by the handler ("Error generating theme").
                console.warn(`[ai] theme ${attempt.label} failed: ${errorText}`);
                return withErrorHint(adapter, {
                    ok: false,
                    status: response.status,
                    errorText,
                    errorBody: rawText.slice(0, MAX_ERROR_BODY_CHARS),
                });
            }

            const data = await response.json() as {
                choices?: Array<{ finish_reason?: string; message?: { content?: unknown; refusal?: unknown; reasoning_content?: unknown; }; }>;
                usage?: unknown;
            };
            const choice = data.choices?.[0];
            return {
                ok: true,
                status: response.status,
                content: extractResponseContentText(choice?.message),
                exhausted: exhaustedByReasoning(choice, data.usage, adapter),
            };
        },
    });
};

// The connection test of the web settings form: one "hello" with the handed-in connection,
// answered in the desktop test's result shape. The reply the model gives costs a few tokens at
// most; the budget leaves room for a model that still reasons a little (shared/ai/aiTasks.mjs).
const AI_TEST_PROMPT = 'hello';
const AI_TEST_MAX_TOKENS = 512;
const AI_TEST_TIMEOUT_MS = 30_000;
const AI_TEST_MAX_REPLY_CHARS = 500;
const AI_TEST_MAX_ERROR_CHARS = 500;

const truncateText = (text: string, limit: number) => (text.length > limit ? `${text.slice(0, limit)}…` : text);

async function handleConnectionTest(config: ResolvedOpenAiWorkerConfig): Promise<Response> {
    const startedAt = Date.now();
    const finish = (result: Record<string, unknown>) => Response.json({ durationMs: Date.now() - startedAt, ...result });
    // What leaves this route is scrubbed of the key it ran with, in the error and in the reply.
    const scrub = (text: string) => truncateText(scrubSecret(text, config.apiKey), AI_TEST_MAX_ERROR_CHARS);

    if (!config.apiKey) {
        return finish({ ok: false, errorKind: 'config', error: 'OPENAI_API_KEY is not configured' });
    }

    const adapter = getAiAdapter(config.adapterId);
    if (!adapter) {
        return finish({ ok: false, errorKind: 'config', error: 'Unknown AI provider.' });
    }
    try {
        const { result } = await walkAttempts({
            adapter,
            task: 'test',
            url: config.apiUrl,
            model: config.model,
            attempts: adapter.attempts('test', config.model),
            cache: null,
            log: (line: string) => console.log(line),
            send: async (attempt: { label: string; knobs: string[]; params: Record<string, unknown>; reasoningOff: boolean; sendTemperature?: boolean }) => {
                const response = await sendOpenAICompatibleRequest({
                    apiUrl: config.apiUrl,
                    provider: adapter.id,
                    rejectsFormat: (status: number, errorBody: string, knob: string) => Boolean(
                        adapter.rejectedParameter
                            ? adapter.rejectedParameter(status, errorBody, knob)
                            : rejectsCompatibleParameter(status, errorBody, knob),
                    ),
                    body: buildCompatibleBody(adapter, {
                        task: 'test',
                        model: config.model,
                        attempt,
                        sourcePrompt: AI_TEST_PROMPT,
                        budget: budgetFor('test', AI_TEST_MAX_TOKENS, attempt),
                    }),
                    init: {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            Authorization: `Bearer ${config.apiKey}`,
                        },
                        signal: AbortSignal.timeout(AI_TEST_TIMEOUT_MS),
                    },
                });

                if (!response.ok) {
                    const rawText = await response.text();
                    const errorText = scrub(formatOpenAICompatibleErrorText(response, rawText));
                    console.warn(`[ai] test ${attempt.label} failed: ${errorText}`);
                    return withErrorHint(adapter, {
                        ok: false,
                        status: response.status,
                        errorText,
                        errorBody: rawText.slice(0, MAX_ERROR_BODY_CHARS),
                    }) as { ok: false; status: number; errorText: string; errorBody: string };
                }

                const data = await response.json() as {
                    choices?: Array<{ finish_reason?: string; message?: { content?: unknown; refusal?: unknown; reasoning_content?: unknown; }; }>;
                    usage?: unknown;
                };
                const choice = data.choices?.[0];
                return {
                    ok: true,
                    status: response.status,
                    content: extractResponseContentText(choice?.message),
                    exhausted: exhaustedByReasoning(choice, data.usage, adapter),
                };
            },
        });

        if (!result.ok) {
            return finish({ ok: false, status: result.status, errorKind: 'http', error: scrub(result.errorText ?? `Request failed (${result.status})`) });
        }
        const text = typeof result.content === 'string' ? result.content : '';
        if (!text.trim()) {
            return finish({
                ok: true,
                status: result.status,
                model: config.model,
                text: '',
                emptyReason: result.exhausted ? 'reasoning' : 'empty',
            });
        }
        return finish({
            ok: true,
            status: result.status,
            model: config.model,
            text: truncateText(scrubSecret(text, config.apiKey), AI_TEST_MAX_REPLY_CHARS),
        });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return finish({
            ok: false,
            errorKind: /timed out|timeout/i.test(message) ? 'timeout' : 'network',
            error: scrub(message),
        });
    }
}

export async function handleGenerateOpenAITheme(request: Request, env: WorkerEnv) {
    if (request.method !== 'POST') {
        return Response.json({ error: 'Method Not Allowed' }, { status: 405 });
    }

    try {
        const body = await request.json() as {
            lyricsText?: string;
            isPureMusic?: boolean;
            songTitle?: string;
            aiConfig?: UserAiConfig;
            test?: boolean;
        };

        const configError = validateUserAiConfig(body.aiConfig);
        if (body.test === true) {
            if (configError) {
                return Response.json({ ok: false, durationMs: 0, errorKind: 'invalid', error: configError });
            }
            const refusal = openAiWorkerConfigError(env, body.aiConfig, true);
            if (refusal) {
                return Response.json({ ok: false, durationMs: 0, errorKind: 'config', error: refusal });
            }
            return await handleConnectionTest(resolveOpenAiWorkerConfig(env, body.aiConfig));
        }
        if (configError) {
            return Response.json({ error: configError }, { status: 400 });
        }
        const refusal = openAiWorkerConfigError(env, body.aiConfig, false);
        if (refusal) {
            return Response.json({ error: refusal }, { status: 400 });
        }

        const { lyricsText, isPureMusic = false, songTitle } = body;

        if (!lyricsText) {
            return Response.json({ error: 'Missing lyricsText' }, { status: 400 });
        }

        // The provider comes from the address's host, the same registry the desktop uses; this
        // route speaks only the OpenAI-compatible protocol, so anything else is the custom adapter.
        const config = resolveOpenAiWorkerConfig(env, body.aiConfig);
        const { apiKey, apiUrl, model, temperature } = config;

        if (!apiKey) {
            console.error('OpenAI API Key is missing in server environment.');
            return Response.json({ error: 'Server configuration error' }, { status: 500 });
        }

        // Limit text to avoid token limits if lyrics are huge
        const snippet = lyricsText.slice(0, 2000);
        const systemPrompt = buildThemeSystemPrompt(true);
        const sourcePrompt = buildThemeSourcePrompt(snippet, isPureMusic, songTitle);

        const content = await requestThemeContent({
            apiUrl, apiKey, model, adapterId: config.adapterId, temperature, systemPrompt, sourcePrompt,
            redact: body.aiConfig ? apiKey : undefined,
        });

        // Attempt to parse JSON
        let dualTheme;
        let jsonStr = content.trim();

        // Remove markdown code blocks if present
        if (jsonStr.startsWith('```')) {
            jsonStr = jsonStr.replace(/^```(json)?\n/, '').replace(/\n```$/, '');
        }

        try {
            dualTheme = sanitizeDualTheme(JSON.parse(jsonStr));
        } catch (e) {
            console.error('Failed to parse JSON from AI response:', jsonStr);
            throw new Error('Invalid JSON response from AI');
        }

        // Force fixed properties for both themes
        dualTheme.light.fontStyle = 'sans';
        dualTheme.light.provider = 'OpenAI Compatible';
        dualTheme.dark.fontStyle = 'sans';
        dualTheme.dark.provider = 'OpenAI Compatible';

        return Response.json(dualTheme);
    } catch (error) {
        console.error('Error generating theme:', error);
        const errorMessage = error instanceof Error ? error.message : 'Internal Server Error';
        return Response.json({ error: errorMessage }, { status: 500 });
    }
}
