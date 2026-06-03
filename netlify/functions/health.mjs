import { json } from "./_shared/http.mjs";
import { acceptedOpenAIKeyNames, getOpenAIApiKey, getOpenAIApiKeyName } from "./_shared/config.mjs";

const BUILD_VERSION = "2026-06-02-netlify-logo-pdf-v3";

export default async function handler() {
  const openAIKeyName = getOpenAIApiKeyName();
  return json({
    ready: true,
    platform: "netlify",
    buildVersion: BUILD_VERSION,
    hasExternalGenerator: Boolean(getOpenAIApiKey()),
    hasOpenAIKey: Boolean(getOpenAIApiKey()),
    openAIKeyName,
    acceptedOpenAIKeyNames: acceptedOpenAIKeyNames(),
    authEnabled: false,
    storage: "Netlify Blobs",
    model: process.env.OPENAI_MODEL || "gpt-4.1-mini",
  });
}

export const config = {
  path: "/api/health",
};
