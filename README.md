# StubSnap

**Bridge messy real-world API inputs into strictly verified, multi-language contracts, agent tool schemas, and browser-tested mocks.**

Built for **PromptWars x UDTech India 2026** — turning messy cURL commands, raw JSON payloads, Slack/Markdown API prose, and documentation screenshots into privacy-scrubbed, AI-evaluated developer contracts and agent tools through a Retro Craft / Neo-Brutalist Bento UI.

---

## Architecture: Local-First Hybrid Pipeline → Pre-Flight Privacy → Verified Output

| Stage | What Happens |
| :--- | :--- |
| **1. Messy Real-World Input** | Drop anything into **"Drop the Messy Stuff"**: a tangled **cURL command** (multiline `\`, embedded secrets, query params), a **raw JSON payload** (with `//` comments, `/* */` blocks, trailing commas, `null`s, empty arrays), **Prose / Docs** (Slack snippets, Markdown tables), or an **API documentation screenshot** (PNG/JPEG/WebP). A client-side **Messiness Badge** diagnoses the chaos (e.g., *Certified Spaghetti 🍝*, *Spicy Secret Leak 🌶️*, or *Crumpled Screenshot 📸*). |
| **2. Pre-Flight Redaction & Hybrid Routing** | **Zero-Cloud Fast Path ⚡** parses clean `cURL` and `JSON` deterministically right in the browser with zero network calls. Before any outbound AI call (`Prose / Docs`, `Screenshot`, broken `cURL`/`JSON` escalation, or explicit **Enhance with AI**), `scrubSecretsPreFlight` masks Bearer/Basic/API-key headers, URL credentials, query secrets, known token prefixes (`sk_live_`, `AIza`, `ghp_`, `AKIA`, JWT, PEM), secret KV fields, and high-entropy tokens (`>= 3.6` bits/char) with semantic placeholders (`<REDACTED_BEARER_1>`). |
| **3. Gemini or Local OpenAI-Compatible Endpoint** | Routes AI extraction either to **Gemini** (`gemini-4-hydrogen` / `gemini-3.5-flash-lite` with `responseMimeType: "application/json"` and a flat `responseSchema` of depth <= 3) or to a user-configured **Local OpenAI-Compatible Endpoint** (**Ollama**, **llama.cpp**, **Jan.ai**, or **Custom** `/v1/chat/completions` + `/v1/models` connection test). Includes offline demo presets for `Prose / Docs` and `Screenshot`. |
| **4. Verified Code, Agent Tools & Sandboxes** | Edit fields on **Interactive Schema Blocks** (`[123]`, `[Aa]`, `[✓/✗]`) for instant zero-AI recompilation into **TypeScript**, **Zod**, **Rust (`serde`)**, **MCP Tool (`tools/list`)** JSON, and **Gemini / OpenAI Function-Calling** schemas — alongside **Verified Mock Lab** (`Normal` / `Chaos Mode` / `Fun Mode`) and **ToolBoxer Sandbox** with human-in-the-loop permission gates. |

---

## Key Features & Judge Experience

1. **Local-First Zero-Cloud Fast Path + Enhance with AI**: Clean `cURL` and `JSON` resolve instantaneously in-browser (`local-deterministic`) with zero API calls, while broken snippets, `Prose / Docs`, `Screenshot`, or explicit **Enhance with AI** escalate after client-side scrubbing.
2. **Pre-Flight Secret Redaction & Audit Log**: Raw secrets never leave your browser. Every scrubbed credential is replaced with a semantic placeholder and logged with irreversible masked previews, rule category, and Shannon entropy inside **Under the Hood → Redaction Log**.
3. **Bring-Your-Own Local OpenAI Endpoint**: Switch between **Gemini Cloud** and **Local OpenAI-Compatible** servers (`Ollama`, `llama.cpp`, `Jan.ai`, `Custom`) inside **Under the Hood → Local Endpoint**, complete with `/v1/models` discovery and localhost CORS guidance (`OLLAMA_ORIGINS=*`).
4. **Deterministic AI Eval Scorecard & Model Duel**: Inside **Under the Hood → Eval Scorecard**, StubSnap scores extraction fidelity against the source input (`Hallucinated Keys`, `Inferred Keys`, `Dropped Nested Keys`, `Coerced Types`, and `Schema Pass Rate` — marking screenshot inputs honestly as `N/A (Visual source)`). Run head-to-head **Model Duel** comparisons (`gemini-4-hydrogen`, `gemini-3.5-flash-lite`, `local-openai`, `local-deterministic`) or preview offline with **Run Sample Duel Demo**, and export reports as `.md` or `.json`.
5. **MCP Tool & Gemini/OpenAI Function-Calling Targets**: Compile directly from `NormalizedContractIR` to **MCP Tool (`.mcp.json`)** (`tools/list` with `readOnlyHint`/`destructiveHint`/`idempotentHint` annotations and secret headers excluded) and **Function Calling (`.tools.json`)** (`gemini.functionDeclarations` + strict `openai` tool definitions) in `CodeViewer`.
6. **ToolBoxer Visual API-to-Agent Sandbox**: Switch the bottom-left Bento card to **ToolBoxer Sandbox** to inspect compiled tool risk (`READ-ONLY • GET`, `SIDE EFFECT • POST/PUT/PATCH`, `DESTRUCTIVE • DELETE`), edit or inject invalid JSON arguments with live Zod validation, step through the 4-stage **Agent Execution Trace**, and test the **Human-in-the-Loop Confirmation Gate** (`Approve & Execute Mock` / `Deny Call`) before emitting Zod-validated mock responses.
7. **3-Way Mock Vibe Switch (`Normal` / `Chaos Mode` / `Fun Mode`) + Rubber-Stamp Seal**: Stress-tests schemas with realistic data, chaos payloads (empty strings, emoji storms, `MAX_SAFE_INTEGER`, null floods), or playful placeholders, stamped with `VERIFIED ✓ X/X PASSED`.

---

## Quick Start

```bash
cd stubsnap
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
npm run build
npm run build:wasm
```

> **Note on AI Keys & Local Inference**: Click **Add Gemini Key** in the top navigation bar (stored locally in `localStorage`) or set `VITE_GEMINI_API_KEY` in `.env` for live Gemini extraction, or configure a local OpenAI-compatible server under **Under the Hood → Local Endpoint** (stored in `stubsnap_llm_settings` in `localStorage`). Without any key or local server, StubSnap still runs local deterministic `cURL`/`JSON` untangling, pre-flight secret scrubbing, `Prose / Docs` and `Screenshot` demo presets, interactive block editing, multi-target compilation (`TypeScript`, `Zod`, `Rust`, `MCP Tool`, `Function Calling`), `Verified Mock Lab`, `ToolBoxer Sandbox`, `Eval Scorecard`, and the offline **Sample Duel Demo**.
