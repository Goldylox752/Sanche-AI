
const OPENROUTER = "https://openrouter.ai/api/v1";

const ALLOWED_ORIGINS = [
  "https://goldylox752.github.io",
  "https://sancheaitest.vercel.app",
  "https://sancheaitest1.vercel.app"
];

const REQUEST_TIMEOUT = 30000;
const CATALOG_TIMEOUT = 15000;
const MAX_OUTPUT_TOKENS = 1200;

const ROLES = [
  {
    name: "Analyst",
    prompt:
      "Analyze logically. Identify assumptions, key issues, evidence, " +
      "and structured solutions."
  },
  {
    name: "Researcher",
    prompt:
      "Research carefully. Separate established facts, estimates, " +
      "uncertainty, and claims requiring verification."
  },
  {
    name: "Creator",
    prompt:
      "Think creatively. Generate original ideas, opportunities, " +
      "and practical possibilities."
  },
  {
    name: "Engineer",
    prompt:
      "Approach the problem technically. Give systematic, realistic, " +
      "implementable solutions."
  },
  {
    name: "Challenger",
    prompt:
      "Challenge assumptions. Identify weaknesses, risks, " +
      "counterarguments, and alternative approaches."
  }
];

const sleep = ms =>
  new Promise(resolve => setTimeout(resolve, ms));


/* =====================================
   RESPONSE HELPERS
===================================== */

async function readJson(response) {
  const text = await response.text();

  if (!text) return {};

  try {
    return JSON.parse(text);
  } catch {
    return {
      rawResponse: text.slice(0, 1500)
    };
  }
}

function getErrorMessage(data, status) {
  const error = data?.error;

  if (typeof error === "string") {
    return `HTTP ${status}: ${error}`;
  }

  if (error?.message) {
    return `HTTP ${status}: ${error.message}`;
  }

  if (data?.message) {
    return `HTTP ${status}: ${data.message}`;
  }

  if (data?.rawResponse) {
    return `HTTP ${status}: ${data.rawResponse}`;
  }

  return `HTTP ${status}: Unknown provider error.`;
}

function getRequestError(error) {
  if (error?.name === "TimeoutError" ||
      error?.name === "AbortError") {
    return "Request timed out while waiting for OpenRouter.";
  }

  return error?.message || "Unknown request error.";
}


/* =====================================
   MODEL VALIDATION
===================================== */

function isFreeTextModel(model) {
  if (!model || typeof model.id !== "string") {
    return false;
  }

  const id = model.id.toLowerCase();

  if (!id.endsWith(":free")) return false;
  if (id.startsWith("~")) return false;

  if (
    id.includes("toolcall") ||
    id.includes("tool-call")
  ) {
    return false;
  }

  const input = model.architecture?.input_modalities;
  const output = model.architecture?.output_modalities;

  if (
    Array.isArray(input) &&
    !input.includes("text")
  ) {
    return false;
  }

  if (
    Array.isArray(output) &&
    !output.includes("text")
  ) {
    return false;
  }

  return true;
}


/* =====================================
   OPENROUTER MODEL CATALOG
===================================== */

async function getModelCatalog() {
  const response = await fetch(
    `${OPENROUTER}/models`,
    {
      method: "GET",
      headers: {
        Accept: "application/json"
      },
      signal: AbortSignal.timeout(CATALOG_TIMEOUT)
    }
  );

  const data = await readJson(response);

  if (!response.ok) {
    throw new Error(
      `OpenRouter catalog error: ${getErrorMessage(data, response.status)}`
    );
  }

  if (!Array.isArray(data.data)) {
    throw new Error(
      "OpenRouter returned an invalid model catalog."
    );
  }

  return data.data
    .filter(isFreeTextModel)
    .filter((model, index, array) =>
      array.findIndex(item => item.id === model.id) === index
    );
}


/* =====================================
   SEND REQUEST TO ONE MODEL
===================================== */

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
    throw new Error(
      getErrorMessage(data, response.status)
    );
  }

  const content = data.choices?.[0]?.message?.content;

  let answer = "";

  if (typeof content === "string") {
    answer = content.trim();
  } else if (Array.isArray(content)) {
    answer = content
      .map(item =>
        typeof item === "string"
          ? item
          : item?.text || ""
      )
      .join("\n")
      .trim();
  }

  if (!answer) {
    const finishReason =
      data.choices?.[0]?.finish_reason || "unknown";

    throw new Error(
      `Model returned an empty response. Finish reason: ${finishReason}.`
    );
  }

  return answer;
}


/* =====================================
   MODEL FALLBACK SYSTEM
===================================== */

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

  for (let index = 0; index < candidates.length; index++) {
    const model = candidates[index];

    attemptedModels.push(model);

    try {
      console.log(
        `Sanche AI: ${role} trying ${model}`
      );

      const answer = await askModel({
        model,
        system,
        prompt,
        apiKey,
        maxTokens,
        origin
      });

      console.log(
        `Sanche AI: ${role} succeeded using ${model}`
      );

      return {
        role,
        model,
        requestedModel: primaryModel,
        answer,
        response: answer,
        success: true,
        usedFallback: model !== primaryModel,
        attemptedModels,
        errors
      };

    } catch (error) {
      const message = getRequestError(error);

      errors.push({
        model,
        error: message
      });

      console.error(
        `Sanche AI ${role} failed: ${model} — ${message}`
      );

      if (index < candidates.length - 1) {
        await sleep(500);
      }
    }
  }

  return {
    role,
    model: primaryModel,
    requestedModel: primaryModel,
    answer: "All assigned models failed.",
    response: "All assigned models failed.",
    success: false,
    usedFallback: false,
    attemptedModels,
    errors
  };
}


/* =====================================
   BUILD FALLBACK MODELS
===================================== */

function buildFallbackPool(catalog, selected) {
  return catalog
    .map(model => model.id)
    .filter(id =>
      !selected.has(id) &&
      !id.startsWith("~")
    );
}

function getFallbacks(pool, index, count = 1) {
  if (!pool.length) return [];

  const choices = [];

  for (
    let i = 0;
    i < pool.length && choices.length < count;
    i++
  ) {
    const candidate =
      pool[(index + i) % pool.length];

    if (!choices.includes(candidate)) {
      choices.push(candidate);
    }
  }

  return choices;
}


/* =====================================
   BUILD REVIEWER PROMPT
===================================== */

function buildReviewerPrompt(question, results) {
  const successful = results.filter(
    result => result.success
  );

  const failed = results.filter(
    result => !result.success
  );

  const perspectives = results.map(item => `
ROLE: ${item.role}
REQUESTED MODEL: ${item.requestedModel}
MODEL USED: ${item.model}
STATUS: ${item.success ? "SUCCESS" : "FAILED"}

RESPONSE:
${item.success
  ? item.answer
  : "This specialist did not return a successful response."}

`).join("\n-----------------------------\n");

  return `
USER QUESTION:

${question}

COUNCIL PERSPECTIVES:

${perspectives}

SUCCESSFUL SPECIALISTS: ${successful.length}/5
FAILED SPECIALISTS: ${failed.length}/5

YOUR RESPONSIBILITY:

Produce one balanced, accurate, and useful final verdict.

Include:

1. Strongest shared conclusions.
2. Important disagreements.
3. Weak reasoning and unsupported claims.
4. Practical recommendations.
5. Limitations caused by failed members.
6. A clear final takeaway.

IMPORTANT RULES:

- Never invent responses from failed specialists.
- Never claim all five specialists agreed unless their responses support that.
- Separate facts, estimates, and predictions.
- Do not invent statistics, research, or citations.
- Explain uncertainty.
- Give practical and actionable recommendations.
- Be clear about what is known and what still needs verification.
`;
}


/* =====================================
   MAIN API HANDLER
===================================== */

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

  /* CORS VALIDATION */

  if (!origin || !ALLOWED_ORIGINS.includes(origin)) {
    return res.status(403).json({
      success: false,
      error: "Origin not allowed."
    });
  }

  res.setHeader(
    "Access-Control-Allow-Origin",
    origin
  );

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({
      success: false,
      error: "Method not allowed."
    });
  }

  /* API KEY */

  const apiKey = process.env.OPENROUTER_API_KEY;

  if (!apiKey) {
    console.error(
      "OPENROUTER_API_KEY is missing."
    );

    return res.status(500).json({
      success: false,
      error: "OPENROUTER_API_KEY is missing from Vercel."
    });
  }

  try {
    /* REQUEST BODY */

    let body = req.body || {};

    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        return res.status(400).json({
          success: false,
          error: "Invalid JSON request body."
        });
      }
    }

    const question = body.question;
    const models = body.models;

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

    /* VALIDATE SIX MODEL SELECTIONS */

    if (
      !Array.isArray(models) ||
      models.length !== 6 ||
      models.some(model =>
        typeof model !== "string" ||
        !model.endsWith(":free") ||
        model.startsWith("~") ||
        model.length > 200
      ) ||
      new Set(models).size !== 6
    ) {
      return res.status(400).json({
        success: false,
        error: "Select six unique compatible free model IDs."
      });
    }

    console.log(
      "Sanche AI: Starting Council request."
    );

    /* LOAD AND VERIFY CATALOG */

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

    /* FALLBACK POOL */

    const selected = new Set(models);

    const fallbackPool = buildFallbackPool(
      catalog,
      selected
    );

    console.log(
      `Sanche AI: ${catalog.length} compatible models found.`
    );

    console.log(
      `Sanche AI: ${fallbackPool.length} fallback models available.`
    );

    /* RUN FIVE SPECIALISTS */

    const results = await Promise.all(
      ROLES.map((role, index) =>
        runWithFallbacks({
          role: role.name,

          primaryModel: models[index],

          fallbackModels: getFallbacks(
            fallbackPool,
            index,
            1
          ),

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

    if (successful.length === 0) {
      console.error(
        "Sanche AI: All five specialists failed.",
        JSON.stringify(
          results.map(result => ({
            role: result.role,
            errors: result.errors
          }))
        )
      );

      return res.status(502).json({
        success: false,
        error: "All five Council members failed. See individual model errors.",
        results,
        successfulCount: 0,
        failedCount: 5,
        complete: false
      });
    }

    /* RUN FINAL REVIEWER */

    const reviewerResult = await runWithFallbacks({
      role: "Final Reviewer",

      primaryModel: models[5],

      fallbackModels: getFallbacks(
        fallbackPool,
        5,
        2
      ),

      system:
        "You are the Final Reviewer of Sanche AI. " +
        "Evaluate the available specialist responses. " +
        "Be balanced, accurate, critical, and transparent.",

      prompt: buildReviewerPrompt(
        question.trim(),
        results
      ),

      apiKey,

      maxTokens: 1800,

      origin
    });

    /* REVIEWER FAILURE */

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
          response: reviewerMessage,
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

    /* SUCCESSFUL COUNCIL RESPONSE */

    console.log(
      "Sanche AI: Final review completed."
    );

    return res.status(200).json({
      success: true,

      results,

      reviewer: {
        role: "Final Reviewer",
        model: reviewerResult.model,
        requestedModel: models[5],
        answer: reviewerResult.answer,
        response: reviewerResult.answer,
        success: true,
        usedFallback: reviewerResult.usedFallback,
        attemptedModels: reviewerResult.attemptedModels,
        errors: reviewerResult.errors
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
    const message = getRequestError(error);

    console.error(
      "Sanche AI Council handler error:",
      message
    );

    return res.status(500).json({
      success: false,
      error: message
    });
  }
};
