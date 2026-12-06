
const OPENROUTER = "https://openrouter.ai/api/v1";

const ALLOWED_ORIGINS = [
  "https://goldylox752.github.io",
  "https://sancheaitest.vercel.app",
  "https://sancheaitest1.vercel.app"
];

const roles = [
  {
    name: "Analyst",
    prompt:
      "Analyze the question logically. Identify assumptions, key issues and a structured solution."
  },
  {
    name: "Researcher",
    prompt:
      "Take a careful research perspective. Explain established facts, uncertainty and what needs verification."
  },
  {
    name: "Creator",
    prompt:
      "Approach this creatively. Generate original ideas and practical possibilities."
  },
  {
    name: "Engineer",
    prompt:
      "Approach this as a technical problem solver. Give systematic and practical solutions."
  },
  {
    name: "Challenger",
    prompt:
      "Challenge assumptions. Identify risks, weaknesses, counterarguments and alternatives."
  }
];

// Previously successful models are preferred as backups.
// Other currently available free text models are used as additional backups.
const PREFERRED_FALLBACKS = [
  "baidu/ernie-5.5-flash-preview:free",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free"
];

async function readJson(response) {
  return response.json().catch(() => ({}));
}

function isFreeTextModel(model) {
  if (!model || !model.id?.endsWith(":free")) {
    return false;
  }

  const input = model.architecture?.input_modalities;
  const output = model.architecture?.output_modalities;

  if (Array.isArray(input) && !input.includes("text")) {
    return false;
  }

  if (Array.isArray(output) && !output.includes("text")) {
    return false;
  }

  return true;
}

async function getModelCatalog() {
  const response = await fetch(`${OPENROUTER}/models`, {
    signal: AbortSignal.timeout(20000)
  });

  const data = await readJson(response);

  if (!response.ok) {
    throw new Error(
      data.error?.message || "Unable to retrieve OpenRouter models."
    );
  }

  return (data.data || []).filter(isFreeTextModel);
}

async function askModel(
  model,
  system,
  prompt,
  apiKey,
  maxTokens,
  origin
) {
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
        {
          role: "system",
          content: system
        },
        {
          role: "user",
          content: prompt
        }
      ],
      temperature: 0.6,
      max_tokens: maxTokens,
      provider: {
        allow_fallbacks: true
      }
    }),
    signal: AbortSignal.timeout(45000)
  });

  const data = await readJson(response);

  if (!response.ok || data.error) {
    const providerError = data.error || {};
    const message =
      providerError.message || "Unknown provider error";

    const errorType =
      providerError.metadata?.error_type || "";

    const providerCode =
      providerError.metadata?.provider_code || "";

    const details = [
      `HTTP ${response.status}`,
      message,
      errorType,
      providerCode
    ].filter(Boolean).join(" | ");

    console.error("Sanche AI provider error:", {
      model,
      details
    });

    throw new Error(details);
  }

  const answer = data.choices?.[0]?.message?.content;

  if (typeof answer !== "string" || !answer.trim()) {
    throw new Error("Provider returned an empty response.");
  }

  return answer.trim();
}

// Try the selected model first, followed by its assigned backups.
async function runWithFallbacks({
  role,
  primaryModel,
  fallbackModels,
  system,
  prompt,
  apiKey,
  maxTokens,
  origin
}) {
  const attemptedModels = [];
  const errors = [];

  const candidates = [
    primaryModel,
    ...fallbackModels
  ];

  for (const model of candidates) {
    if (!model || attemptedModels.includes(model)) {
      continue;
    }

    attemptedModels.push(model);

    try {
      const answer = await askModel(
        model,
        system,
        prompt,
        apiKey,
        maxTokens,
        origin
      );

      return {
        role,
        model,
        requestedModel: primaryModel,
        answer,
        success: true,
        usedFallback: model !== primaryModel,
        attemptedModels,
        errors
      };

    } catch (error) {
      const message = error.message || "Unknown error";

      errors.push({
        model,
        error: message
      });

      console.error(`${role} failed on ${model}:`, message);
    }
  }

  return {
    role,
    model: primaryModel,
    requestedModel: primaryModel,
    answer: errors.length
      ? errors.map(item =>
          `${item.model}: ${item.error}`
        ).join("\n")
      : "No model was available.",
    success: false,
    usedFallback: false,
    attemptedModels,
    errors
  };
}

module.exports = async function handler(req, res) {
  const origin = req.headers.origin;

  res.setHeader("Vary", "Origin");
  res.setHeader("Cache-Control", "no-store");

  if (!ALLOWED_ORIGINS.includes(origin)) {
    return res.status(403).json({
      error: "Origin not allowed."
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
      error: "Method not allowed."
    });
  }

  const apiKey = process.env.OPENROUTER_API_KEY;

  if (!apiKey) {
    return res.status(500).json({
      error: "AI engine is not configured. Check OPENROUTER_API_KEY."
    });
  }

  try {
    const { question, models } = req.body || {};

    // Validate the question.
    if (
      typeof question !== "string" ||
      !question.trim() ||
      question.length > 4000
    ) {
      return res.status(400).json({
        error: "Question must contain 1–4000 characters."
      });
    }

    // Validate six unique free model selections.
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

    // Retrieve the current model catalog.
    const catalog = await getModelCatalog();

    const available = new Set(
      catalog.map(model => model.id)
    );

    const unavailable = models.filter(
      model => !available.has(model)
    );

    if (unavailable.length > 0) {
      return res.status(400).json({
        error:
          "Some selected models are no longer available. Refresh your model list.",
        unavailable
      });
    }

    // Build a backup pool without reusing the six selected models.
    const selectedModels = new Set(models);

    const catalogIds = catalog
      .map(model => model.id)
      .filter(id => !selectedModels.has(id));

    const preferred = PREFERRED_FALLBACKS.filter(
      id =>
        available.has(id) &&
        !selectedModels.has(id)
    );

    const fallbackPool = [
      ...new Set([
        ...preferred,
        ...catalogIds
      ])
    ];

    // Assign two different backup models to each Council member.
    // Reserve two additional backups for the final reviewer.
    const fallbackAssignments = roles.map((role, index) => {
      const start = index * 2;

      return fallbackPool.slice(start, start + 2);
    });

    const reviewerFallbacks = fallbackPool.slice(10, 12);

    // Run all five Council members concurrently.
    const results = await Promise.all(
      roles.map((role, index) =>
        runWithFallbacks({
          role: role.name,
          primaryModel: models[index],
          fallbackModels: fallbackAssignments[index],
          system:
            `You are the ${role.name} of Sanche AI. ` +
            `${role.prompt} Be clear, accurate and honest.`,
          prompt: question.trim(),
          apiKey,
          maxTokens: 1000,
          origin
        })
      )
    );

    const successful = results.filter(
      result => result.success
    );

    const failed = results.filter(
      result => !result.success
    );

    if (successful.length === 0) {
      return res.status(502).json({
        success: false,
        error: "All five Council members failed, including their fallback attempts.",
        results,
        successfulCount: 0,
        failedCount: 5
      });
    }

    // Prepare the information for the sixth AI reviewer.
    const perspectives = results.map(item => `
ROLE: ${item.role}
MODEL USED: ${item.model}
STATUS: ${item.success ? "SUCCESS" : "FAILED"}
USED FALLBACK: ${item.usedFallback ? "YES" : "NO"}
RESPONSE:
${item.answer}
`).join("\n--------------------\n");

    const reviewerPrompt = `
USER QUESTION:
${question.trim()}

FIVE COUNCIL PERSPECTIVES:
${perspectives}

COUNCIL STATUS:
${successful.length} of 5 members responded successfully.
${failed.length} of 5 members failed.

Review all available perspectives.

Identify:
1. The strongest shared conclusions.
2. Important disagreements.
3. Weak reasoning or unsupported claims.
4. Practical recommendations.
5. Any limitations caused by failed Council members.

Produce one clear, balanced and useful final answer.

Never invent responses from failed members.
Do not claim facts were independently verified unless they were.
`;

    // Run the sixth reviewer with its own fallback options.
    const reviewerResult = await runWithFallbacks({
      role: "Final Reviewer",
      primaryModel: models[5],
      fallbackModels: reviewerFallbacks,
      system:
        "You are the final Sanche AI Council reviewer. " +
        "Your job is to compare, evaluate and synthesize the Council's responses. " +
        "Be accurate, balanced and transparent.",
      prompt: reviewerPrompt,
      apiKey,
      maxTokens: 2000,
      origin
    });

    if (!reviewerResult.success) {
      return res.status(502).json({
        success: false,
        error: "The Council responded, but the final reviewer and its fallbacks failed.",
        results,
        reviewerError: reviewerResult.answer,
        reviewerAttempts: reviewerResult.attemptedModels
      });
    }

    // Return the completed Council review.
    return res.status(200).json({
      success: true,
      results,
      finalAnswer: reviewerResult.answer,
      reviewer: reviewerResult.model,
      reviewerUsedFallback: reviewerResult.usedFallback,
      reviewerAttempts: reviewerResult.attemptedModels,
      successfulCount: successful.length,
      failedCount: failed.length,
      complete: successful.length === 5,
      warning: failed.length
        ? `${failed.length} Council member(s) failed after fallback attempts.`
        : null
    });

  } catch (error) {
    console.error("Sanche AI Council error:", error);

    return res.status(500).json({
      success: false,
      error: error.message || "AI Council request failed."
    });
  }
};
