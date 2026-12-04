export const runtime = "nodejs";

const OPENROUTER_URL = "https://openrouter.ai/api/v1";

async function openRouterRequest(apiKey, body) {
  const response = await fetch(`${OPENROUTER_URL}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": "https://sanche-ai.vercel.app",
      "X-Title": "Sanche AI",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error?.message || `OpenRouter error: ${response.status}`);
  }

  return data.choices?.[0]?.message?.content || "";
}

async function getFreeModels(apiKey) {
  const response = await fetch(`${OPENROUTER_URL}/models`, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error("Could not retrieve the free model list.");
  }

  const data = await response.json();

  const freeModels = (data.data || []).filter((model) => {
    return (
      model.id?.endsWith(":free") &&
      model.pricing?.prompt === "0" &&
      model.pricing?.completion === "0"
    );
  });

  // Prefer different model families for a more useful Council.
  const preferredFamilies = [
    ["meta-llama/", "llama"],
    ["qwen/", "qwen"],
    ["deepseek/", "deepseek"],
    ["nvidia/", "nemotron"],
  ];

  const selected = [];

  for (const family of preferredFamilies) {
    const match = freeModels.find((model) =>
      family.some((prefix) => model.id.toLowerCase().includes(prefix))
    );

    if (match && !selected.some((item) => item.id === match.id)) {
      selected.push(match);
    }

    if (selected.length === 3) break;
  }

  // Use other free models if a preferred family is unavailable.
  for (const model of freeModels) {
    if (selected.length === 3) break;

    if (!selected.some((item) => item.id === model.id)) {
      selected.push(model);
    }
  }

  if (selected.length < 2) {
    throw new Error("Not enough free models are currently available.");
  }

  return selected.slice(0, 3);
}

export async function POST(request) {
  try {
    const apiKey = process.env.OPENROUTER_API_KEY;

    if (!apiKey) {
      return Response.json(
        { error: "The server is missing its OpenRouter API key." },
        { status: 500 }
      );
    }

    const body = await request.json();
    const prompt = String(body.prompt || "").trim();

    if (!prompt) {
      return Response.json(
        { error: "Please enter a question for the AI Council." },
        { status: 400 }
      );
    }

    if (prompt.length > 8000) {
      return Response.json(
        { error: "Your prompt is too long. Maximum length is 8,000 characters." },
        { status: 400 }
      );
    }

    // Discover free models and ask them in parallel.
    const models = await getFreeModels(apiKey);

    const results = await Promise.allSettled(
      models.map(async (model) => {
        const answer = await openRouterRequest(apiKey, {
          model: model.id,
          messages: [
            {
              role: "system",
              content:
                "You are a member of Sanche AI Council. Give a clear, accurate, useful answer. State uncertainty when appropriate.",
            },
            { role: "user", content: prompt },
          ],
          temperature: 0.5,
          max_tokens: 1200,
        });

        return {
          model: model.name || model.id,
          modelId: model.id,
          answer,
        };
      })
    );

    const responses = results
      .filter((result) => result.status === "fulfilled")
      .map((result) => result.value);

    if (responses.length === 0) {
      return Response.json(
        { error: "The Council models could not respond. Please try again." },
        { status: 502 }
      );
    }

    // A final model reviews and combines the Council's answers.
    const councilText = responses
      .map(
        (item, index) =>
          `COUNCIL MEMBER ${index + 1} — ${item.model}\n${item.answer}`
      )
      .join("\n\n");

    let answer;

    try {
      answer = await openRouterRequest(apiKey, {
        model: "openrouter/free",
        messages: [
          {
            role: "system",
            content:
              "You are the lead synthesizer for Sanche AI. Compare the council responses, identify agreement and disagreement, correct obvious errors, and produce one clear, helpful final answer. Do not claim the models agree when they do not. Do not invent facts.",
          },
          {
            role: "user",
            content: `Original question:\n${prompt}\n\nCouncil responses:\n${councilText}\n\nCreate the final synthesized answer.`,
          },
        ],
        temperature: 0.3,
        max_tokens: 1800,
      });
    } catch {
      answer =
        "The Council received responses, but the final synthesis service was unavailable.\n\n" +
        responses.map((item) => `${item.model}:\n${item.answer}`).join("\n\n");
    }

    return Response.json({
      success: true,
      answer,
      responses,
      modelsUsed: responses.length,
    });
  } catch (error) {
    console.error("Sanche AI Council error:", error);

    return Response.json(
      {
        error: error.message || "Something went wrong with the AI Council.",
      },
      { status: 500 }
    );
  }
}
