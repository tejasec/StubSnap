# SpecForge

**Bridge messy real-world API inputs into strictly verified, multi-language contracts and browser-tested mocks.**

Built for **PromptWars x UDTech India 2026** — acting as a universal bridge between messy human/system artifacts and structured, verified developer actions through a playful Retro Craft / Neo-Brutalist Bento UI.

---

## Problem Alignment: Messy Real-World Input → Gemini Prompting Pipeline → Verified Output

| Stage | What Happens |
| :--- | :--- |
| **1. Messy Real-World Input** | Drop anything into **"Drop the Messy Stuff"**: a tangled **cURL command** (multiline `\`, hardcoded secrets, query params), a **raw JSON payload** (with `//` comments, trailing commas, `null`s, empty arrays), or an **API documentation screenshot** (PNG/JPEG/WebP). A client-side **Messiness Badge** diagnoses the chaos (e.g., *Certified Spaghetti 🍝* or *Crumpled Screenshot 📸*). |
| **2. Gemini Prompting Pipeline** | Calls **`gemini-4-hydrogen`** (strong code & vision reasoning) or **`gemini-3.5-flash-lite`** (sub-second responses) enforcing **`response_mime_type: "application/json"`** and a **flat `response_schema`** (`fields[]` with dot/array paths, params, error responses, confidence scores, and ambiguity notes) so the UI never breaks on malformed JSON. Includes offline deterministic parsing and an interactive screenshot preset for zero-key evaluation. |
| **3. Verified Deterministic Output** | Renders extracted fields first as clickable **Interactive Schema Blocks** (`[123]`, `[Aa]`, `[✓/✗]`) where clicking toggles Required/Optional or Nullable with instant zero-AI recompilation into **TypeScript**, **Zod**, and **Rust (`serde`)** — plus a **Verified Mock Lab** with **Normal / Chaos Mode / Fun Mode** vibes and an animated green **Rubber-Stamp Verification Seal** (`VERIFIED ✓ X/X PASSED`). |

---

## Key Features & Judge Experience

1. **Retro Craft Bento Box UI + Progressive Disclosure**: Warm cream canvas (`#FFFDF7`), chunky black borders, pastel stickers, and step-by-step loading pills (`Reading the mess...` → `Sorting the shapes...` → `Stress-testing mocks...`).
2. **Interactive Schema Blocks**: Toggle **Required ↔ Optional** or **Nullable** right on colorful pill cards before reading a single line of TypeScript or Rust; generated code and mock verification update deterministically with zero extra Gemini calls.
3. **3-Way Mock Vibe Switch (`Normal` / `Chaos Mode` / `Fun Mode`) + Rubber-Stamp Seal**:
   - **Normal**: Realistic names, emails, and dates.
   - **Chaos Mode**: Stress-tests schemas and frontends with empty strings `""`, emoji storms, `MAX_SAFE_INTEGER` huge integers, and null floods.
   - **Fun Mode**: Playful placeholder values instead of boring `foo`/`bar`.
   - **Animated Rubber Stamp**: Slams a tilted green `VERIFIED ✓ X/X PASSED` seal onto the card when client-side Zod checks pass.
4. **"Under the Hood" Judge Inspector**: Top-right toggle slides out a drawer showing the **exact Gemini system prompt**, **flat `response_schema`**, **normalized Intermediate JSON Schema (IR)**, and a **field-by-field deterministic validation log**.
5. **Automatic Credential Redaction**: Hardcoded `Authorization: Bearer ...` or API key headers in pasted cURL commands are redacted from generated client defaults and parameters.

---

## Quick Start

```bash
cd specforge
npm install
npm run dev
```

### Run Unit & Contract Verification Tests

```bash
npm test
```

### Type-Check & Production Build

```bash
node node_modules/typescript/bin/tsc --noEmit
npm run build:wasm
```

> **Note on Gemini API Key**: Click **Add Gemini Key** in the top navigation bar (stored locally in `localStorage`) or set `VITE_GEMINI_API_KEY` in `.env` to run live `gemini-4-hydrogen` / `gemini-3.5-flash-lite` extraction on arbitrary cURL, JSON, and documentation screenshots. Without a key, SpecForge still runs full local deterministic cURL/JSON untangling, interactive block editing, multi-language compilation, Chaos/Fun/Normal Zod verification, and the interactive API Doc Screenshot preset.
