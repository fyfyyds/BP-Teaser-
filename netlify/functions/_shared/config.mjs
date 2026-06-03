const OPENAI_KEY_NAMES = ["OPENAI_API_KEY", "OPENAI_KEY", "OPENAI_APIKEY"];

export function getOpenAIApiKey() {
  const name = getOpenAIApiKeyName();
  return name ? String(process.env[name] || "").trim() : "";
}

export function getOpenAIApiKeyName() {
  return OPENAI_KEY_NAMES.find((name) => String(process.env[name] || "").trim()) || "";
}

export function acceptedOpenAIKeyNames() {
  return [...OPENAI_KEY_NAMES];
}

