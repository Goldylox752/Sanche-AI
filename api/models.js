
const OPENROUTER = "https://openrouter.ai/api/v1";

const allowedOrigins = [
  "https://goldylox752.github.io",
  "https://sancheaitest.vercel.app",
  "https://sancheaitest1.vercel.app"
];

function isCompatibleModel(model) {
  const id = model.id || "";
  const input = model.architecture?.input_modalities || [];
  const output = model.architecture?.output_modalities || [];

  // Free text-to-text models only.
  if (!id.endsWith(":free")) return false;
  if (!input.includes("text")) return false;
  if (!output.includes("text")) return false;

  // Exclude tool-call-only models.
  if (/toolcall|tool-call/i.test(id)) return false;

  // Exclude models with no usable output capacity.
  const outputLimit = model.top_provider?.max_completion_tokens;

  if (
    typeof outputLimit === "number" &&
    outputLimit < 500
  ) return false;

  return true;
}

module.exports = async function handler(req, res) {
  const origin = req.headers.origin;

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

  if (!origin || !allowedOrigins.includes(origin)) {
    return res.status(403).json({
      success: false,
      error: "Origin not allowed."
    });
  }

  res.setHeader("Access-Control-Allow-Origin", origin);

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "GET") {
    return res.status(405).json({
      success: false,
      error: "Method not allowed."
    });
  }

  try {
    const response = await fetch(
      `${OPENROUTER}/models`,
      {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          "HTTP-Referer": origin,
          "X-OpenRouter-Title": "Sanche AI"
        },
        signal: AbortSignal.timeout(15000)
      }
    );

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      console.error("OpenRouter catalog error:", response.status);

      return res.status(502).json({
        success: false,
        error: "OpenRouter could not provide the model catalog."
      });
    }

    const models = (data.data || [])
      .filter(isCompatibleModel)
      .map(model => ({
        id: model.id,
        name: model.name || model.id
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    if (!models.length) {
      return res.status(502).json({
        success: false,
        error: "No compatible free text models found."
      });
    }

    console.log(
      `Sanche AI loaded ${models.length} compatible free models.`
    );

    return res.status(200).json({
      models
    });

  } catch (error) {
    console.error("Model loading error:", error.message);

    return res.status(502).json({
      success: false,
      error: "Unable to retrieve free models.",
      details: error.message
    });
  }
};
