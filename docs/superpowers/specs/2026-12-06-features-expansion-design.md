# StubSnap Features Expansion Design

**Date:** 2026-12-06  
**Project:** StubSnap (`stubsnap/`)  
**Scope:** Local-first hybrid parsing, pre-flight secret redaction, local OpenAI-compatible LLM support, deterministic AI evaluation scorecard + Model Duel, MCP & Gemini/OpenAI Function-Calling output targets, and the ToolBoxer Visual API-to-Agent Sandbox.

---

## 1. Intent & Why

StubSnap began as a PromptWars hackathon app that converts messy API inputs (`cURL`, raw JSON, API documentation screenshots) into a normalized Intermediate Representation (`NormalizedContractIR`), renders interactive LEGO schema blocks, compiles TypeScript/Zod/Rust code, and validates browser mocks.

This expansion turns StubSnap from a static code/mock generator into a **privacy-first, AI-evaluated agent tool compiler**:
1. **Zero-cloud speed & privacy:** Clean `cURL` and `JSON` parse instantaneously in-browser with zero network calls, while a client-side regex + entropy scrubber masks credentials before any messy input leaves the browser.
2. **Trustworthy AI evaluation:** A deterministic diff scorecard measures model extraction fidelity against the raw input (catching hallucinated keys, dropped nested keys, and coerced types), and a **Model Duel** workflow lets users compare engines (e.g., Gemini vs. a local 4B quantized model) and export Markdown/JSON evaluation artifacts.
3. **Agentic workflows & safety:** MCP (`tools/list`) and Gemini/OpenAI Function-Calling schemas compile directly from the same normalized IR, and **ToolBoxer** lets users visually test-drive simulated agent tool calls guarded by deterministic permission checks for destructive `DELETE` and side-effecting `POST`/`PUT`/`PATCH` operations.
4. **Playful front door:** The Neo-Brutalist LEGO block editor and Chaos Mode stay front-and-center while technical auditing, redaction logs, evaluation scorecards, and local endpoint settings live cleanly inside the collapsible **Under the Hood** drawer.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- Route clean `cURL` and `JSON` through local deterministic parsers with zero outbound API calls (`local-deterministic`).
- Support messy inputs (`Prose / Docs`, broken `cURL`/`JSON` snippets, and `Screenshot` images) via either Gemini or a user-configured local OpenAI-compatible server.
- Scrub sensitive headers, query parameters, known secret prefixes, and high-entropy tokens client-side *before* any outbound LLM request, and surface every redaction in a **Redaction Log**.
- Grade every extracted contract deterministically against the source input (`EvalScorecard`) and enable head-to-head **Model Duel** comparisons with `.md` and `.json` report downloads.
- Emit deterministic **MCP Tool (`tools/list`)** definitions and **Gemini / OpenAI Function-Calling** schemas as first-class tabs in `CodeViewer`.
- Integrate **ToolBoxer** into the bottom Bento row (Option A) with deterministic risk/permission gates and simulated agent tool calls backed by Zod-validated mock payloads.

### Non-Goals
- Running a backend server, database, or OAuth proxy (deployment remains a static Vite SPA on Vercel).
- Executing live HTTP requests against third-party production APIs from ToolBoxer (all ToolBoxer calls are simulated locally against validated mock responses).
- Full OpenAPI 3.1 YAML specification compiler or multi-endpoint project workspace persistence.

### Anti-Goals
- Sending unmasked `Authorization` headers, bearer tokens, or API keys to cloud or local LLMs.
- Reporting synthetic zero-hallucination scores for image-only screenshot extractions where no raw text ground truth exists (scorecard must explicitly note visual-source limitations).
- Breaking pure-Node unit tests (`npm test` via `node --test`) by coupling `src/core/` logic to browser DOM APIs (`window`, `localStorage`, `document`).

---

## 3. Constraints

- **Architecture:** 100% client-side Vite + React 19 + TypeScript SPA (`dist/`). All core logic in `src/core/` must remain runnable in Node (`node --test tests/*.test.ts`) without DOM globals.
- **Structured LLM Output:** Gemini calls must preserve `responseMimeType: "application/json"` with the shallow `FLAT_CONTRACT_RESPONSE_SCHEMA` (depth <= 3). Local OpenAI-compatible servers may vary in `response_format` support, so `localLlmClient` must handle both `json_object` mode and fenced/raw JSON extraction before Zod validation (`FlatGeminiPayloadValidator`).
- **Browser Localhost Networking:** Direct browser `fetch` calls from an HTTPS origin to `http://localhost` (Ollama/llama.cpp/Jan.ai) depend on local server CORS configuration (e.g., `OLLAMA_ORIGINS=*`) and browser mixed-content allowances. The UI must detect network/CORS failures clearly and provide actionable guidance.
- **Visual Consistency:** Keep the warm cream (`#FFFDF7`), `border-2 border-black`, offset shadow (`shadow-[4px_4px_0px_#000]`), and pastel accent palette across all new UI panels and tabs.

---

## 4. Approaches Considered

1. **100% Client-Side Browser Pipeline (Selected)**
   - Keeps Vite/Vercel static deployment intact, scrubs secrets strictly inside the browser prior to `fetch`, talks directly to Gemini or local OpenAI-compatible `/v1/chat/completions`, and runs deterministic parsing, evaluation, codegen, and ToolBoxer simulation locally.
   - *Tradeoff:* Calling local inference servers from a hosted browser page requires CORS enabled on the local server.
2. **Companion Local Node Proxy + Frontend (Rejected)**
   - Adds a local Express/Node proxy to bypass localhost CORS and proxy LLM calls.
   - *Tradeoff:* Breaks zero-backend static hosting on Vercel and moves secret scrubbing outside the browser sandbox.

---

## 5. Detailed Design

### 5.1 Core Types (`src/core/types.ts`)
- Expand `InputMode`: `'curl' | 'json' | 'prose' | 'screenshot'`.
- Expand `TargetLanguage`: `'typescript' | 'zod' | 'rust' | 'mcp' | 'function-calling' | 'ir'`.
- Expand `NormalizedContractIR['extractionEngine']`:
  `'gemini-live' | 'local-llm' | 'local-deterministic' | 'demo-preset'`.
- Add `RedactionEvent`, `RedactionResult`, `LocalLlmConfig`, `LlmProviderMode` (`'gemini' | 'local-openai'`), `EvalScorecard`, `ModelDuelEntry`, `ModelDuelReport`, and `ToolBoxerRiskAssessment` / `ToolBoxerExecutionTrace` types.

### 5.2 Pre-Flight Secret Redaction (`src/core/secretRedactor.ts`)
- `scrubSecretsPreFlight(input: string, target: 'outbound-llm' | 'local-parse')` runs deterministically before *any* LLM call (and records local cURL header/query scrubs for transparency).
- Detection pipeline (in order, avoiding double-masking placeholders):
  1. **Header secrets:** `Authorization: Bearer ...`, `Basic ...`, `Token ...`, `X-API-Key`, `Api-Key`, `X-Auth-Token`, `X-Secret-Key`, `Cookie`, `Set-Cookie`.
  2. **URL credentials & query params:** `https://user:pass@host` and query keys matching `api_key`, `apikey`, `token`, `access_token`, `secret`, `password`, `auth`, `key`.
  3. **Known token prefixes & PEM blocks:** `sk_live_`, `sk_test_`, `rk_live_`, `AIza`, `ghp_`, `gho_`, `github_pat_`, `AKIA`, `xoxb-`, `xoxp-`, `sk-proj-`, `sk-`, JWT (`eyJ...`), `-----BEGIN ... PRIVATE KEY-----`.
  4. **JSON/KV secret fields:** values for keys named `api_key`, `apiKey`, `secret`, `client_secret`, `password`, `access_token`, `refresh_token`, `private_key`.
  5. **Shannon entropy check:** scans remaining non-URL, non-UUID, non-placeholder string tokens of length >= 20 (`shannonEntropy(token) >= 3.6` bits/char) and masks them.
- Each match is replaced with a numbered semantic placeholder (`<REDACTED_BEARER_1>`, `<REDACTED_API_KEY_2>`, `<REDACTED_ENTROPY_SECRET_3>`) so downstream LLMs preserve parameter names and `authType` while raw secrets stay in the browser.
- Logs never store raw secrets—only rule name, category, masked preview (`abcd...wxyz`), bit entropy (when applicable), placeholder, target, and ISO timestamp.

### 5.3 Local-First Hybrid Router & Prose Support (`src/core/hybridRouter.ts`, `src/core/localParser.ts`)
- **Input Modes:**
  - `cURL`: attempts `parseMessyCurlLocally`. Considered clean/complete when a URL/path is resolved and any supplied `-d`/`--data`/`--json` body parses via `sanitizeMessyJson` + `JSON.parse`. Clean cURL resolves immediately with `extractionEngine: 'local-deterministic'` and zero API calls. Broken cURL bodies or unparseable flags escalate to the active LLM (after pre-flight redaction).
  - `Raw JSON`: attempts `parseMessyJsonLocally` (which handles `//` comments, `/* */` blocks, single quotes, and trailing commas). Clean/recoverable JSON resolves immediately with zero API calls. Broken JSON snippets escalate to the active LLM.
  - `Prose / Docs`: new input mode pill (`Prose / Docs`) for unstructured docs, Markdown tables, or Slack snippets. Routes through pre-flight secret redaction to the active LLM (`Gemini` or `Local OpenAI`). For zero-key offline evaluation, a built-in Prose demo preset can load its pre-normalized sample contract (like the existing Screenshot preset), while custom prose input prompts the user to configure Gemini or a Local Endpoint.
  - `Screenshot`: routes to Gemini Vision (or Local OpenAI multimodal `image_url` if selected), or instant `demo-preset` when using the built-in Sample Doc Snap without keys.
- **Explicit Override:** Add an **"Enhance with AI"** button alongside **"Untangle It"** so users can optionally force an LLM pass on clean cURL/JSON when they want inferred response fields or natural-language descriptions.
- **Header/Input Indicators:** Display a clear fast-path badge (`Zero-Cloud Fast Path ⚡` vs `Scrubbed → Gemini` vs `Scrubbed → Local LLM`).

### 5.4 Bring-Your-Own Local OpenAI-Compatible Endpoint (`src/core/localLlmClient.ts`)
- Configuration model (`LocalLlmConfig`):
  - `preset`: `'ollama' | 'llamacpp' | 'jan' | 'custom'`
  - Default URLs: Ollama `http://localhost:11434/v1`, llama.cpp `http://localhost:8080/v1`, Jan.ai `http://localhost:1337/v1`
  - `modelName`: e.g. `qwen2.5:3b`, `llama3.2:3b`, `gemma3:4b`
  - `apiKey`: optional (sent as `Authorization: Bearer ...` only if provided)
- `extractContractWithLocalLlm(req)`:
  - Sends `POST {normalizedBaseUrl}/chat/completions` with `EXTRACTION_SYSTEM_PROMPT` + explicit flat JSON schema reminder and `response_format: { type: 'json_object' }`.
  - If the local server returns `400`/`422` rejecting `response_format`, automatically retries once without `response_format`.
  - Strips markdown code fences (` ```json ... ``` `) and extracts the outermost `{ ... }` JSON object if the local model wraps its JSON in prose.
  - Validates output strictly through the shared `FlatGeminiPayloadValidator` exported from `geminiClient.ts` and normalizes via `buildNormalizedIR(..., { extractionEngine: 'local-llm', modelUsed: config.modelName })`.
- `testLocalLlmConnection(config)`: calls `GET {normalizedBaseUrl}/models` with an AbortController timeout (5s) and returns status, discovered model IDs, or friendly CORS/unreachable error guidance.

### 5.5 Deterministic Evaluation Scorecard (`src/core/evalScorecard.ts`)
- `evaluateExtractionFidelity(rawInput: string, ir: NormalizedContractIR, mockReport?: MockSuiteReport): EvalScorecard`
- Extracts deterministic ground truth from `rawInput` (using `scrubSecretsPreFlight` or `rawInput` key/path normalization):
  - **Structured raw inputs (`json` or `curl` with parseable JSON body):** extracts exact set of input paths (`a.b`, `items[].sku`), leaf JSON types, URL path/query params, and HTTP method.
  - **Unstructured text (`prose` or broken `curl`/`json`):** tokenizes candidate field names (quoted keys, `identifier:` labels, backticked snake/camel tokens) and endpoint paths/methods.
  - **Visual input (`screenshot`):** sets `groundTruthKind: 'visual-unverified'` so hallucination/drop counts are marked `N/A (Visual source)` rather than reporting false zeros, while still scoring Zod schema pass rate, field confidence coverage, and ambiguity density.
- Computes:
  - `hallucinatedKeys`: extracted paths absent from raw input ground truth (separately tracking documented low-confidence inferred response fields vs ungrounded hallucinations).
  - `droppedNestedKeys`: raw input nested keys/paths missing from `ir.flatFields`.
  - `coercedTypes`: list of `{ path, rawType, extractedType, note }` where extracted type differs from raw JSON literal (`null -> string`, `string -> enum`, `string -> integer`, etc.).
  - `schemaPassRate`: `(validPassedCount + edgeCaughtCount) / total * 100` from `runVerifiedMockSuite` across active targets.
  - `overallFidelityScore`: 0–100 deterministic score + status (`verified` >= 85, `minor-drift` 65–84, `needs-review` < 65).

### 5.6 Model Duel & Export (`src/core/modelDuel.ts`)
- Lets users pick **Contestant A** and **Contestant B** from available engines (`Gemini 4 Hydrogen`, `Gemini 3.5 Flash-Lite`, `Local OpenAI Endpoint`, `Local Deterministic Baseline`) and run both sequentially or in parallel on the **pre-flight scrubbed** active input.
- Captures per-contestant: `engineLabel`, `modelId`, `durationMs`, `status` (`ok` | `error`), `ir`, `scorecard`, `mockReport`, and `keyDiff` (fields unique to A vs B, type disagreements).
- Includes a **Run Sample Duel (Offline Demo)** button that runs a pre-recorded quantized-4B-with-drift vs high-fidelity extraction comparison (explicitly badged `Demo Comparison`) so judges without a live local Ollama server can still inspect and export the duel report.
- Exports:
  - `formatDuelReportMarkdown(report)`: clean Markdown report with input mode, redaction summary, side-by-side metrics table (Latency, Fidelity Score, Hallucinated Keys, Dropped Nested Keys, Coerced Types, Schema Pass Rate), and field-by-field divergence table.
  - `JSON.stringify(report, null, 2)` download as `.json`.

### 5.7 AI-Native Output Generators (`src/core/generators/mcpGen.ts`, `src/core/generators/functionCallingGen.ts`)
- **`mcpGen.ts` (`generateMcpToolDefinition(ir)`):**
  - Produces valid MCP `tools/list` JSON (`{ tools: [...] }`).
  - Tool `name`: snake_case from `ir.endpointTitle || ir.contractName` (sanitized to `[a-zA-Z0-9_-]{1,64}`).
  - Tool `inputSchema`: JSON Schema `object` merging non-secret `ir.params` (path, query, non-redacted headers) and `ir.requestSchema` fields (`body` properties flattened or grouped cleanly if collisions exist, with `required`, `enum`, `format`, `minimum`, `maximum`, nested `properties`, `items`, `additionalProperties: false`).
  - Redacted secret headers are omitted from `inputSchema.properties` and noted in tool `description` / `x-auth` metadata so agents never attempt to supply raw secrets as tool args.
  - MCP `annotations`: `readOnlyHint` (`GET`), `destructiveHint` (`DELETE` or `POST`/`PUT`/`PATCH`), `idempotentHint` (`GET`/`PUT`/`DELETE`), `openWorldHint: true`.
- **`functionCallingGen.ts` (`generateFunctionCallingSchemas(ir)`):**
  - Outputs a JSON bundle containing:
    - `gemini`: `{ functionDeclarations: [{ name, description, parameters: ... }] }` using Gemini OpenAPI-subset uppercase types (`OBJECT`, `STRING`, `INTEGER`, `NUMBER`, `BOOLEAN`, `ARRAY`) and `nullable: true`.
    - `openai`: `{ type: "function", function: { name, description, strict: true, parameters: ... } }` using standard JSON Schema with `additionalProperties: false` and nullable union types `["string", "null"]`.
- Update `src/core/generators/index.ts` and `CodeViewer.tsx` to add **`MCP Tool`** (`.mcp.json`) and **`Function Calling`** (`.tools.json`) tabs.

### 5.8 ToolBoxer: Visual API-to-Agent Sandbox (`src/core/toolboxer.ts`, `src/components/ToolBoxerPanel.tsx`)
- **Placement (Option A):** Bottom-left Bento section gets a sleek 2-tab pill header switching between **`Verified Mock Lab`** and **`ToolBoxer Sandbox`**, paired side-by-side with **`Generated Typed Code`** on the bottom-right so users can view `MCP Tool` / `Function Calling` schemas alongside live simulated agent calls.
- **Deterministic Permission Checks (`analyzeToolPermissions(ir)`):**
  - `DELETE` -> `riskLevel: 'destructive'` (badge: `DESTRUCTIVE • DELETE`, requires human approval before simulated execution).
  - `POST` / `PUT` / `PATCH` -> `riskLevel: 'mutating'` (badge: `SIDE EFFECT • ${ir.method}`, requires human approval before simulated execution).
  - `GET` -> `riskLevel: 'safe'` (badge: `READ-ONLY • GET`, executes immediately).
  - Also flags path/body mutation indicators (e.g., `refund`, `charge`, `delete`, `cancel`, `transfer`) and verifies redacted auth headers are handled out-of-band.
- **Interactive Sandbox Flow:**
  1. Displays the compiled tool signature (`tool_name(args)`), risk badge, and permission policy summary.
  2. Editable JSON **Agent Tool Arguments** box pre-populated with valid args derived from `ir.params` + `ir.requestSchema`, plus quick buttons: **Fill Valid Args** and **Inject Invalid Args** (testing schema rejection!).
  3. Live Zod argument validation (`validateToolCallArgs(ir, args)`): validates params + request body deterministically before execution.
  4. Clicking **Simulate Agent Tool Call**:
     - If arguments fail schema validation -> blocked at Step 2 (`Schema Guard Rejected`) with field-level Zod errors.
     - If `riskLevel !== 'safe'` (`DELETE`/`POST`/`PUT`/`PATCH`) -> opens an inline **Human-in-the-Loop Confirmation Gate** showing flagged side effects and exact parsed arguments with **Approve & Execute** / **Deny Call** buttons.
     - On execution -> renders an **Agent Execution Trace** (`Tool Invocation` → `Schema Validation PASS` → `Permission Gate` → `Validated Mock Response`) displaying a Zod-verified mock response (with a quick response scenario selector: `2xx Success Mock` or any `ir.errorResponses` such as `404`/`422`).

### 5.9 Under the Hood Drawer (`src/components/UnderTheHoodDrawer.tsx`)
Retains the playful front door untouched in complexity while organizing all power-user and judge artifacts inside 6 clean tabs in the slide-out drawer:
1. `Validation Log` (existing field-by-field Zod check log)
2. `Eval Scorecard` (deterministic diff scorecard + **Model Duel** runner + `.md`/`.json` export)
3. `Redaction Log` (pre-flight secret scrubbing audit log + live scrubber stats)
4. `Local Endpoint` (Provider switch: Gemini vs Local OpenAI-compatible; Ollama/llama.cpp/Jan.ai presets; URL/model inputs; Test Connection; CORS guide)
5. `Gemini Prompt & Schema` (existing system prompt + flat `responseSchema`)
6. `Intermediate JSON IR` (existing normalized IR viewer)

---

## 6. Left to the Builder

- Exact Tailwind utility classes, icon choices (`lucide-react`), and responsive layout tuning within the Neo-Brutalist Bento design system.
- Exact prose/broken-snippet demo preset text (recommended: a messy prose/Slack API snippet with a `DELETE` or `POST` endpoint and an embedded secret token so judges can test prose extraction, secret redaction, and ToolBoxer destructive warnings in one flow).
- Internal helper decomposition and unit/integration test organization inside `stubsnap/tests/`.
