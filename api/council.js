
const OPENROUTER = "https://openrouter.ai/api/v1";

const ALLOWED_ORIGINS = [
  "https://goldylox752.github.io",
  "https://sancheaitest.vercel.app",
  "https://sancheaitest1.vercel.app"
];

const ROLES = [
  {
    name: "Analyst",
    prompt:
      "Analyze logically. Identify assumptions, key issues, evidence, and a structured solution."
  },
  {
    name: "Researcher",
    prompt:
      "Research carefully. Separate established facts, reasonable estimates, uncertainty, and claims requiring verification."
  },
  {
    name: "Creator",
    prompt:
      "Think creatively. Generate original ideas, opportunities, and practical possibilities."
  },
  {
    name: "Engineer",
    prompt:
      "Approach the problem technically. Give systematic, realistic, implementable solutions."
  },
  {
    name: "Challenger",
    prompt:
      "Challenge assumptions. Identify weaknesses, risks, counterarguments, and alternative approaches."
  }
];

const PREFERRED_FALLBACKS = [
  "baidu/ernie-5.5-flash-preview:free",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free"
];

const sleep = ms =>
  new Promise(resolve => setTimeout(resolve, ms));

async function readJson(response) {
  return response.json().catch(() => ({}));
}

/* MODEL VALIDATION */

function isFreeTextModel(model) {
  if (!model || typeof model.id !== "string") {
    return false;
  }

  if (!model.id.endsWith(":free")) {
    return false;
  }

  // Exclude known tool-call-only models.
  if (
    model.id.toLowerCase().includes("toolcall") ||
    model.id.toLowerCase().includes("tool-call")
  ) {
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

/* MODEL CATALOG */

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

/* ERROR CLASSIFICATION */

function isRetryable(status, message) {
  const text = String(message || "").toLowerCase();

  if (
    status === 429 ||
    status >= 500 ||
    status === 408 ||
    status === 504
  ) {
    return true;
  }

  if (
    text.includes("empty response") ||
    text.includes("temporarily unavailable") ||
    text.includes("timeout") ||
    text.includes("rate limit") ||
    text.includes("overloaded")
  ) {
    return true;
  }

  return false;
}

/* OPENROUTER MODEL REQUEST */

async function askModel(
  model,
  system,
  prompt,
  apiKey,
  maxTokens,
  origin
) {
  const response = await fetch(
    `${OPENROUTER}/chat/completions`,
    {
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
      signal: AbortSignal.timeout(40000)
    }
  );

  const data = await readJson(response);

  if (!response.ok || data.error) {
    const providerError = data.error || {};

    const message =
      providerError.message || "Unknown provider error.";

    const error = new Error(
      `HTTP ${response.status} | ${message}`
    );

    error.status = response.status;
    error.retryable = isRetryable(
      response.status,
      message
    );

    throw error;
  }

  const answer = data.choices?.[0]?.message?.content;

  if (typeof answer !== "string" || !answer.trim()) {
    const error = new Error(
      "Provider returned an empty response."
    );

    error.retryable = true;

    throw error;
  }

  return answer.trim();
}

/* RETRY ONE MODEL BEFORE SWITCHING PROVIDERS */

async function tryModel({
  model,
  system,
  prompt,
  apiKey,
  maxTokens,
  origin
}) {
  const errors = [];
  const maxAttempts = 2;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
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
        success: true,
        answer,
        attempts: attempt,
        errors
      };

    } catch (error) {
      const message = error.message || "Unknown error.";

      errors.push(message);

      console.error(
        `Sanche AI: ${model}, attempt ${attempt}:`,
        message
      );

      if (!error.retryable || attempt === maxAttempts) {
        break;
      }

      // Back off before retrying temporary errors.
      await sleep(attempt * 2000);
    }
  }

  return {
    success: false,
    answer: "",
    attempts: errors.length,
    errors
  };
}

/* MODEL FALLBACK SYSTEM */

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
  const candidates = [
    ...new Set([
      primaryModel,
      ...fallbackModels
    ])
  ].filter(Boolean);

  const attemptedModels = [];
  const errors = [];

  for (const model of candidates) {
    attemptedModels.push(model);

    const result = await tryModel({
      model,
      system,
      prompt,
      apiKey,
      maxTokens,
      origin
    });

    if (result.success) {
      return {
        role,
        model,
        requestedModel: primaryModel,
        answer: result.answer,
        success: true,
        usedFallback: model !== primaryModel,
        attemptedModels,
        errors
      };
    }

    errors.push({
      model,
      errors: result.errors
    });
  }

  return {
    role,
    model: primaryModel,
    requestedModel: primaryModel,
    answer: "All assigned models failed.",
    success: false,
    usedFallback: false,
    attemptedModels,
    errors
  };
}

/* MAIN API HANDLER */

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

    /* VALIDATE QUESTION */

    if (
      typeof question !== "string" ||
      !question.trim() ||
      question.length > 4000
    ) {
      return res.status(400).json({
        error: "Question must contain 1–4000 characters."
      });
    }

    /* VALIDATE SIX MODELS */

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

    /* LOAD CURRENT CATALOG */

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
          "Some selected models are unavailable or incompatible. Refresh your free model list.",
        unavailable
      });
    }

    /* BUILD FALLBACK POOL */

    const selected = new Set(models);

    const preferred = PREFERRED_FALLBACKS.filter(
      id =>
        available.has(id) &&
        !selected.has(id)
    );

    const remaining = catalog
      .map(model => model.id)
      .filter(id => !selected.has(id));

    const fallbackPool = [
      ...new Set([
        ...preferred,
        ...remaining
      ])
    ];

    /*
      Give each specialist two fallback choices.
      Backup models can be shared between specialists.
      This avoids exhausting the backup pool.
    */

    function getFallbacks(index) {
      if (fallbackPool.length === 0) {
        return [];
      }

      if (fallbackPool.length === 1) {
        return [fallbackPool[0]];
      }

      return [
        fallbackPool[index % fallbackPool.length],
        fallbackPool[(index + 1) % fallbackPool.length]
      ];
    }

    /* RUN FIVE SPECIALISTS IN PARALLEL */

    const councilPromises = ROLES.map(
      async (role, index) => {
        return runWithFallbacks({
          role: role.name,
          primaryModel: models[index],
          fallbackModels: getFallbacks(index),
          system:
            `You are the ${role.name} of Sanche AI. ` +
            `${role.prompt} ` +
            "Be clear, accurate, useful, and honest. " +
            "Do not invent statistics, sources, or facts.",
          prompt: question.trim(),
          apiKey,
          maxTokens: 1200,
          origin
        });
      }
    );

    const results = await Promise.all(councilPromises);

    const successful = results.filter(
      result => result.success
    );

    const failed = results.filter(
      result => !result.success
    );

    /* ALL FIVE FAILED */

    if (successful.length === 0) {
      return res.status(502).json({
        success: false,
        error:
          "All five Council members failed after retry and fallback attempts.",
        results,
        successfulCount: 0,
        failedCount: 5,
        complete: false
      });
    }

    /* PREPARE REVIEWER INPUT */

    const perspectives = results.map(item => `
ROLE: ${item.role}
MODEL REQUESTED: ${item.requestedModel}
MODEL USED: ${item.model}
STATUS: ${item.success ? "SUCCESS" : "FAILED"}
USED FALLBACK: ${item.usedFallback ? "YES" : "NO"}

RESPONSE:
${item.success ? item.answer : "This Council member did not provide a successful response."}
`).join("\n--------------------\n");

    const reviewerPrompt = `
USER QUESTION:
${question.trim()}

COUNCIL PERSPECTIVES:
${perspectives}

PARTICIPATION:
${successful.length} of 5 Council members responded successfully.
${failed.length} of 5 Council members failed.

YOUR RESPONSIBILITY:

Review the available responses and produce one balanced final answer.

Include:

1. Strongest shared conclusions.
2. Important disagreements.
3. Weak reasoning and unsupported claims.
4. Practical recommendations.
5. Limitations caused by failed members.
6. A clear final takeaway.

IMPORTANT RULES:

- Never invent responses from failed members.
- Never claim all five specialists agreed unless their responses support that conclusion.
- Distinguish verified facts from estimates and predictions.
- Do not invent statistics, research, citations, or market forecasts.
- Explain uncertainty when evidence is limited.
- Give the user a practical and actionable conclusion.
`;

    /* RUN FINAL REVIEWER */

    const reviewerResult = await runWithFallbacks({
      role: "Final Reviewer",
      primaryModel: models[5],
      fallbackModels: getFallbacks(5),
      system:
        "You are the final AI reviewer of Sanche AI. " +
        "Evaluate the available specialist responses. " +
        "Be balanced, accurate, critical, and transparent.",
      prompt: reviewerPrompt,
      apiKey,
      maxTokens: 2200,
      origin
    });

    /* REVIEWER FAILURE */

    if (!reviewerResult.success) {
      return res.status(502).json({
        success: false,
        error:
          "The Council responded, but the final reviewer and its backups failed.",
        results,
        reviewerError: reviewerResult.errors,
        successfulCount: successful.length,
        failedCount: failed.length,
        complete: false
      });
    }

    /* FINAL RESPONSE */

    return res.status(200).json({
      success: true,

      results,

      reviewer: {
        role: "Final Reviewer",
        model: reviewerResult.model,
        requestedModel: models[5],
        answer: reviewerResult.answer,
        success: true,
        usedFallback: reviewerResult.usedFallback,
        attemptedModels: reviewerResult.attemptedModels
      },

      finalAnswer: reviewerResult.answer,

      successfulCount: successful.length,
      failedCount: failed.length,

      complete: successful.length === 5,

      warning: failed.length
        ? `${failed.length} Council member(s) failed after retry and fallback attempts.`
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
