
const OPENROUTER = "https://openrouter.ai/api/v1";

const ALLOWED_ORIGINS = [
  "https://goldylox752.github.io",
  "https://sancheaitest.vercel.app",
  "https://sancheaitest1.vercel.app"
];

const REQUEST_TIMEOUT = 25000;
const MAX_OUTPUT_TOKENS = 1200;

const ROLES = [
  {
    name: "Analyst",
    prompt: "Analyze logically. Identify assumptions, key issues, evidence, and structured solutions."
  },
  {
    name: "Researcher",
    prompt: "Research carefully. Separate established facts, estimates, uncertainty, and claims requiring verification."
  },
  {
    name: "Creator",
    prompt: "Think creatively. Generate original ideas, opportunities, and practical possibilities."
  },
  {
    name: "Engineer",
    prompt: "Approach the problem technically. Give systematic, realistic, implementable solutions."
  },
  {
    name: "Challenger",
    prompt: "Challenge assumptions. Identify weaknesses, risks, counterarguments, and alternative approaches."
  }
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

  const id = model.id.toLowerCase();
  const input = model.architecture?.input_modalities;
  const output = model.architecture?.output_modalities;

  if (!id.endsWith(":free")) return false;
  if (id.includes("toolcall") || id.includes("tool-call")) return false;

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
    signal: AbortSignal.timeout(15000)
  });

  const data = await readJson(response);

  if (!response.ok) {
    throw new Error(
      `OpenRouter catalog error: HTTP ${response.status}`
    );
  }

  return (data.data || []).filter(isFreeTextModel);
}

/* MODEL REQUEST */

async function askModel({
  model,
  system,
  prompt,
  apiKey,
  maxTokens,
  origin
}) {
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
      signal: AbortSignal.timeout(REQUEST_TIMEOUT)
    }
  );

  const data = await readJson(response);

  if (!response.ok || data.error) {
    const providerMessage =
      data.error?.message ||
      data.message ||
      "Unknown OpenRouter provider error.";

    throw new Error(
      `HTTP ${response.status}: ${providerMessage}`
    );
  }

  const content = data.choices?.[0]?.message?.content;

  let answer = "";

  if (typeof content === "string") {
    answer = content.trim();
  } else if (Array.isArray(content)) {
    answer = content
      .map(item => item.text || "")
      .join("\n")
      .trim();
  }

  if (!answer) {
    throw new Error(
      "The provider returned an empty response."
    );
  }

  return answer;
}

/* MODEL FALLBACK */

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

    try {
      const answer = await askModel({
        model,
        system,
        prompt,
        apiKey,
        maxTokens,
        origin
      });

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
      const message =
        error.message || "Unknown request error.";

      errors.push({
        model,
        error: message
      });

      console.error(
        `Sanche AI ${role} failed on ${model}: ${message}`
      );

      if (attemptedModels.length < candidates.length) {
        await sleep(500);
      }
    }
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

  res.setHeader(
    "Access-Control-Allow-Methods",
    "POST, OPTIONS"
  );

  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type"
  );

  if (!origin || !ALLOWED_ORIGINS.includes(origin)) {
    return res.status(403).json({
      success: false,
      error: "Origin not allowed."
    });
  }

  res.setHeader("Access-Control-Allow-Origin", origin);

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({
      success: false,
      error: "Method not allowed."
    });
  }

  const apiKey = process.env.OPENROUTER_API_KEY;

  if (!apiKey) {
    return res.status(500).json({
      success: false,
      error: "OPENROUTER_API_KEY is missing from Vercel."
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
        success: false,
        error: "Question must contain 1–4000 characters."
      });
    }

    /* VALIDATE MODEL SELECTION */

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
        success: false,
        error: "Select six unique free model IDs."
      });
    }

    /* VERIFY MODELS */

    const catalog = await getModelCatalog();

    const available = new Set(
      catalog.map(model => model.id)
    );

    const unavailable = models.filter(
      model => !available.has(model)
    );

    if (unavailable.length) {
      return res.status(400).json({
        success: false,
        error: "Some selected models are unavailable. Refresh the model list.",
        unavailable
      });
    }

    /* BUILD FALLBACK POOL */

    const selected = new Set(models);

    const fallbackPool = catalog
      .map(model => model.id)
      .filter(id => !selected.has(id));

    function getFallbacks(index, count = 1) {
      if (!fallbackPool.length) {
        return [];
      }

      const choices = [];

      for (
        let i = 0;
        i < fallbackPool.length && choices.length < count;
        i++
      ) {
        const candidate =
          fallbackPool[(index + i) % fallbackPool.length];

        if (!choices.includes(candidate)) {
          choices.push(candidate);
        }
      }

      return choices;
    }

    /* RUN FIVE SPECIALISTS IN PARALLEL */

    const results = await Promise.all(
      ROLES.map((role, index) =>
        runWithFallbacks({
          role: role.name,
          primaryModel: models[index],
          fallbackModels: getFallbacks(index, 1),
          system:
            `You are the ${role.name} of Sanche AI. ` +
            `${role.prompt} ` +
            "Be accurate, clear, practical, and honest. " +
            "Never invent statistics, sources, or facts.",
          prompt: question.trim(),
          apiKey,
          maxTokens: MAX_OUTPUT_TOKENS,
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

    console.log(
      `Sanche AI Council: ${successful.length}/5 specialists succeeded.`
    );

    /* ALL SPECIALISTS FAILED */

    if (!successful.length) {
      return res.status(502).json({
        success: false,
        error: "All five Council members failed.",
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

RESPONSE:
${item.success
  ? item.answer
  : "This Council member did not provide a successful response."}
`).join("\n--------------------\n");

    const reviewerPrompt = `
USER QUESTION:
${question.trim()}

COUNCIL PERSPECTIVES:
${perspectives}

${successful.length} of 5 Council members responded successfully.
${failed.length} of 5 Council members failed.

YOUR RESPONSIBILITY:

Produce one balanced and useful final verdict.

Include:

1. Strongest shared conclusions.
2. Important disagreements.
3. Weak reasoning and unsupported claims.
4. Practical recommendations.
5. Limitations caused by failed members.
6. A clear final takeaway.

IMPORTANT RULES:

- Never invent responses from failed members.
- Never claim all five specialists agreed unless their responses support that.
- Separate facts, estimates, and predictions.
- Do not invent statistics, research, or citations.
- Explain uncertainty.
- Give practical and actionable recommendations.
`;

    /* RUN FINAL REVIEWER */

    const reviewerResult = await runWithFallbacks({
      role: "Final Reviewer",
      primaryModel: models[5],
      fallbackModels: getFallbacks(5, 2),
      system:
        "You are the Final Reviewer of Sanche AI. " +
        "Evaluate the available specialist responses. " +
        "Be balanced, accurate, critical, and transparent.",
      prompt: reviewerPrompt,
      apiKey,
      maxTokens: 1800,
      origin
    });

    /* REVIEWER FAILED — PRESERVE SPECIALIST ANSWERS */

    if (!reviewerResult.success) {
      const reviewerMessage =
        "The specialists responded, but the Final Reviewer could not complete its review. " +
        "The individual Council responses are available above.";

      return res.status(200).json({
        success: true,
        results,
        reviewer: {
          role: "Final Reviewer",
          model: models[5],
          requestedModel: models[5],
          answer: reviewerMessage,
          success: false,
          usedFallback: false,
          attemptedModels: reviewerResult.attemptedModels,
          errors: reviewerResult.errors
        },
        finalAnswer: reviewerMessage,
        successfulCount: successful.length,
        failedCount: failed.length,
        complete: false,
        warning: "Final Reviewer failed. Specialist responses were preserved."
      });
    }

    /* SUCCESS */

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
        ? `${failed.length} Council member(s) failed.`
        : null
    });

  } catch (error) {
    console.error(
      "Sanche AI Council error:",
      error
    );

    return res.status(500).json({
      success: false,
      error: error.message || "AI Council request failed."
    });
  }
};
