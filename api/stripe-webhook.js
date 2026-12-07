const crypto = require("crypto");
const { createClient } = require("@supabase/supabase-js");

function getRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];

    req.on("data", chunk => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function verifyStripeSignature(rawBody, signature, secret) {
  if (!signature || !secret) return false;

  const parts = signature.split(",");
  const timestamp = parts.find(p => p.startsWith("t="))?.slice(2);
  const signatures = parts
    .filter(p => p.startsWith("v1="))
    .map(p => p.slice(3));

  if (!timestamp || !signatures.length) return false;

  const age = Math.abs(Date.now() / 1000 - Number(timestamp));

  if (!Number.isFinite(age) || age > 300) return false;

  const signedPayload = Buffer.concat([
    Buffer.from(`${timestamp}.`),
    rawBody
  ]);

  const expected = crypto
    .createHmac("sha256", secret)
    .update(signedPayload)
    .digest("hex");

  const expectedBuffer = Buffer.from(expected, "hex");

  return signatures.some(value => {
    const received = Buffer.from(value, "hex");

    return (
      received.length === expectedBuffer.length &&
      crypto.timingSafeEqual(received, expectedBuffer)
    );
  });
}

async function getUserId(supabase, subscription) {
  const metadataUserId =
    subscription.metadata?.supabase_user_id;

  if (metadataUserId) return metadataUserId;

  const customerId =
    typeof subscription.customer === "string"
      ? subscription.customer
      : subscription.customer?.id;

  if (!customerId) return null;

  const { data, error } = await supabase
    .from("subscriptions")
    .select("user_id")
    .eq("stripe_customer_id", customerId)
    .maybeSingle();

  if (error) throw error;

  return data?.user_id || null;
}

async function syncSubscription(supabase, subscription) {
  const userId = await getUserId(supabase, subscription);

  if (!userId) {
    console.error(
      "Webhook could not identify Supabase user:",
      subscription.id
    );

    return;
  }

  const customerId =
    typeof subscription.customer === "string"
      ? subscription.customer
      : subscription.customer?.id;

  const priceId =
    subscription.items?.data?.[0]?.price?.id || null;

  const periodEnd = subscription.current_period_end
    ? new Date(
        subscription.current_period_end * 1000
      ).toISOString()
    : null;

  const { error } = await supabase
    .from("subscriptions")
    .upsert(
      {
        user_id: userId,
        stripe_customer_id: customerId,
        stripe_subscription_id: subscription.id,
        status: subscription.status,
        price_id: priceId,
        current_period_end: periodEnd,
        updated_at: new Date().toISOString()
      },
      {
        onConflict: "user_id"
      }
    );

  if (error) {
    console.error("Supabase subscription update:", error);
    throw error;
  }

  console.log(
    "Subscription synchronized:",
    userId,
    subscription.status
  );
}

async function retrieveSubscription(id, secretKey) {
  const response = await fetch(
    `https://api.stripe.com/v1/subscriptions/${encodeURIComponent(id)}`,
    {
      headers: {
        Authorization: `Bearer ${secretKey}`
      }
    }
  );

  const data = await response.json();

  if (!response.ok) {
    throw new Error(
      data.error?.message || "Could not retrieve Stripe subscription."
    );
  }

  return data;
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({
      error: "Method not allowed."
    });
  }

  try {
    const {
      STRIPE_SECRET_KEY,
      STRIPE_WEBHOOK_SECRET,
      SUPABASE_URL,
      SUPABASE_SERVICE_ROLE_KEY
    } = process.env;

    if (
      !STRIPE_SECRET_KEY ||
      !STRIPE_WEBHOOK_SECRET ||
      !SUPABASE_URL ||
      !SUPABASE_SERVICE_ROLE_KEY
    ) {
      throw new Error("Webhook environment variables are missing.");
    }

    const rawBody = await getRawBody(req);

    const signature = req.headers["stripe-signature"];

    if (
      !verifyStripeSignature(
        rawBody,
        signature,
        STRIPE_WEBHOOK_SECRET
      )
    ) {
      return res.status(400).json({
        error: "Invalid Stripe webhook signature."
      });
    }

    const event = JSON.parse(rawBody.toString("utf8"));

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

    console.log("Stripe event received:", event.type);

    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object;

        if (session.mode === "subscription" && session.subscription) {
          const subscriptionId =
            typeof session.subscription === "string"
              ? session.subscription
              : session.subscription.id;

          const subscription = await retrieveSubscription(
            subscriptionId,
            STRIPE_SECRET_KEY
          );

          if (
            session.metadata?.supabase_user_id &&
            !subscription.metadata?.supabase_user_id
          ) {
            subscription.metadata = {
              ...subscription.metadata,
              supabase_user_id:
                session.metadata.supabase_user_id
            };
          }

          await syncSubscription(supabase, subscription);
        }

        break;
      }

      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted": {
        await syncSubscription(
          supabase,
          event.data.object
        );

        break;
      }

      case "invoice.payment_failed": {
        const invoice = event.data.object;

        const customerId =
          typeof invoice.customer === "string"
            ? invoice.customer
            : invoice.customer?.id;

        if (customerId) {
          const { error } = await supabase
            .from("subscriptions")
            .update({
              status: "past_due",
              updated_at: new Date().toISOString()
            })
            .eq("stripe_customer_id", customerId);

          if (error) throw error;
        }

        break;
      }

      case "invoice.payment_succeeded": {
        const invoice = event.data.object;

        const subscriptionId =
          typeof invoice.subscription === "string"
            ? invoice.subscription
            : invoice.subscription?.id;

        if (subscriptionId) {
          const subscription = await retrieveSubscription(
            subscriptionId,
            STRIPE_SECRET_KEY
          );

          await syncSubscription(supabase, subscription);
        }

        break;
      }

      default:
        console.log("Ignoring event:", event.type);
    }

    return res.status(200).json({
      received: true
    });

  } catch (error) {
    console.error("Stripe webhook error:", error.message);

    return res.status(500).json({
      error: "Webhook processing failed."
    });
  }
};

module.exports.config = {
  api: {
    bodyParser: false
  }
};
  
