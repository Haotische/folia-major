import { GoogleGenAI, Type } from '@google/genai';
import { sanitizeDualTheme } from '../shared/themeSanitizer.mjs';

const THEME_GENERATION_PROMPT_PREFIX = `Analyze the mood of the provided song source text and generate TWO visual theme configurations for a music player - one for LIGHT mode and one for DARK mode.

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
Judge by the source text's emotion and imagery and by the tempo/genre feel it implies. When nothing stands out, use "classic".

OUTPUT CONTRACT:
Return one JSON object with required "light" and "dark" objects and a required top-level "visualizerMode" string. Each theme object requires "name", "backgroundColor", "primaryColor", "accentColor", "secondaryColor", "wordColors", and "lyricsIcons".`;

const buildThemeSourcePrompt = (snippet: string, isPureMusic: boolean, songTitle?: string) => `Pure instrumental: ${isPureMusic ? 'yes' : 'no'}
${isPureMusic && songTitle ? `Song title: ${songTitle}\n` : ''}Source snippet:
${snippet}`;

type WorkerEnv = {
    GEMINI_API_KEY?: string;
};

export async function handleGenerateTheme(request: Request, env: WorkerEnv) {
    if (request.method !== 'POST') {
        return Response.json({ error: 'Method Not Allowed' }, { status: 405 });
    }

    try {
        const { lyricsText, isPureMusic = false, songTitle } = await request.json() as {
            lyricsText?: string;
            isPureMusic?: boolean;
            songTitle?: string;
        };

        if (!lyricsText) {
            return Response.json({ error: 'Missing lyricsText' }, { status: 400 });
        }

        const apiKey = env.GEMINI_API_KEY;

        if (!apiKey) {
            console.error('Gemini API Key is missing in server environment.');
            return Response.json({ error: 'Server configuration error' }, { status: 500 });
        }

        const ai = new GoogleGenAI({ apiKey });

        // Limit text to avoid token limits if lyrics are huge
        const snippet = lyricsText.slice(0, 2000);

        const response = await ai.models.generateContent({
            model: 'gemini-3-flash-preview',
            contents: [
                {
                    role: 'user',
                    parts: [
                        { text: buildThemeSourcePrompt(snippet, isPureMusic, songTitle) },
                    ],
                },
            ],
            config: {
                systemInstruction: THEME_GENERATION_PROMPT_PREFIX,
                responseMimeType: 'application/json',
                responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                        visualizerMode: {
                            type: Type.STRING,
                            description: 'The id of the one lyric visualizer style that best fits this song, chosen from the LYRIC VISUALIZER MODE list in the instructions',
                            enum: ['cadenza', 'cappella', 'claddagh', 'classic', 'diorama', 'nebbia', 'fume', 'hanabi', 'lumiere', 'machi', 'metaphor', 'monet', 'partita', 'pendolo', 'sonnet', 'still', 'tempera', 'tilt'],
                        },
                        light: {
                            type: Type.OBJECT,
                            description: 'Theme optimized for light/daylight mode',
                            properties: {
                                name: { type: Type.STRING, description: 'A creative name for this light theme in Chinese, strictly limited to 10 characters or less' },
                                description: { type: Type.STRING, description: 'A creative 1-sentence description of the mood or visual concept in Chinese, strictly limited to 15 to 30 Chinese characters' },
                                backgroundColor: { type: Type.STRING, description: 'Hex code for light background (whites, creams, pastels)' },
                                primaryColor: { type: Type.STRING, description: 'Hex code for main text (dark color for contrast)' },
                                accentColor: { type: Type.STRING, description: 'Hex code for highlighted text/effects' },
                                secondaryColor: { type: Type.STRING, description: 'Hex code for secondary elements (must contrast with light bg)' },
                                wordColors: {
                                    type: Type.ARRAY,
                                    description: 'List of exact emotional standalone words from the source text and their specific colors; Latin-script words must not contain punctuation or spaces',
                                    items: {
                                        type: Type.OBJECT,
                                        properties: {
                                            word: { type: Type.STRING },
                                            color: { type: Type.STRING },
                                        },
                                        required: ['word', 'color'],
                                    },
                                },
                                lyricsIcons: {
                                    type: Type.ARRAY,
                                    description: 'List of Lucide icon names related to the source text',
                                    items: { type: Type.STRING },
                                },
                            },
                            required: ['name', 'backgroundColor', 'primaryColor', 'accentColor', 'secondaryColor'],
                        },
                        dark: {
                            type: Type.OBJECT,
                            description: 'Theme optimized for dark/midnight mode',
                            properties: {
                                name: { type: Type.STRING, description: 'A creative name for this dark theme in Chinese, strictly limited to 10 characters or less' },
                                description: { type: Type.STRING, description: 'A creative 1-sentence description of the mood or visual concept in Chinese, strictly limited to 15 to 30 Chinese characters' },
                                backgroundColor: { type: Type.STRING, description: 'Hex code for dark background (deep colors)' },
                                primaryColor: { type: Type.STRING, description: 'Hex code for main text (light color for contrast)' },
                                accentColor: { type: Type.STRING, description: 'Hex code for highlighted text/effects' },
                                secondaryColor: { type: Type.STRING, description: 'Hex code for secondary elements (must contrast with dark bg)' },
                                wordColors: {
                                    type: Type.ARRAY,
                                    description: 'List of exact emotional standalone words from the source text and their specific colors; Latin-script words must not contain punctuation or spaces',
                                    items: {
                                        type: Type.OBJECT,
                                        properties: {
                                            word: { type: Type.STRING },
                                            color: { type: Type.STRING },
                                        },
                                        required: ['word', 'color'],
                                    },
                                },
                                lyricsIcons: {
                                    type: Type.ARRAY,
                                    description: 'List of Lucide icon names related to the source text',
                                    items: { type: Type.STRING },
                                },
                            },
                            required: ['name', 'backgroundColor', 'primaryColor', 'accentColor', 'secondaryColor'],
                        },
                    },
                    required: ['light', 'dark', 'visualizerMode'],
                },
            },
        });

        const jsonText = response.text;
        if (!jsonText) {
            throw new Error('Failed to generate theme JSON');
        }

        const dualTheme = sanitizeDualTheme(JSON.parse(jsonText));

        // Force fixed properties for both themes
        dualTheme.light.fontStyle = 'sans';
        dualTheme.light.provider = 'Google Gemini';
        dualTheme.dark.fontStyle = 'sans';
        dualTheme.dark.provider = 'Google Gemini';

        return Response.json(dualTheme);
    } catch (error) {
        console.error('Error generating theme:', error);
        const errorMessage = error instanceof Error ? error.message : 'Internal Server Error';
        return Response.json({ error: errorMessage }, { status: 500 });
    }
}
