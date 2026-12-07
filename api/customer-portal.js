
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

function setCors(req, res) {
  const origin = req.headers.origin || "";

  res.setHeader("Vary", "Origin");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization"
  );

  if (origin && !ALLOWED_ORIGINS.includes(origin)) {
    res.status(403).json({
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

module.exports = async function handler(req, res) {
  if (!setCors(req, res)) return;

  if (req.method !== "POST") {
    return res.status(405).json({
      error: "Method not allowed."
    });
  }

  try {
    const {
      STRIPE_SECRET_KEY,
      SUPABASE_URL,
      SUPABASE_SERVICE_ROLE_KEY,
      SITE_URL
    } = process.env;

    if (
      !STRIPE_SECRET_KEY ||
      !SUPABASE_URL ||
      !SUPABASE_SERVICE_ROLE_KEY
    ) {
      throw new Error(
        "Stripe or Supabase environment variables are missing."
      );
    }

    const authorization = req.headers.authorization || "";

    if (!authorization.startsWith("Bearer ")) {
      return res.status(401).json({
        error: "Please sign in first."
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

    if (authError || !authData?.user) {
      return res.status(401).json({
        error: "Your session has expired. Please sign in again."
      });
    }

    const user = authData.user;

    const { data: subscription, error: lookupError } =
      await supabase
        .from("subscriptions")
        .select("stripe_customer_id")
        .eq("user_id", user.id)
        .maybeSingle();

    if (lookupError) {
      console.error("Customer lookup failed:", lookupError.message);

      return res.status(500).json({
        error: "Could not retrieve your billing information."
      });
    }

    if (!subscription?.stripe_customer_id) {
      return res.status(404).json({
        error: "No Stripe customer account was found. Please subscribe first."
      });
    }

    const siteUrl = (
      SITE_URL || "https://sancheaitest5.vercel.app"
    ).replace(/\/+$/, "");

    const params = new URLSearchParams();

    params.append("customer", subscription.stripe_customer_id);
    params.append(
      "return_url",
      `${siteUrl}/?billing=returned`
    );

    const response = await fetch(
      "https://api.stripe.com/v1/billing_portal/sessions",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body: params.toString()
      }
    );

    const result = await response.json();

    if (!response.ok) {
      console.error("Stripe portal error:", result.error);

      return res.status(502).json({
        error:
          result.error?.message ||
          "Could not open Stripe billing portal."
      });
    }

    return res.status(200).json({
      success: true,
      url: result.url
    });

  } catch (error) {
    console.error("Customer portal error:", error.message);

    return res.status(500).json({
      error: error.message || "Billing portal request failed."
    });
  }
};
