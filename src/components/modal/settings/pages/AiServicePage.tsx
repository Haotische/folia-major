import React from 'react';
import AiProviderSettings, { AI_SETTINGS_OPTIONS } from './ai/AiProviderSettings';
import WebAiProviderSettings, { WEB_AI_SETTINGS_OPTIONS } from './ai/WebAiProviderSettings';
import { useSettingsPage } from './settingsPageContext';

// src/components/modal/settings/pages/AiServicePage.tsx
// The AI 服务 page: the provider, key, model and request options every AI feature reads — song theme
// generation and any later AI feature go through services/aiText with these settings.
// They used to be the tail of 外观, which made them look like part of the theme; they are one global
// connection, so they get a page of their own.
//
// One connection, two homes for it: the desktop form keeps it in the main process, the web form
// in the browser's localStorage (and only the OpenAI-compatible providers, the protocol our web
// routes speak). Each form's options are declared for the settings search; the search leaves each
// platform's rows out on the other.

const AiServicePage: React.FC = () => {
    const { isElectron } = useSettingsPage();
    return isElectron ? <AiProviderSettings /> : <WebAiProviderSettings />;
};

export const OPTIONS = [...AI_SETTINGS_OPTIONS, ...WEB_AI_SETTINGS_OPTIONS];

export default AiServicePage;
