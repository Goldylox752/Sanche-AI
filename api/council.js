
const OPENROUTER = "https://openrouter.ai/api/v1";

const ALLOWED_ORIGINS = [
  "https://goldylox752.github.io",
  "https://sancheaitest.vercel.app",
  "https://sancheaitest1.vercel.app"
];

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

/* MODEL COMPATIBILITY */

function isFreeTextModel(model) {
  if (!model || typeof model.id !== "string") {
    return false;
  }

  const id = model.id.toLowerCase();
  const input = model.architecture?.input_modalities || [];
  const output = model.architecture?.output_modalities || [];

  return (
    id.endsWith(":free") &&
    !id.includes("toolcall") &&
    !id.includes("tool-call") &&
    input.includes("text") &&
    output.includes("text")
  );
}

/* MODEL CATALOG */

async function getModelCatalog() {
  const response = await fetch(`${OPENROUTER}/models`, {
    signal: AbortSignal.timeout(10000)
  });

  const data = await readJson(response);

  if (!response.ok) {
    throw new Error("Unable to retrieve OpenRouter models.");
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
          { role: "system", content: system },
          { role: "user", content: prompt }
        ],
        temperature: 0.6,
        max_tokens: maxTokens,
        provider: {
          allow_fallbacks: true
        }
      }),
      signal: AbortSignal.timeout(12000)
    }
  );

  const data = await readJson(response);

  if (!response.ok || data.error) {
    throw new Error(
      `HTTP ${response.status}: ${
        data.error?.message || "Provider request failed."
      }`
    );
  }

  const answer = data.choices?.[0]?.message?.content;

  if (typeof answer !== "string" || !answer.trim()) {
    throw new Error("Provider returned an empty response.");
  }

  return answer.trim();
}

/* FALLBACK ENGINE */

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
    ...new Set([primaryModel, ...fallbackModels])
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
      const message = error.message || "Unknown model error.";

      errors.push({
        model,
        error: message
      });

      console.error(
        `Sanche AI ${role} failed on ${model}:`,
        message
      );

      // Brief pause before trying another provider.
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

/* MAIN HANDLER */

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
      error: "OPENROUTER_API_KEY is not configured."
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
        success: false,
        error: "Provide six unique free model IDs."
      });
    }

    /* CHECK CURRENT MODEL CATALOG */

    const catalog = await getModelCatalog();
    const available = new Set(catalog.map(m => m.id));

    const unavailable = models.filter(
      model => !available.has(model)
    );

    if (unavailable.length) {
      return res.status(400).json({
        success: false,
        error: "Some selected models are no longer available. Refresh your model list.",
        unavailable
      });
    }

    /* BUILD BACKUP POOL */

    const selected = new Set(models);

    const fallbackPool = catalog
      .map(model => model.id)
      .filter(id => !selected.has(id));

    function getFallbacks(index, count = 1) {
      if (!fallbackPool.length) return [];

      const choices = [];

      for (let i = 0; i < fallbackPool.length && choices.length < count; i++) {
        const candidate =
          fallbackPool[(index + i) % fallbackPool.length];

        if (!choices.includes(candidate)) {
          choices.push(candidate);
        }
      }

      return choices;
    }

    /* RUN FIVE SPECIALISTS CONCURRENTLY */

    const results = await Promise.all(
      ROLES.map((role, index) =>
        runWithFallbacks({
          role: role.name,
          primaryModel: models[index],
          fallbackModels: getFallbacks(index, 1),
          system:
            `You are the ${role.name} of Sanche AI. ` +
            `${role.prompt} ` +
            "Be accurate, useful, clear, and honest. " +
            "Never invent statistics or sources.",
          prompt: question.trim(),
          apiKey,
          maxTokens: 1000,
          origin
        })
      )
    );

    const successful = results.filter(r => r.success);
    const failed = results.filter(r => !r.success);

    console.log(
      `Council completed: ${successful.length}/5 specialists succeeded.`
    );

    /* DO NOT LOSE ALL RESULTS IF SPECIALISTS FAIL */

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
MODEL: ${item.model}
STATUS: ${item.success ? "SUCCESS" : "FAILED"}

RESPONSE:
${item.success ? item.answer : "No successful response received."}
`).join("\n--------------------\n");

    const reviewerPrompt = `
USER QUESTION:
${question.trim()}

FIVE COUNCIL PERSPECTIVES:
${perspectives}

${successful.length} of 5 specialists responded successfully.

YOUR TASK:

Produce a balanced final verdict.

Include:
1. Strongest shared conclusions.
2. Important disagreements.
3. Weak reasoning and unsupported claims.
4. Practical recommendations.
5. Limitations caused by failed members.
6. A clear final takeaway.

RULES:
- Never invent responses from failed members.
- Do not claim unanimous agreement without evidence.
- Separate facts, estimates, and predictions.
- Do not invent statistics, citations, or research.
- Be transparent about uncertainty.
- Make the final answer useful and actionable.
`;

    /* RUN FINAL REVIEWER WITH TWO BACKUPS */

    const reviewerResult = await runWithFallbacks({
      role: "Final Reviewer",
      primaryModel: models[5],
      fallbackModels: getFallbacks(5, 2),
      system:
        "You are the Final Reviewer of Sanche AI. " +
        "Evaluate all available specialist perspectives. " +
        "Be balanced, accurate, critical, and transparent.",
      prompt: reviewerPrompt,
      apiKey,
      maxTokens: 1800,
      origin
    });

    /* PRESERVE RESULTS EVEN IF REVIEWER FAILS */

    if (!reviewerResult.success) {
      const message =
        "The five specialists have completed their analysis, " +
        "but the Final Reviewer could not generate a verdict. " +
        "Your successful specialist responses are preserved. " +
        "Please try the review again.";

      console.error("Final Reviewer failed:", reviewerResult.errors);

      return res.status(200).json({
        success: true,
        results,
        reviewer: {
          role: "Final Reviewer",
          model: models[5],
          requestedModel: models[5],
          answer: message,
          success: false,
          usedFallback: false,
          attemptedModels: reviewerResult.attemptedModels
        },
        finalAnswer: message,
        successfulCount: successful.length,
        failedCount: failed.length,
        complete: false,
        warning: "The Final Reviewer and its backups failed."
      });
    }

    /* SUCCESSFUL FINAL RESPONSE */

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
    console.error("Sanche AI Council error:", error);

    return res.status(500).json({
      success: false,
      error: error.message || "AI Council request failed."
    });
  }
};
