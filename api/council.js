
const OPENROUTER = "https://openrouter.ai/api/v1";

const ALLOWED_ORIGINS = [
  "https://goldylox752.github.io",
  "https://sancheaitest.vercel.app",
  "https://sancheaitest1.vercel.app"
];

const roles = [
  {
    name: "Analyst",
    prompt: "Analyze the question logically. Identify assumptions, key issues and a structured solution."
  },
  {
    name: "Researcher",
    prompt: "Take a careful research perspective. Explain established facts, uncertainty and what needs verification."
  },
  {
    name: "Creator",
    prompt: "Approach this creatively. Generate original ideas and practical possibilities."
  },
  {
    name: "Engineer",
    prompt: "Approach this as a technical problem solver. Give systematic and practical solutions."
  },
  {
    name: "Challenger",
    prompt: "Challenge assumptions. Identify risks, weaknesses, counterarguments and alternatives."
  }
];

async function askModel(model, system, prompt, apiKey, maxTokens, origin) {
  const response = await fetch(`${OPENROUTER}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": origin,
      "X-OpenRouter-Title": "Sanche AI"
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: prompt }
      ],
      temperature: 0.6,
      max_tokens: maxTokens
    }),
    signal: AbortSignal.timeout(45000)
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      data.error?.message || `Provider error ${response.status}`
    );
  }

  const answer = data.choices?.[0]?.message?.content;

  if (typeof answer !== "string" || !answer.trim()) {
    throw new Error("Empty model response");
  }

  return answer.trim();
}

module.exports = async function handler(req, res) {
  const origin = req.headers.origin;

  res.setHeader("Vary", "Origin");
  res.setHeader("Cache-Control", "no-store");

  if (!ALLOWED_ORIGINS.includes(origin)) {
    return res.status(403).json({
      error: "Origin not allowed"
    });
  }

  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({
      error: "Method not allowed"
    });
  }

  const apiKey = process.env.OPENROUTER_API_KEY;

  if (!apiKey) {
    return res.status(500).json({
      error: "AI engine is not configured."
    });
  }

  try {
    const { question, models } = req.body || {};

    if (
      typeof question !== "string" ||
      !question.trim() ||
      question.length > 4000
    ) {
      return res.status(400).json({
        error: "Question must contain 1–4000 characters."
      });
    }

    if (
      !Array.isArray(models) ||
      models.length !== 6 ||
      models.some(model =>
        typeof model !== "string" ||
        !model.endsWith(":free") ||
        model.length > 200
      ) ||
      new Set(models).size !== 6
    ) {
      return res.status(400).json({
        error: "Provide six unique free model IDs."
      });
    }

    // Validate the six selected models against the current catalog.
    const catalogResponse = await fetch(`${OPENROUTER}/models`);

    if (!catalogResponse.ok) {
      throw new Error("Unable to validate model selection.");
    }

    const catalog = await catalogResponse.json();

    const available = new Set(
      (catalog.data || [])
        .filter(model => model.id?.endsWith(":free"))
        .map(model => model.id)
    );

    if (models.some(model => !available.has(model))) {
      return res.status(400).json({
        error: "One or more selected free models are unavailable. Refresh the model list."
      });
    }

    // Run five independent Council members concurrently.
    const results = await Promise.all(
      roles.map(async (role, index) => {
        try {
          const answer = await askModel(
            models[index],
            `You are the ${role.name} of Sanche AI. ${role.prompt} Be clear and honest.`,
            question.trim(),
            apiKey,
            800,
            origin
          );

          return {
            role: role.name,
            model: models[index],
            answer,
            success: true
          };
        } catch (error) {
          return {
            role: role.name,
            model: models[index],
            answer: error.message,
            success: false
          };
        }
      })
    );

    const successful = results.filter(item => item.success);

    if (successful.length === 0) {
      return res.status(502).json({
        error: "All five Council models failed.",
        results
      });
    }

    const perspectives = results.map(item =>
      `ROLE: ${item.role}
MODEL: ${item.model}
STATUS: ${item.success ? "SUCCESS" : "FAILED"}
RESPONSE:
${item.answer}`
    ).join("\n\n--------------------\n\n");

    // Sixth model reviews and synthesizes the Council.
    let finalAnswer;

    try {
      finalAnswer = await askModel(
        models[5],
        "You are the final Sanche AI Council reviewer. Compare the five perspectives, identify agreement and disagreement, evaluate reasoning, and produce one useful, balanced answer. Do not invent facts or claim independent verification. Disclose failed model responses.",
        `USER QUESTION:
${question.trim()}

COUNCIL RESPONSES:
${perspectives}

Write the final unified answer.`,
        apiKey,
        1600,
        origin
      );
    } catch (error) {
      return res.status(502).json({
        error: "The Council responded, but the final reviewer failed.",
        results
      });
    }

    return res.status(200).json({
      success: true,
      results,
      finalAnswer,
      reviewer: models[5]
    });

  } catch (error) {
    console.error("Council error:", error);

    return res.status(500).json({
      error: error.message || "AI Council request failed."
    });
  }
};
