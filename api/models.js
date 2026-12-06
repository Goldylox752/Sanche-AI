
const OPENROUTER = "https://openrouter.ai/api/v1";

const allowedOrigins = [
  "https://goldylox752.github.io",
  "https://sancheaitest.vercel.app",
  "https://sancheaitest1.vercel.app"
];

module.exports = async function handler(req, res) {
  const origin = req.headers.origin;

  res.setHeader("Vary", "Origin");

  if (!allowedOrigins.includes(origin)) {
    return res.status(403).json({
      error: "Origin not allowed"
    });
  }

  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "GET") {
    return res.status(405).json({
      error: "Method not allowed"
    });
  }

  try {
    const response = await fetch(`${OPENROUTER}/models`);

    if (!response.ok) {
      throw new Error("OpenRouter model catalog request failed");
    }

    const data = await response.json();

    const models = (data.data || [])
      .filter(model =>
        model.id?.endsWith(":free") &&
        model.architecture?.input_modalities?.includes("text") &&
        model.architecture?.output_modalities?.includes("text")
      )
      .map(model => ({
        id: model.id,
        name: model.name || model.id
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    return res.status(200).json({ models });

  } catch (error) {
    console.error("Model loading error:", error);

    return res.status(502).json({
      error: "Unable to retrieve free models."
    });
  }
};
