SANCHE AI

One Platform. Every Intelligence.

Ask one question. Hear multiple AI perspectives. Get one final reviewed answer.

Sanche AI is a multi-model artificial intelligence platform that brings different AI models together into one collaborative workflow. Instead of relying on a single AI response, Sanche AI uses five specialist perspectives and a sixth AI model to review their findings and produce a final verdict.

---

Overview

Sanche AI is designed to make multiple AI perspectives accessible through one platform.

Users can:

- Ask a question and submit it to five AI specialists.
- Select from compatible Gemini and OpenRouter models.
- Assign different models to different specialist roles.
- Compare specialist responses.
- Receive a final answer from an independent AI reviewer.
- Create an account and manage their membership.
- Track monthly AI Council usage.

How It Works

The AI Council uses six distinct model assignments.

Role| Responsibility
Analyst| Evaluates logic, assumptions, and evidence.
Researcher| Examines information, context, and details.
Creator| Develops ideas and creative solutions.
Engineer| Focuses on technical and practical implementation.
Challenger| Identifies weaknesses, risks, and alternative perspectives.
Final Reviewer| Evaluates the specialist responses and prepares the final verdict.

The Council workflow

1. The user submits a question.
2. Five AI specialists independently analyze it.
3. Their responses are collected.
4. A sixth AI model reviews the available perspectives.
5. Sanche AI presents the specialist responses and final verdict.

The platform identifies unsuccessful model responses rather than treating failed requests as successful results.

---

Features

Multi-Model AI Council

Bring multiple AI models together to examine a single question.

Model Selection

Choose six different compatible models for the Council.

Gemini Integration

Connect compatible Google Gemini models through the Gemini API.

OpenRouter Integration

Access compatible OpenRouter models through a centralized API.

Independent Final Reviewer

Use a sixth model to evaluate the specialist responses and prepare a consolidated answer.

User Accounts

Supabase authentication supports:

- Account registration
- Email and password sign-in
- Session management
- Sign-out

Membership System

Planned membership tiers:

Membership| Price| Monthly Council Runs
Free| $0 CAD| 5
Founding Member| $9 CAD/month| 100
Pro| $19 CAD/month| 500

Membership limits are enforced by the backend. Paid membership activation depends on successful Stripe subscription processing and webhook synchronization.

Usage Tracking

Sanche AI uses Supabase to track monthly Council runs and enforce account limits.

Secure Backend

Provider API keys and payment secrets remain on the server rather than being exposed in the frontend.

---

Technology Stack

Technology| Purpose
HTML5| Frontend structure
CSS3| Responsive user interface
JavaScript| Frontend application logic
Supabase| Authentication and database
Google Gemini API| AI model integration
OpenRouter API| Multi-provider model access
Vercel| Backend hosting and API deployment
Stripe| Membership payments and billing

---

Project Structure

Sanche-AI/
│
├── index.html
│
├── api/
│   ├── models.js
│   ├── council.js
│   │
│   └── stripe/
│       ├── checkout.js
│       ├── portal.js
│       └── webhook.js
│
├── README.md
└── package.json

Some Stripe endpoints and project files may still be under development.

---

API Endpoints

Get Available Models

GET /api/models

Returns compatible AI models available to the application.

Run AI Council

POST /api/council
Authorization: Bearer SUPABASE_ACCESS_TOKEN
Content-Type: application/json

Example request:

{
  "question": "How can a small business use AI to find its first 10 customers?",
  "models": [
    "gemini:MODEL_ONE",
    "gemini:MODEL_TWO",
    "openrouter:provider/model:free",
    "gemini:MODEL_FOUR",
    "openrouter:provider/model:free",
    "gemini:MODEL_SIX"
  ]
}

The six model IDs must be unique and supported by the backend.

The Council endpoint returns specialist responses, Final Reviewer results, completion information, and usage details.

Stripe Endpoints

POST /api/stripe/checkout
POST /api/stripe/portal
POST /api/stripe/webhook

These endpoints support membership checkout, billing management, and subscription synchronization when configured.

---

Environment Variables

Configure the following variables in your Vercel project.

AI Providers

GEMINI_API_KEY=
OPENROUTER_API_KEY=

Supabase

SUPABASE_URL=
SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=

Usage Limits

FREE_MONTHLY_RUNS=5
FOUNDING_MONTHLY_RUNS=100
PRO_MONTHLY_RUNS=500

Stripe

STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
STRIPE_PRICE_FOUNDING=
STRIPE_PRICE_PRO=
APP_URL=https://sancheaitest1.vercel.app

Security: Never commit API keys, Stripe secrets, Supabase service-role credentials, or ".env" files to GitHub. Only the Supabase public anon/publishable key belongs in frontend configuration.

---

Database

Sanche AI uses Supabase tables to manage account and membership information.

Table| Purpose
"profiles"| User profile information
"subscriptions"| Membership and Stripe subscription details
"monthly_usage"| Monthly Council usage records

Row Level Security (RLS) is used to restrict users to their own account information.

The backend uses a database function named:

public.consume_council_run(
  p_user_id uuid,
  p_month date,
  p_monthly_limit integer
)

This function atomically increments monthly usage while enforcing the account limit.

---

Getting Started

1. Clone the repository

git clone https://github.com/Goldylox752/Sanche-AI.git
cd Sanche-AI

2. Configure Supabase

Create a Supabase project and configure authentication, database tables, and Row Level Security.

3. Configure AI providers

Create API credentials for Google Gemini and OpenRouter.

Add the credentials to your Vercel backend environment variables.

4. Configure the frontend

Open "index.html" and add your Supabase project URL and public anon/publishable key.

5. Deploy

Deploy the frontend and API functions through Vercel.

Configure all required environment variables before testing authenticated Council requests.

---

Current Development Status

Sanche AI is under active development.

Component| Status
Frontend interface| In development
Six-role AI Council| In development
Gemini integration| Integrated
OpenRouter integration| Integrated
Model selection| Implemented
Supabase authentication| Integration in progress
Monthly usage enforcement| Backend implementation in progress
Stripe checkout| Configuration required
Stripe webhooks| Configuration required
Membership management| Integration in progress

Features should be considered operational only after deployment and end-to-end testing.

---

Security

Sanche AI is designed with server-side API key protection and authenticated backend requests.

Security considerations include:

- AI provider keys stay on the backend.
- Stripe secret credentials stay on the backend.
- Supabase service-role credentials stay on the backend.
- Council requests require a valid Supabase access token.
- Monthly usage is enforced server-side.
- Supabase Row Level Security protects user-specific records.
- Payment status must be synchronized through verified Stripe webhooks.

---

Vision

The goal of Sanche AI is to build a platform where multiple artificial intelligence systems can collaborate rather than operate in isolation.

Different models have different strengths. Sanche AI brings those perspectives together, challenges their conclusions, and presents one reviewed response.

One question. Multiple perspectives. One final verdict.

---

Project

Product: Sanche AI
Developer: Sanche Solutions
GitHub: https://github.com/Goldylox752/Sanche-AI
Website: https://sancheai.vercel.app
Development Deployment: https://sancheaitest1.vercel.app

---

Built by Sanche Solutions.

SANCHE AI — One Platform. Every Intelligence.
