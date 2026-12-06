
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

const FREE_MONTHLY_RUNS = Number(process.env.FREE_MONTHLY_RUNS || 5);
const FOUNDING_MONTHLY_RUNS = Number(process.env.FOUNDING_MONTHLY_RUNS || 100);
const PRO_MONTHLY_RUNS = Number(process.env.PRO_MONTHLY_RUNS || 500);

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
   SUPABASE ADMIN CLIENT
===================================== */

let supabaseAdmin = null;

function getSupabaseAdmin() {
  if (supabaseAdmin) return supabaseAdmin;

  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceKey) {
    throw new Error(
      "SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing from Vercel."
    );
  }

  const { createClient } = require("@supabase/supabase-js");

  supabaseAdmin = createClient(url, serviceKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  });

  return supabaseAdmin;
}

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
    "Content-Type, Authorization"
  );

  if (origin && !ALLOWED_ORIGINS.includes(origin)) {
    res.status(403).json({
      success: false,
      error: "Origin not allowed."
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
   AUTHENTICATION
===================================== */

async function authenticateUser(req) {
  const authorization = req.headers.authorization || "";

  if (!authorization.startsWith("Bearer ")) {
    const error = new Error(
      "You must sign in to use the AI Council."
    );
    error.statusCode = 401;
    throw error;
  }

  const token = authorization.slice(7).trim();

  if (!token) {
    const error = new Error("Missing authentication token.");
    error.statusCode = 401;
    throw error;
  }

  const supabase = getSupabaseAdmin();

  const { data, error } = await supabase.auth.getUser(token);

  if (error || !data?.user) {
    const authError = new Error(
      "Your session is invalid or expired. Please sign in again."
    );
    authError.statusCode = 401;
    throw authError;
  }

  return data.user;
}

/* =====================================
   MEMBERSHIP
===================================== */

function getMonthlyLimit(plan) {
  switch (String(plan || "").toLowerCase()) {
    case "founding":
      return FOUNDING_MONTHLY_RUNS;

    case "pro":
      return PRO_MONTHLY_RUNS;

    default:
      return FREE_MONTHLY_RUNS;
  }
}

function isPaidSubscriptionValid(subscription) {
  if (!subscription) return false;

  const status = String(subscription.status || "").toLowerCase();

  if (status === "active" || status === "trialing") {
    return true;
  }

  if (
    status === "canceled" &&
    subscription.current_period_end
  ) {
    return (
      new Date(subscription.current_period_end).getTime() >
      Date.now()
    );
  }

  return false;
}

async function getMembership(userId) {
  const supabase = getSupabaseAdmin();

  const { data, error } = await supabase
    .from("subscriptions")
    .select("status, plan, current_period_end")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    console.error("Subscription lookup failed:", error.message);
    throw new Error("Could not verify your membership.");
  }

  if (!data || !isPaidSubscriptionValid(data)) {
    return {
      plan: "free",
      status: "free",
      limit: getMonthlyLimit("free")
    };
  }

  const plan = String(data.plan || "").toLowerCase();

  if (plan !== "founding" && plan !== "pro") {
    return {
      plan: "free",
      status: "free",
      limit: getMonthlyLimit("free")
    };
  }

  return {
    plan,
    status: data.status,
    limit: getMonthlyLimit(plan)
  };
}

/* =====================================
   MONTHLY USAGE
===================================== */

function currentUsageMonth() {
  const now = new Date();

  return [
    now.getUTCFullYear(),
    String(now.getUTCMonth() + 1).padStart(2, "0"),
    "01"
  ].join("-");
}

async function consumeMonthlyRun(userId, limit) {
  const supabase = getSupabaseAdmin();
  const month = currentUsageMonth();

  const { data, error } = await supabase.rpc(
    "consume_council_run",
    {
      p_user_id: userId,
      p_month: month,
      p_monthly_limit: limit
    }
  );

  if (error) {
    console.error("Usage counter failed:", error.message);
    throw new Error(
      "Could not verify your monthly Council usage."
    );
  }

  if (data === null) {
    const { data: usage, error: usageError } = await supabase
      .from("monthly_usage")
      .select("council_runs")
      .eq("user_id", userId)
      .eq("month", month)
      .maybeSingle();

    if (usageError) {
      throw new Error("Could not retrieve monthly usage.");
    }

    return {
      allowed: false,
      used: usage?.council_runs || limit,
      limit
    };
  }

  return {
    allowed: true,
    used: Number(data),
    limit
  };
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
    // 1. Authenticate the Supabase user.
    const user = await authenticateUser(req);

    // 2. Read membership from the database.
    const membership = await getMembership(user.id);

    // 3. Parse request body.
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

    // 4. Validate model IDs.
    try {
      models.forEach(parseModelId);
    } catch (error) {
      return res.status(400).json({
        success: false,
        error: error.message
      });
    }

    // 5. Verify provider API keys.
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

    // 6. Atomically consume one monthly Council run.
    const usage = await consumeMonthlyRun(
      user.id,
      membership.limit
    );

    if (!usage.allowed) {
      return res.status(429).json({
        success: false,
        error: "You have reached your monthly AI Council limit.",
        membership: membership.plan,
        monthlyLimit: usage.limit,
        usage: usage.used,
        upgradeMessage:
          "Upgrade your Sanche AI membership to receive a higher monthly limit."
      });
    }

    const origin = req.headers.origin || "";

    console.log(
      `Sanche AI: User ${user.id} started a Council run.`
    );

    // 7. Run the five specialists.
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
        complete: false,
        membership: membership.plan,
        usage: usage.used,
        monthlyLimit: usage.limit,
        remainingRuns: Math.max(0, usage.limit - usage.used)
      });
    }

    // 8. Run the Final Reviewer.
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

    // 9. Return results and membership usage.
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
            : null,

      membership: membership.plan,
      usage: usage.used,
      monthlyLimit: usage.limit,
      remainingRuns: Math.max(0, usage.limit - usage.used)
    });

  } catch (error) {
    console.error(
      "Sanche AI backend error:",
      error.message
    );

    return res.status(error.statusCode || 500).json({
      success: false,
      error: error.message || "Unexpected server error."
    });
  }
};
    
