const { createClient } = require("@supabase/supabase-js");

const ALLOWED_ORIGINS = [
  "https://sancheai.vercel.app",
  "https://sancheaitest.vercel.app",
  "https://sancheaitest1.vercel.app",
  "https://sancheaitest2.vercel.app",
  "https://sancheaitest3.vercel.app",
  "https://sancheaitest4.vercel.app",
  "https://sancheaitest5.vercel.app"
];

function cors(req, res) {
  const origin = req.headers.origin || "";

  res.setHeader("Vary", "Origin");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization"
  );

  if (origin && !ALLOWED_ORIGINS.includes(origin)) {
    res.status(403).json({ error: "Origin not allowed." });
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

module.exports = async function handler(req, res) {
  if (!cors(req, res)) return;

  if (req.method !== "POST") {
    return res.status(405).json({
      error: "Method not allowed."
    });
  }

  try {
    const {
      STRIPE_SECRET_KEY,
      STRIPE_PRICE_ID,
      SUPABASE_URL,
      SUPABASE_SERVICE_ROLE_KEY
    } = process.env;

    if (
      !STRIPE_SECRET_KEY ||
      !STRIPE_PRICE_ID ||
      !SUPABASE_URL ||
      !SUPABASE_SERVICE_ROLE_KEY
    ) {
      throw new Error("Payment configuration is incomplete.");
    }

    const authorization = req.headers.authorization || "";

    if (!authorization.startsWith("Bearer ")) {
      return res.status(401).json({
        error: "Please sign in before subscribing."
      });
    }

    const token = authorization.slice(7).trim();

    const supabase = createClient(
      SUPABASE_URL,
      SUPABASE_SERVICE_ROLE_KEY,
      {
        auth: {
          autoRefreshToken: false,
          persistSession: false
        }
      }
    );

    const { data: authData, error: authError } =
      await supabase.auth.getUser(token);

    if (authError || !authData.user) {
      return res.status(401).json({
        error: "Your session is invalid. Please sign in again."
      });
    }

    const user = authData.user;

    const { data: existing, error: lookupError } =
      await supabase
        .from("subscriptions")
        .select("stripe_customer_id, status, current_period_end")
        .eq("user_id", user.id)
        .maybeSingle();

    if (lookupError) {
      console.error("Subscription lookup:", lookupError.message);

      return res.status(500).json({
        error: "Could not check your existing subscription."
      });
    }

    const status = String(existing?.status || "").toLowerCase();

    const periodEnd = existing?.current_period_end
      ? new Date(existing.current_period_end).getTime()
      : 0;

    if (
      ["active", "trialing"].includes(status) ||
      (status === "canceled" && periodEnd > Date.now())
    ) {
      return res.status(409).json({
        error: "You already have an active subscription."
      });
    }

    const siteUrl = (
      process.env.SITE_URL ||
      "https://sancheaitest5.vercel.app"
    ).replace(/\/+$/, "");

    const params = new URLSearchParams();

    params.append("mode", "subscription");
    params.append("line_items[0][price]", STRIPE_PRICE_ID);
    params.append("line_items[0][quantity]", "1");

    params.append("client_reference_id", user.id);
    params.append("metadata[supabase_user_id]", user.id);

    params.append(
      "subscription_data[metadata][supabase_user_id]",
      user.id
    );

    params.append(
      "success_url",
      `${siteUrl}/?checkout=success&session_id={CHECKOUT_SESSION_ID}`
    );

    params.append(
      "cancel_url",
      `${siteUrl}/?checkout=cancel`
    );

    if (existing?.stripe_customer_id) {
      params.append("customer", existing.stripe_customer_id);
    } else if (user.email) {
      params.append("customer_email", user.email);
    } else {
      return res.status(400).json({
        error: "Your account needs an email address."
      });
    }

    const stripeResponse = await fetch(
      "https://api.stripe.com/v1/checkout/sessions",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body: params.toString()
      }
    );

    const session = await stripeResponse.json();

    if (!stripeResponse.ok) {
      console.error("Stripe checkout error:", session.error);

      return res.status(502).json({
        error: session.error?.message ||
          "Stripe could not create your checkout session."
      });
    }

    return res.status(200).json({
      success: true,
      url: session.url,
      sessionId: session.id
    });

  } catch (error) {
    console.error("Checkout error:", error.message);

    return res.status(500).json({
      error: error.message || "Checkout failed."
    });
  }
};
        
