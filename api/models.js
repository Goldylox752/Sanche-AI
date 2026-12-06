
const OPENROUTER = "https://openrouter.ai/api/v1";

const allowedOrigins = [
  "https://goldylox752.github.io",
  "https://sancheaitest.vercel.app",
  "https://sancheaitest1.vercel.app"
];

module.exports = async function handler(req, res) {
  const origin = req.headers.origin;

  // CORS and browser security headers.
  res.setHeader("Vary", "Origin");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  // Only accept requests from approved frontends.
  if (!origin || !allowedOrigins.includes(origin)) {
    return res.status(403).json({
      success: false,
      error: "Origin not allowed.",
      receivedOrigin: origin || "No Origin header"
    });
  }

  res.setHeader("Access-Control-Allow-Origin", origin);

  // Handle browser preflight requests.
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
    // Request the current OpenRouter model catalog.
    const response = await fetch(`${OPENROUTER}/models`, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
        "HTTP-Referer": origin,
        "X-OpenRouter-Title": "Sanche AI"
      },
      signal: AbortSignal.timeout(20000)
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      console.error("OpenRouter catalog error:", {
        status: response.status,
        error: data.error?.message || "Unknown catalog error"
      });

      return res.status(502).json({
        success: false,
        error: "OpenRouter could not provide the model catalog.",
        providerStatus: response.status
      });
    }

    // Keep only free models that support text input and output.
    const models = (data.data || [])
      .filter(model => {
        const input =
          model.architecture?.input_modalities || [];

        const output =
          model.architecture?.output_modalities || [];

        return (
          typeof model.id === "string" &&
          model.id.endsWith(":free") &&
          input.includes("text") &&
          output.includes("text")
        );
      })
      .map(model => ({
        id: model.id,
        name: model.name || model.id
      }))
      .sort((a, b) =>
        a.name.localeCompare(b.name)
      );

    if (models.length === 0) {
      console.error("OpenRouter returned zero compatible free models.");

      return res.status(502).json({
        success: false,
        error: "No compatible free text models were found."
      });
    }

    console.log(
      `Sanche AI loaded ${models.length} free models for ${origin}.`
    );

    // Preserve the frontend's expected response format.
    return res.status(200).json({
      models
    });

  } catch (error) {
    console.error("Sanche AI model loading error:", {
      message: error.message,
      name: error.name
    });

    return res.status(502).json({
      success: false,
      error: error.name === "TimeoutError"
        ? "OpenRouter model request timed out. Try again."
        : "Unable to retrieve free models.",
      details: error.message
    });
  }
};
