const OPENROUTER = "https://openrouter.ai/api/v1";
const GEMINI = "https://generativelanguage.googleapis.com/v1beta";

const ALLOWED_ORIGINS = [
  "https://sancheai.vercel.app",
  "https://sancheaitest.vercel.app",
  "https://sancheaitest1.vercel.app",
  "https://sancheaitest2.vercel.app",
  "https://sancheaitest3.vercel.app",
  "https://sancheaitest4.vercel.app",
  "https://sancheaitest5.vercel.app",
  "https://goldylox752.github.io"
];

const TIMEOUT = 15000;

function setCors(req, res) {
  const origin = req.headers.origin || "";

  res.setHeader("Vary", "Origin");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader(
    "Access-Control-Allow-Methods",
    "GET, OPTIONS"
  );
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type"
  );

  if (origin && !ALLOWED_ORIGINS.includes(origin)) {
    res.status(403).json({
      success: false,
      error: "Origin not allowed.",
      receivedOrigin: origin
    });
    return false;
  }

  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
  }

  if (req.method === "OPTIONS") {
    res.status(204).end();
    return false;
  }

  return true;
}

async function fetchJSON(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(TIMEOUT)
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const message =
      data?.error?.message ||
      data?.error ||
      `HTTP ${response.status}`;

    throw new Error(String(message));
  }

  return data;
}

// ------------------------------------
// GEMINI MODEL CATALOG
// ------------------------------------

async function getGeminiModels() {
  const key = process.env.GEMINI_API_KEY;

  if (!key) {
    throw new Error("GEMINI_API_KEY is missing.");
  }

  const data = await fetchJSON(
    `${GEMINI}/models?key=${encodeURIComponent(key)}`
  );

  return (data.models || [])
    .filter(model => {
      const methods =
        model.supportedGenerationMethods || [];

      const name = model.name || "";

      if (!name) return false;

      if (!methods.includes("generateContent")) {
        return false;
      }

      if (/embedding|aqa|image|tts|veo|robotics/i.test(name)) {
        return false;
      }

      if (
        typeof model.outputTokenLimit === "number" &&
        model.outputTokenLimit < 500
      ) {
        return false;
      }

      return true;
    })
    .map(model => {
      const rawId = model.name.replace(/^models\//, "");

      return {
        id: `gemini:${rawId}`,
        name: model.displayName || rawId,
        provider: "Gemini",
        free: true
      };
    });
}

// ------------------------------------
// OPENROUTER MODEL CATALOG
// ------------------------------------

function isCompatibleOpenRouterModel(model) {
  const id = model.id || "";

  const input =
    model.architecture?.input_modalities || [];

  const output =
    model.architecture?.output_modalities || [];

  if (!id.endsWith(":free")) return false;
  if (id.startsWith("~")) return false;
  if (!input.includes("text")) return false;
  if (!output.includes("text")) return false;

  if (/toolcall|tool-call/i.test(id)) {
    return false;
  }

  const outputLimit =
    model.top_provider?.max_completion_tokens;

  if (
    typeof outputLimit === "number" &&
    outputLimit < 500
  ) {
    return false;
  }

  return true;
}

async function getOpenRouterModels() {
  const headers = {
    "Content-Type": "application/json",
    "X-OpenRouter-Title": "Sanche AI"
  };

  if (process.env.OPENROUTER_API_KEY) {
    headers.Authorization =
      `Bearer ${process.env.OPENROUTER_API_KEY}`;
  }

  const data = await fetchJSON(
    `${OPENROUTER}/models`,
    {
      method: "GET",
      headers
    }
  );

  return (data.data || [])
    .filter(isCompatibleOpenRouterModel)
    .map(model => ({
      id: `openrouter:${model.id}`,
      name: model.name || model.id,
      provider: "OpenRouter",
      free: true
    }));
}

// ------------------------------------
// MAIN API HANDLER
// ------------------------------------

module.exports = async function handler(req, res) {
  if (!setCors(req, res)) return;

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET, OPTIONS");

    return res.status(405).json({
      success: false,
      error: "Method not allowed."
    });
  }

  const errors = [];

  let geminiModels = [];
  let openRouterModels = [];

  // Load Gemini independently.
  try {
    geminiModels = await getGeminiModels();

    console.log(
      `Gemini models loaded: ${geminiModels.length}`
    );
  } catch (error) {
    console.error(
      "Gemini catalog error:",
      error.message
    );

    errors.push({
      provider: "Gemini",
      error: error.message
    });
  }

  // Load OpenRouter independently.
  try {
    openRouterModels = await getOpenRouterModels();

    console.log(
      `OpenRouter models loaded: ${openRouterModels.length}`
    );
  } catch (error) {
    console.error(
      "OpenRouter catalog error:",
      error.message
    );

    errors.push({
      provider: "OpenRouter",
      error: error.message
    });
  }

  const models = [
    ...geminiModels,
    ...openRouterModels
  ].sort((a, b) => {
    if (a.provider !== b.provider) {
      return a.provider.localeCompare(b.provider);
    }

    return a.name.localeCompare(b.name);
  });

  if (models.length === 0) {
    return res.status(502).json({
      success: false,
      error: "No models could be loaded from either provider.",
      providerErrors: errors
    });
  }

  console.log(
    `Sanche AI loaded ${models.length} models: ` +
    `${geminiModels.length} Gemini, ` +
    `${openRouterModels.length} OpenRouter.`
  );

  return res.status(200).json({
    success: true,
    models,
    providers: {
      gemini: {
        available: geminiModels.length > 0,
        count: geminiModels.length
      },
      openrouter: {
        available: openRouterModels.length > 0,
        count: openRouterModels.length
      }
    },
    providerErrors: errors
  });
};
