
const OPENROUTER = "https://openrouter.ai/api/v1";
const GEMINI = "https://generativelanguage.googleapis.com/v1beta";

const ALLOWED_ORIGINS = [
  "https://sancheai.vercel.app",
  "https://sancheaitest.vercel.app",
  "https://sancheaitest1.vercel.app",
  "https://goldylox752.github.io"
];

const REQUEST_TIMEOUT = 30000;
const MAX_OUTPUT_TOKENS = 1200;

const ROLES = [
  {
    name: "Analyst",
    prompt:
      "Analyze logically. Identify assumptions, key issues, evidence, and structured solutions."
  },
  {
    name: "Researcher",
    prompt:
      "Research carefully. Separate established facts, estimates, uncertainty, and claims requiring verification."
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

/* =====================================
   CORS
===================================== */

function setCors(req, res) {
  const origin = req.headers.origin || "";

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

  if (origin && !ALLOWED_ORIGINS.includes(origin)) {
    res.status(403).json({
      success: false,
      error: "Origin not allowed.",
      receivedOrigin: origin,
      allowedOrigins: ALLOWED_ORIGINS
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

/* =====================================
   GENERAL HELPERS
===================================== */

async function readJson(response) {
  const text = await response.text();

  if (!text) return {};

  try {
    return JSON.parse(text);
  } catch {
    return {
      rawResponse: text.slice(0, 1000)
    };
  }
}

function errorMessage(data, status) {
  return (
    data?.error?.message ||
    data?.error ||
    data?.message ||
    data?.rawResponse ||
    `HTTP ${status}: Unknown provider error`
  );
}

async function fetchWithTimeout(url, options = {}) {
  return fetch(url, {
    ...options,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT)
  });
}

/* =====================================
   MODEL ID PARSING
===================================== */

function parseModelId(value) {
  if (typeof value !== "string") {
    throw new Error("Invalid model ID.");
  }

  if (value.startsWith("gemini:")) {
    const id = value.slice("gemini:".length);

    if (!id || id.includes("..") || id.includes("/")) {
      throw new Error("Invalid Gemini model ID.");
    }

    return {
      provider: "gemini",
      model: id
    };
  }

  if (value.startsWith("openrouter:")) {
    const id = value.slice("openrouter:".length);

    if (
      !id ||
      !id.includes("/") ||
      !id.endsWith(":free") ||
      id.startsWith("~")
    ) {
      throw new Error("Invalid OpenRouter free model ID.");
    }

    return {
      provider: "openrouter",
      model: id
    };
  }

  throw new Error(
    `Unsupported model provider prefix: ${value}`
  );
}

/* =====================================
   GEMINI REQUEST
===================================== */

async function askGemini(model, system, prompt, maxTokens) {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is missing from Vercel."
    );
  }

  const url =
    `${GEMINI}/models/` +
    `${encodeURIComponent(model)}:generateContent`;

  const response = await fetchWithTimeout(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey
    },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: system }]
      },
      contents: [
        {
          role: "user",
          parts: [{ text: prompt }]
        }
      ],
      generationConfig: {
        temperature: 0.6,
        maxOutputTokens: maxTokens
      }
    })
  });

  const data = await readJson(response);

  if (!response.ok) {
    throw new Error(
      `Gemini ${response.status}: ${errorMessage(data, response.status)}`
    );
  }

  const answer = (data.candidates?.[0]?.content?.parts || [])
    .map(part => part.text || "")
    .join("\n")
    .trim();

  if (!answer) {
    const reason =
      data.promptFeedback?.blockReason ||
      data.candidates?.[0]?.finishReason ||
      "No response returned";

    throw new Error(`Gemini returned no answer: ${reason}`);
  }

  return answer;
}

/* =====================================
   OPENROUTER REQUEST
===================================== */

async function askOpenRouter(model, system, prompt, maxTokens, origin) {
  const apiKey = process.env.OPENROUTER_API_KEY;

  if (!apiKey) {
    throw new Error(
      "OPENROUTER_API_KEY is missing from Vercel."
    );
  }

  const response = await fetchWithTimeout(
    `${OPENROUTER}/chat/completions`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": origin || "https://sancheai.vercel.app",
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
        max_tokens: maxTokens
      })
    }
  );

  const data = await readJson(response);

  if (!response.ok || data.error) {
    throw new Error(
      `OpenRouter ${response.status}: ${errorMessage(data, response.status)}`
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
    throw new Error("OpenRouter returned an empty answer.");
  }

  return answer;
}

/* =====================================
   UNIVERSAL MODEL REQUEST
===================================== */

async function askModel({
  modelId,
  system,
  prompt,
  maxTokens,
  origin
}) {
  const parsed = parseModelId(modelId);

  if (parsed.provider === "gemini") {
    return askGemini(
      parsed.model,
      system,
      prompt,
      maxTokens
    );
  }

  if (parsed.provider === "openrouter") {
    return askOpenRouter(
      parsed.model,
      system,
      prompt,
      maxTokens,
      origin
    );
  }

  throw new Error("Unsupported AI provider.");
}

/* =====================================
   RUN ONE COUNCIL MEMBER
===================================== */

async function runMember(role, modelId, prompt, origin) {
  try {
    const answer = await askModel({
      modelId,
      system:
        `You are the ${role.name} of Sanche AI. ` +
        `${role.prompt} ` +
        "Be accurate, clear, practical, and honest. " +
        "Never invent facts, statistics, or sources.",
      prompt,
      maxTokens: MAX_OUTPUT_TOKENS,
      origin
    });

    return {
      role: role.name,
      model: modelId,
      success: true,
      answer,
      response: answer,
      errors: []
    };
  } catch (error) {
    const message = error.message || "Unknown error";

    console.error(
      `Sanche AI ${role.name} failed:`,
      message
    );

    return {
      role: role.name,
      model: modelId,
      success: false,
      answer: "",
      response: "",
      error: message,
      errors: [
        {
          model: modelId,
          error: message
        }
      ]
    };
  }
}

/* =====================================
   FINAL REVIEWER PROMPT
===================================== */

function buildReviewerPrompt(question, results) {
  const perspectives = results.map(result => `
ROLE: ${result.role}
MODEL: ${result.model}
STATUS: ${result.success ? "SUCCESS" : "FAILED"}

RESPONSE:
${result.success
  ? result.answer
  : "This specialist failed and did not provide a response."}
`).join("\n-----------------------------\n");

  return `
ORIGINAL QUESTION:

${question}

FIVE COUNCIL PERSPECTIVES:

${perspectives}

YOUR RESPONSIBILITY:

Review the available specialist responses and produce one
balanced, accurate, useful final verdict.

Include:

1. Strongest shared conclusions.
2. Important disagreements.
3. Weak reasoning and unsupported claims.
4. Practical recommendations.
5. Limitations caused by failed specialists.
6. A clear final takeaway.

RULES:

- Never invent responses from failed specialists.
- Do not claim all five specialists agreed unless supported.
- Separate facts, estimates, and predictions.
- Never invent statistics or citations.
- Explain uncertainty.
- Give practical recommendations.
`;
}

/* =====================================
   MAIN HANDLER
===================================== */

module.exports = async function handler(req, res) {
  if (!setCors(req, res)) return;

  if (req.method !== "POST") {
    return res.status(405).json({
      success: false,
      error: "Method not allowed."
    });
  }

  try {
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

    const question =
      typeof body.question === "string"
        ? body.question.trim()
        : "";

    const models = body.models;

    if (!question || question.length > 4000) {
      return res.status(400).json({
        success: false,
        error: "Question must contain 1–4000 characters."
      });
    }

    if (
      !Array.isArray(models) ||
      models.length !== 6 ||
      models.some(model => typeof model !== "string") ||
      new Set(models).size !== 6
    ) {
      return res.status(400).json({
        success: false,
        error: "Six unique model IDs are required: five specialists and one reviewer."
      });
    }

    // Validate all six provider-prefixed model IDs.
    try {
      models.forEach(parseModelId);
    } catch (error) {
      return res.status(400).json({
        success: false,
        error: error.message
      });
    }

    // Check required provider keys before making requests.
    const selectedProviders = new Set(
      models.map(model => parseModelId(model).provider)
    );

    if (
      selectedProviders.has("gemini") &&
      !process.env.GEMINI_API_KEY
    ) {
      return res.status(500).json({
        success: false,
        error: "GEMINI_API_KEY is missing from Vercel."
      });
    }

    if (
      selectedProviders.has("openrouter") &&
      !process.env.OPENROUTER_API_KEY
    ) {
      return res.status(500).json({
        success: false,
        error: "OPENROUTER_API_KEY is missing from Vercel."
      });
    }

    const origin = req.headers.origin || "";

    console.log("Sanche AI: Starting multi-provider Council.");

    // Five independent specialist requests.
    const results = await Promise.all(
      ROLES.map((role, index) =>
        runMember(
          role,
          models[index],
          question,
          origin
        )
      )
    );

    const successful = results.filter(
      result => result.success
    );

    const failed = results.filter(
      result => !result.success
    );

    console.log(
      `Sanche AI: ${successful.length}/5 specialists succeeded.`
    );

    if (successful.length === 0) {
      return res.status(502).json({
        success: false,
        error: "All five Council members failed. See individual model errors.",
        results,
        successfulCount: 0,
        failedCount: 5,
        complete: false
      });
    }

    // Sixth request: Final Reviewer.
    const reviewerPrompt = buildReviewerPrompt(
      question,
      results
    );

    const reviewerResult = await runMember(
      {
        name: "Final Reviewer",
        prompt:
          "Review the specialist perspectives critically. " +
          "Identify agreement, disagreement, weaknesses, risks, " +
          "and produce one balanced final answer."
      },
      models[5],
      reviewerPrompt,
      origin
    );

    const finalAnswer = reviewerResult.success
      ? reviewerResult.answer
      : "The Final Reviewer could not complete the review. The individual specialist responses are available above.";

    return res.status(200).json({
      success: true,

      results,

      reviewer: {
        ...reviewerResult,
        role: "Final Reviewer"
      },

      finalAnswer,

      successfulCount: successful.length,
      failedCount: failed.length,

      complete:
        successful.length === 5 &&
        reviewerResult.success,

      warning:
        failed.length > 0
          ? `${failed.length} specialist(s) failed.`
          : !reviewerResult.success
            ? "The Final Reviewer failed."
            : null
    });

  } catch (error) {
    console.error(
      "Sanche AI backend error:",
      error.message
    );

    return res.status(500).json({
      success: false,
      error: error.message || "Unexpected server error."
    });
  }
};
                    
