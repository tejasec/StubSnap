# StubSnap Features Expansion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Evolve StubSnap into a local-first, privacy-scrubbed, AI-evaluated API-to-agent tool compiler with deterministic fast-path parsing, local OpenAI-compatible LLM support, extraction fidelity scorecards + Model Duel reports, MCP / Function-Calling codegen tabs, and the ToolBoxer Visual API-to-Agent Sandbox.

**Architecture:** All core logic stays 100% client-side in `stubsnap/src/core/` with zero DOM dependencies so it executes identically in Vite/browser and `node --test`. Clean `cURL`/`JSON` runs deterministically in-browser with zero network calls; messy inputs (`Prose / Docs`, broken snippets, `Screenshot`) pass through a regex + Shannon-entropy pre-flight scrubber before hitting Gemini or a local OpenAI-compatible endpoint (`/chat/completions`). A single normalized IR (`NormalizedContractIR`) feeds deterministic codegen (`TS`, `Zod`, `Rust`, `MCP`, `Function Calling`), deterministic evaluation/duel reporting, and the Option A ToolBoxer sandbox integrated alongside Verified Mock Lab in the bottom Bento row, while technical logs/settings sit in `UnderTheHoodDrawer`.

**Architecture Diagram:**

```mermaid
graph TD
    Input["Drop the Messy Stuff (cURL / JSON / Prose / Screenshot)"] --> Router["Hybrid Router (hybridRouter.ts)"]
    Router -- "Clean cURL / JSON (0ms, 0 API)" --> Local["Local Deterministic Parser (localParser.ts)"]
    Router -- "Messy / Broken / Prose / Screenshot" --> Redactor["Pre-Flight Secret Scrubber (secretRedactor.ts)"]
    Redactor -- "Masked Input + RedactionEvents" --> Provider{"Active LLM Provider"}
    Provider -- "Gemini" --> Gemini["geminiClient.ts"]
    Provider -- "Local OpenAI Server" --> LocalLlm["localLlmClient.ts"]
    Local --> IR["NormalizedContractIR (irBuilder.ts)"]
    Gemini --> IR
    LocalLlm --> IR
    IR --> Lego["Interactive Schema Blocks (LegoSchemaBlocks.tsx)"]
    IR --> Codegen["Generators: TS / Zod / Rust / MCP / Function Calling"]
    IR --> MockLab["Verified Mock Lab (mockEngine.ts)"]
    IR --> ToolBoxer["ToolBoxer Sandbox (toolboxer.ts)"]
    IR --> Eval["Eval Scorecard & Model Duel (evalScorecard.ts / modelDuel.ts)"]
    Redactor --> Drawer["Under the Hood Drawer"]
    Eval --> Drawer
    LocalLlm --> Drawer
```

**Tech Stack:** React 19, TypeScript 5.8 (`strict`, erasable syntax, `.ts` relative imports), Tailwind CSS 3.4, Zod 3.25, Lucide Icons, Vite 6, `esbuild-wasm`, Node built-in test runner (`node --test tests/*.test.ts`).

**Spec:** [2026-12-06-features-expansion-design.md](file:///home/tejas/Documents/Third%20Year/Third%20Year/HelixNotes/Projects/PromptWars/StubSnap/stubsnap/docs/superpowers/specs/2026-12-06-features-expansion-design.md)

## Global Constraints

- **100% Client-Side Static SPA:** Keep Vite + React static build (`dist/`); no backend proxy or database.
- **Node-Compatible Core (`src/core/`):** Zero DOM globals (`window`, `document`, `localStorage`) in `src/core/`; use `.ts` extensions on relative imports and erasable TypeScript syntax (`type`/`interface`, no TS `enum`) so `node --test tests/*.test.ts` runs natively.
- **Strict TypeScript:** Must pass `tsc -b` and `node node_modules/typescript/bin/tsc --noEmit` with `strict: true`, `noUnusedLocals: true`, `noUnusedParameters: true`.
- **Gemini Schema Constraint:** Keep `FLAT_CONTRACT_RESPONSE_SCHEMA` shallow (depth <= 3, no `$schema` or `additionalProperties`).
- **Pre-Flight Secret Privacy:** Mask secrets client-side *before* outbound LLM calls; never persist or log raw unmasked secret values.
- **Visual System:** Preserve Neo-Brutalist `#FFFDF7` warm cream background, `border-2 border-black`, `shadow-[4px_4px_0px_#000]`, pastel accents (`#FEF08A`, `#B8F2E6`, `#BAE6FD`, `#FFADAD`, `#E9D5FF`), and tuck technical logs/settings inside `UnderTheHoodDrawer`.

## Review Focus

- **Over-redaction of structural/safe values:** UUIDs, ISO timestamps, endpoint URLs, and normal snake_case/camelCase keys must NOT be masked by the Shannon entropy scrubber (`>= 3.6` bits/char, length `>= 20`), while real tokens/headers/query secrets must be masked. (Pinned in Task 1)
- **Broken JSON or malformed `-d` cURL body escalation:** Broken JSON or malformed cURL `-d` payload must escalate to the active LLM (never silently treated as a clean local parse), while valid cURL/JSON must emit 0 network requests even when an API key is configured. (Pinned in Task 2)
- **Local OpenAI server compatibility quirks:** Local endpoints rejecting `response_format: { type: "json_object" }` (HTTP 400/422) or wrapping JSON inside markdown fences must fall back cleanly and validate via `FlatGeminiPayloadValidator`. (Pinned in Task 2)
- **Visual screenshot scorecard honesty:** `evaluateExtractionFidelity` on `sourceMode === 'screenshot'` must set `groundTruthKind: 'visual-unverified'` and report `null` for text-diff hallucination/drop counts rather than fabricating `0` hallucinations. (Pinned in Task 3)
- **ToolBoxer destructive safety & arg validation:** `DELETE` (`destructive`) and `POST`/`PUT`/`PATCH` (`mutating`) simulated tool calls must refuse execution unless `approved: true`, and invalid args must fail Zod validation prior to permission dispatch. (Pinned in Task 5)

---

### Task 1: Expand Core Types & Pre-Flight Secret Redactor

**Files:**
- Modify: [types.ts](file:///home/tejas/Documents/Third%20Year/Third%20Year/HelixNotes/Projects/PromptWars/StubSnap/stubsnap/src/core/types.ts)
- Create: `stubsnap/src/core/secretRedactor.ts`
- Test: `stubsnap/tests/secretRedactor.test.ts`

**Interfaces:**
- Produces in `src/core/types.ts`:
  - `InputMode = 'curl' | 'json' | 'prose' | 'screenshot'`
  - `TargetLanguage = 'typescript' | 'zod' | 'rust' | 'mcp' | 'function-calling' | 'ir'`
  - `LlmProviderMode = 'gemini' | 'local-openai'`
  - `LocalLlmPreset = 'ollama' | 'llamacpp' | 'jan' | 'custom'`
  - `LocalLlmConfig { preset: LocalLlmPreset; baseUrl: string; modelName: string; apiKey: string }`
  - `RedactionCategory = 'header' | 'query' | 'token-prefix' | 'kv-secret' | 'entropy'`
  - `RedactionEvent { id: string; rule: string; category: RedactionCategory; placeholder: string; maskedPreview: string; entropyScore?: number; target: 'outbound-llm' | 'local-parse'; timestamp: string }`
  - `RedactionResult { scrubbedText: string; redactions: RedactionEvent[]; stats: { total: number; byCategory: Record<RedactionCategory, number> } }`
  - `EvalScorecard`, `EvalGroundTruthKind`, `CoercedTypeEntry`, `DuelContestantId`, `DuelContestantConfig`, `ModelDuelEntry`, `ModelDuelReport`, `ToolRiskLevel`, `ToolBoxerRiskAssessment`, `ToolBoxerTraceStep`, `ToolBoxerExecutionTrace`
  - Expand `NormalizedContractIR['extractionEngine']` to `'gemini-live' | 'local-llm' | 'local-deterministic' | 'demo-preset'` and add optional `redactions?: RedactionEvent[]` and `rawSourceInput?: string`.
- Produces in `src/core/secretRedactor.ts`:
  - `export function shannonEntropy(input: string): number`
  - `export function maskPreview(secret: string): string`
  - `export function scrubSecretsPreFlight(input: string, target?: 'outbound-llm' | 'local-parse'): RedactionResult`

- [ ] **Step 1: Write failing tests in `stubsnap/tests/secretRedactor.test.ts`**

Test cases:
1. Masks `Authorization: Bearer ...`, `X-API-Key: ...`, URL `https://user:pass@host` & `?api_key=...`, JSON `"client_secret": "..."`, known prefixes (`sk_live_...`, `AIza...`, `ghp_...`, JWT `eyJ...`), and high-entropy random strings (`>= 20` chars, entropy `>= 3.6`) with semantic placeholders (`<REDACTED_...>`) and never echoes raw secrets in `RedactionEvent`.
2. Review Focus pin — **does NOT false-positive mask** UUIDs (`550e8400-e29b-41d4-a716-446655440000`), ISO timestamps (`2026-12-05T10:15:30Z`), endpoint URLs (`https://api.payflow.dev/v1/charges/ch_9821a4/refunds`), or normal descriptive keys (`customer_fulfillment_notification_enabled`).

- [ ] **Step 2: Run test to verify it fails**

Run: `cd stubsnap && node --test tests/secretRedactor.test.ts`
Expected: FAIL with module not found (`secretRedactor.ts`).

- [ ] **Step 3: Update `src/core/types.ts` and implement `src/core/secretRedactor.ts`**

In `src/core/types.ts`: add all shared interfaces listed in **Interfaces** above.
In `src/core/secretRedactor.ts`: implement ordered pass-based scrubbing (`header` -> `query`/URL auth -> `token-prefix`/PEM -> `kv-secret` -> `entropy` on remaining unmasked tokens >= 20 chars excluding UUIDs, ISO dates, URLs, snake/camel identifiers, and existing `<REDACTED_...>` placeholders). Ensure `stats.byCategory` initializes all 5 categories to `0`.

- [ ] **Step 4: Run tests and typecheck to verify pass**

Run: `cd stubsnap && node --test tests/secretRedactor.test.ts && node node_modules/typescript/bin/tsc --noEmit`
Expected: PASS (all redactor tests pass, zero TS errors).

- [ ] **Step 5: Commit**

```bash
cd stubsnap && git add src/core/types.ts src/core/secretRedactor.ts tests/secretRedactor.test.ts && git commit -m "feat: add expansion types and pre-flight secret redactor"
```

---

### Task 2: Local OpenAI-Compatible Client, Hybrid Router, and Prose Mode

**Files:**
- Modify: [geminiClient.ts](file:///home/tejas/Documents/Third%20Year/Third%20Year/HelixNotes/Projects/PromptWars/StubSnap/stubsnap/src/core/geminiClient.ts) (export `FlatGeminiPayloadValidator`, apply `scrubSecretsPreFlight` before Gemini requests)
- Create: `stubsnap/src/core/localLlmClient.ts`
- Create: `stubsnap/src/core/hybridRouter.ts`
- Modify: [messiness.ts](file:///home/tejas/Documents/Third%20Year/Third%20Year/HelixNotes/Projects/PromptWars/StubSnap/stubsnap/src/core/messiness.ts) (support `'prose'` mode)
- Modify: [presets.ts](file:///home/tejas/Documents/Third%20Year/Third%20Year/HelixNotes/Projects/PromptWars/StubSnap/stubsnap/src/core/presets.ts) (add `Prose / Docs` demo preset with a destructive `DELETE` or `POST` endpoint + embedded token)
- Test: `stubsnap/tests/hybridRouter.test.ts`

**Interfaces:**
- Consumes: `scrubSecretsPreFlight` from `secretRedactor.ts`; `parseMessyCurlLocally`, `parseMessyJsonLocally` from `localParser.ts`; `buildNormalizedIR` from `irBuilder.ts`.
- Produces in `geminiClient.ts`:
  - `export const FlatGeminiPayloadValidator`
  - `export interface GeminiExtractionResult { ir: NormalizedContractIR; redactions: RedactionEvent[]; scrubbedInput: string }`
  - Keep `extractContractWithGemini` returning `NormalizedContractIR` (with `ir.redactions` populated via `scrubSecretsPreFlight` before any `fetch`), plus optional `fetchFn` injection for testing.
- Produces in `src/core/localLlmClient.ts`:
  - `export const LOCAL_LLM_PRESETS: Record<LocalLlmPreset, { label: string; defaultBaseUrl: string; defaultModel: string }>`
  - `export function normalizeOpenAiBaseUrl(baseUrl: string): string`
  - `export function extractJsonObjectFromText(rawText: string): unknown`
  - `export async function testLocalLlmConnection(config: LocalLlmConfig, fetchFn?: typeof fetch): Promise<{ ok: boolean; models: string[]; error?: string }>`
  - `export async function extractContractWithLocalLlm(req: { config: LocalLlmConfig; mode: InputMode; textInput?: string; imageDataUrl?: string; fetchFn?: typeof fetch }): Promise<NormalizedContractIR>`
- Produces in `src/core/hybridRouter.ts`:
  - `export interface HybridExtractionRequest { mode: InputMode; textInput?: string; imageDataUrl?: string; isPreset?: boolean; presetContract?: FlatGeminiContractOutput; forceAi?: boolean; providerMode: LlmProviderMode; geminiApiKey: string; geminiModel: GeminiModelId; localLlmConfig: LocalLlmConfig; fetchFn?: typeof fetch }`
  - `export interface HybridExtractionOutcome { ir: NormalizedContractIR; routeUsed: 'zero-cloud-fast-path' | 'demo-preset' | 'gemini-live' | 'local-llm'; escalatedFromLocal: boolean; escalationReason?: string; redactions: RedactionEvent[]; scrubbedInput: string }`
  - `export async function routeAndExtractContract(req: HybridExtractionRequest): Promise<HybridExtractionOutcome>`

- [ ] **Step 1: Write failing tests in `stubsnap/tests/hybridRouter.test.ts`**

Test cases (using mocked `fetchFn` so tests never hit external networks):
1. **Zero-cloud fast path:** Clean `json` and clean `curl` with `geminiApiKey: 'AIzaTestKey'` and `forceAi: false` complete via `'zero-cloud-fast-path'` and make `0` `fetchFn` calls, while still recording local cURL header redactions on `ir.redactions`.
2. **Review Focus pin — Broken snippet escalation + Pre-flight redaction:** Broken JSON (`{ "user": `) or cURL with malformed `-d '{bad json'` escalates (`escalatedFromLocal: true`) to Gemini/Local LLM, AND the body sent to `fetchFn` contains `<REDACTED_...>` instead of raw `sk_live_...` or `Bearer ...` secrets.
3. **Force AI override:** Clean `cURL` with `forceAi: true` scrubs secrets and invokes the active LLM provider (`gemini-live` or `local-llm`).
4. **Prose mode routing:** `mode: 'prose'` routes directly through `scrubSecretsPreFlight` to the active LLM (`local-llm` or `gemini-live`), or loads `presetContract` when `isPreset: true` and offline.
5. **Review Focus pin — Local OpenAI compatibility fallback:** `extractContractWithLocalLlm` retries without `response_format` when mocked server returns HTTP `400`, strips ` ```json ... ``` ` markdown fences, and validates via `FlatGeminiPayloadValidator`.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd stubsnap && node --test tests/hybridRouter.test.ts`
Expected: FAIL with module not found (`localLlmClient.ts` / `hybridRouter.ts`).

- [ ] **Step 3: Implement updates in `geminiClient.ts`, `localLlmClient.ts`, `hybridRouter.ts`, `messiness.ts`, `presets.ts`**

- In `geminiClient.ts`: export `FlatGeminiPayloadValidator`; scrub `req.textInput` via `scrubSecretsPreFlight(..., 'outbound-llm')` before assembling `parts`; accept optional `fetchFn?: typeof fetch`; attach `redactions` and `rawSourceInput` onto returned `NormalizedContractIR`.
- In `localLlmClient.ts`: implement presets (`ollama` `http://localhost:11434/v1`, `llamacpp` `http://localhost:8080/v1`, `jan` `http://localhost:1337/v1`, `custom`), URL normalization ensuring `/chat/completions` & `/models` append cleanly, `response_format: { type: 'json_object' }` with retry without `response_format` on `400`/`422`, markdown/prose JSON extraction, Zod validation via `FlatGeminiPayloadValidator`, and `scrubSecretsPreFlight`.
- In `hybridRouter.ts`: detect clean JSON (`parseMessyJsonLocally` succeeds with fields) vs clean cURL (`parseMessyCurlLocally` succeeds and has no `"Request body could not be parsed cleanly as JSON"` faithfulness note) for deterministic-first routing; escalate broken/prose/screenshot inputs to `localLlmConfig` (`providerMode === 'local-openai'`) or Gemini (`providerMode === 'gemini'`).
- In `messiness.ts`: handle `mode === 'prose'` (detecting markdown tables, headers/tokens, HTTP verbs, prose length -> playful badges like `'API Doc Napkin 📄'` / `'Certified Spaghetti 🍝'`).
- In `presets.ts`: add a `preset-prose-delete` (`Prose / Docs`) sample representing a messy Slack/doc snippet for a `DELETE /v1/workspaces/{workspaceId}/members/{memberId}` endpoint containing a hardcoded bearer token and `proseContract` fallback for offline demoing.

- [ ] **Step 4: Run tests and typecheck to verify pass**

Run: `cd stubsnap && node --test tests/*.test.ts && node node_modules/typescript/bin/tsc --noEmit`
Expected: PASS (all existing + new tests pass).

- [ ] **Step 5: Commit**

```bash
cd stubsnap && git add src/core/geminiClient.ts src/core/localLlmClient.ts src/core/hybridRouter.ts src/core/messiness.ts src/core/presets.ts tests/hybridRouter.test.ts && git commit -m "feat: add local-first hybrid router, pre-flight redaction, and local OpenAI client"
```

---

### Task 3: Deterministic AI Evaluation Scorecard & Model Duel

**Files:**
- Create: `stubsnap/src/core/evalScorecard.ts`
- Create: `stubsnap/src/core/modelDuel.ts`
- Test: `stubsnap/tests/evalAndDuel.test.ts`

**Interfaces:**
- Consumes: `sanitizeMessyJson`, `parseMessyCurlLocally` from `localParser.ts`; `runVerifiedMockSuite` from `mockEngine.ts`; `routeAndExtractContract` from `hybridRouter.ts`; `buildNormalizedIR` from `irBuilder.ts`.
- Produces in `src/core/evalScorecard.ts`:
  - `export function evaluateExtractionFidelity(rawInput: string, ir: NormalizedContractIR, mockReport?: MockSuiteReport): EvalScorecard`
  - `EvalScorecard` includes: `groundTruthKind` (`'structured-json' | 'structured-curl' | 'prose-tokens' | 'visual-unverified'`), `hallucinatedKeys: string[] | null`, `inferredKeys: string[]`, `droppedNestedKeys: string[] | null`, `coercedTypes: CoercedTypeEntry[]`, `schemaPassRate: number`, `overallFidelityScore: number`, `gradeLabel: 'Verified Faithful' | 'Minor Drift' | 'Needs Review'`, `summaryNotes: string[]`.
- Produces in `src/core/modelDuel.ts`:
  - `export interface DuelExecutionOptions { mode: InputMode; rawInput: string; imageDataUrl?: string; contestantA: DuelContestantConfig; contestantB: DuelContestantConfig; geminiApiKey: string; localLlmConfig: LocalLlmConfig; fetchFn?: typeof fetch }`
  - `export async function runModelDuel(options: DuelExecutionOptions): Promise<ModelDuelReport>`
  - `export function createSampleDemoDuelReport(rawInput: string, ir: NormalizedContractIR): ModelDuelReport`
  - `export function formatDuelReportMarkdown(report: ModelDuelReport): string`

- [ ] **Step 1: Write failing tests in `stubsnap/tests/evalAndDuel.test.ts`**

Test cases:
1. Detects **hallucinated keys** (ungrounded response/request field absent from raw JSON) and **dropped nested keys** (e.g., `customer.tier` present in raw JSON input but omitted from extracted IR).
2. Detects **coerced types** (e.g., raw JSON `null` -> extracted `string`, raw `"urgent"` string -> `enum`, raw `"42"` string -> `integer`) and reports `schemaPassRate` from `runVerifiedMockSuite`.
3. Review Focus pin — For `sourceMode === 'screenshot'`, `groundTruthKind === 'visual-unverified'`, `hallucinatedKeys === null`, `droppedNestedKeys === null`, while `schemaPassRate` is still computed accurately from `runVerifiedMockSuite`.
4. `runModelDuel` compares two contestants (using mocked `fetchFn` + deterministic baseline) producing per-side latency, scorecards, field divergence list, and `formatDuelReportMarkdown(report)` emits valid Markdown containing both contestants' metrics.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd stubsnap && node --test tests/evalAndDuel.test.ts`
Expected: FAIL with module not found (`evalScorecard.ts` / `modelDuel.ts`).

- [ ] **Step 3: Implement `src/core/evalScorecard.ts` and `src/core/modelDuel.ts`**

- In `evalScorecard.ts`:
  - Extract ground truth leaf paths + raw literal types from raw JSON or cURL `-d` JSON via `sanitizeMessyJson` + `JSON.parse`.
  - For `prose` or broken text, tokenize identifier candidates (`snake_case`, `camelCase`, quoted/backticked names) to compare against extracted leaf field names.
  - Separate ungrounded `hallucinatedKeys` from documented low-confidence `inferredKeys` (`confidence === 'low'` and `ambiguityNote` indicates inference).
  - Weight fidelity score deterministically from schema pass rate, ungrounded hallucination penalty, dropped nested key penalty, and type coercion awareness.
- In `modelDuel.ts`:
  - Run Contestant A and Contestant B via `routeAndExtractContract` (or direct engine call) with `performance.now()` / `Date.now()` latency timing, capture failures gracefully on individual contestants without crashing the duel, diff field paths/types between A and B, and implement `createSampleDemoDuelReport` (clearly flagged `isDemoSimulation: true`) plus `formatDuelReportMarkdown`.

- [ ] **Step 4: Run tests and typecheck to verify pass**

Run: `cd stubsnap && node --test tests/*.test.ts && node node_modules/typescript/bin/tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
cd stubsnap && git add src/core/evalScorecard.ts src/core/modelDuel.ts tests/evalAndDuel.test.ts && git commit -m "feat: add deterministic fidelity scorecard and model duel evaluator"
```

---

### Task 4: AI-Native Output Targets (MCP Tool & Function Calling Generators)

**Files:**
- Create: `stubsnap/src/core/generators/mcpGen.ts`
- Create: `stubsnap/src/core/generators/functionCallingGen.ts`
- Modify: [index.ts](file:///home/tejas/Documents/Third%20Year/Third%20Year/HelixNotes/Projects/PromptWars/StubSnap/stubsnap/src/core/generators/index.ts)
- Test: `stubsnap/tests/aiGenerators.test.ts`

**Interfaces:**
- Consumes: `NormalizedContractIR`, `SchemaNode`, `TargetLanguage` from `src/core/types.ts`; `toSnakeCase` from `src/core/naming.ts`.
- Produces in `mcpGen.ts`:
  - `export function buildMcpToolObject(ir: NormalizedContractIR): Record<string, unknown>`
  - `export function generateMcpToolDefinition(ir: NormalizedContractIR): string` (formatted JSON `{ tools: [...] }`)
- Produces in `functionCallingGen.ts`:
  - `export function generateFunctionCallingSchemas(ir: NormalizedContractIR): string` (formatted JSON containing `{ gemini: { functionDeclarations: [...] }, openai: { type: "function", function: { ... } } }`)
- Updates `compileContract(ir, language)` in `generators/index.ts` for `'mcp'` and `'function-calling'`.

- [ ] **Step 1: Write failing tests in `stubsnap/tests/aiGenerators.test.ts`**

Test cases:
1. `generateMcpToolDefinition(ir)` emits valid JSON `{ tools: [tool] }` where `tool.name` is snake_case, `tool.inputSchema.type === 'object'`, includes path/query params and request fields, omits redacted secret headers (`Authorization`) from `inputSchema.properties`, and sets `annotations.destructiveHint === true` for `DELETE`/`POST` vs `readOnlyHint === true` for `GET`.
2. `generateFunctionCallingSchemas(ir)` emits valid JSON with `gemini.functionDeclarations[0].parameters.type === 'OBJECT'` (uppercase types, `nullable: true` when nullable) and `openai.function.strict === true` with `additionalProperties: false` on object nodes.
3. `compileContract(ir, 'mcp')` and `compileContract(ir, 'function-calling')` dispatch to the new generators.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd stubsnap && node --test tests/aiGenerators.test.ts`
Expected: FAIL with module not found (`mcpGen.ts` / `functionCallingGen.ts`).

- [ ] **Step 3: Implement `mcpGen.ts`, `functionCallingGen.ts`, and update `generators/index.ts`**

- Handle parameter-vs-body collisions cleanly (non-secret params merged at top-level or nested `body` property if a param shares the exact same key; keep flat top-level merge by default when names don't collide so agent calls stay ergonomic).
- Emit strict JSON Schema drafts for MCP/OpenAI (`type`, `format`, `enum`, `minimum`, `maximum`, `items`, `additionalProperties: false`) and Gemini uppercase schema (`OBJECT`, `STRING`, `INTEGER`, `NUMBER`, `BOOLEAN`, `ARRAY`, `nullable`).

- [ ] **Step 4: Run tests and typecheck to verify pass**

Run: `cd stubsnap && node --test tests/*.test.ts && node node_modules/typescript/bin/tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
cd stubsnap && git add src/core/generators/mcpGen.ts src/core/generators/functionCallingGen.ts src/core/generators/index.ts tests/aiGenerators.test.ts && git commit -m "feat: add MCP tools/list and Gemini/OpenAI function-calling generators"
```

---

### Task 5: ToolBoxer Visual API-to-Agent Sandbox Engine

**Files:**
- Create: `stubsnap/src/core/toolboxer.ts`
- Test: `stubsnap/tests/toolboxer.test.ts`

**Interfaces:**
- Consumes: `NormalizedContractIR`, `ToolBoxerRiskAssessment`, `ToolBoxerExecutionTrace` from `types.ts`; `buildRuntimeZodSchema`, `defaultValidValue` (export it from `mockEngine.ts`), `validatePayloadWithSchema` from `mockEngine.ts`; `toSnakeCase` from `naming.ts`.
- Modify: [mockEngine.ts](file:///home/tejas/Documents/Third%20Year/Third%20Year/HelixNotes/Projects/PromptWars/StubSnap/stubsnap/src/core/mockEngine.ts) (export `defaultValidValue` cleanly for reuse without duplicating mock payload generation).
- Produces in `src/core/toolboxer.ts`:
  - `export function analyzeToolPermissions(ir: NormalizedContractIR): ToolBoxerRiskAssessment`
  - `export function buildToolCallArgsSchema(ir: NormalizedContractIR): z.ZodObject<Record<string, z.ZodTypeAny>>`
  - `export function buildDefaultToolArgs(ir: NormalizedContractIR, vibe?: MockVibe): Record<string, unknown>`
  - `export function validateToolCallArgs(ir: NormalizedContractIR, args: unknown): { valid: boolean; issues: MockValidationIssue[] }`
  - `export function executeSimulatedToolCall(ir: NormalizedContractIR, rawArgsJson: string, options?: { approved?: boolean; responseMode?: 'success' | number; vibe?: MockVibe }): ToolBoxerExecutionTrace`

- [ ] **Step 1: Write failing tests in `stubsnap/tests/toolboxer.test.ts`**

Test cases:
1. `analyzeToolPermissions` flags `DELETE` as `'destructive'`, `POST`/`PUT`/`PATCH` as `'mutating'`, and `GET` as `'safe'`, listing detected side-effect keywords (e.g. `refund`, `delete`) and redacted auth header guards.
2. `buildDefaultToolArgs` produces valid args that pass `validateToolCallArgs(ir, args)`.
3. Review Focus pin — `executeSimulatedToolCall` on `DELETE` or `POST` with `approved: false` returns `status: 'awaiting-approval'` and does NOT emit a response payload; with `approved: true` returns `status: 'executed'` and a Zod-validated mock response payload (plus supports error scenario simulation e.g. `responseMode: 422`).
4. Review Focus pin — Invalid JSON or malformed arg types fail at the schema validation step (`status: 'validation-failed'`) with clear field diagnostics prior to permission gate/execution.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd stubsnap && node --test tests/toolboxer.test.ts`
Expected: FAIL with module not found (`toolboxer.ts`).

- [ ] **Step 3: Export `defaultValidValue` in `mockEngine.ts` and implement `src/core/toolboxer.ts`**

Reuse `buildRuntimeZodSchema` and `defaultValidValue` from `mockEngine.ts` (avoiding duplicated schema/mock generation logic) to build the combined `params` + `requestSchema` Zod validator and validated mock response.

- [ ] **Step 4: Run tests and typecheck to verify pass**

Run: `cd stubsnap && node --test tests/*.test.ts && node node_modules/typescript/bin/tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
cd stubsnap && git add src/core/mockEngine.ts src/core/toolboxer.ts tests/toolboxer.test.ts && git commit -m "feat: add ToolBoxer permission analyzer and simulated agent sandbox engine"
```

---

### Task 6: UI Integration (Front Door, ToolBoxer Sandbox, CodeViewer Tabs, & Under the Hood Drawer)

**Files:**
- Create: `stubsnap/src/components/ToolBoxerPanel.tsx`
- Modify: [CodeViewer.tsx](file:///home/tejas/Documents/Third%20Year/Third%20Year/HelixNotes/Projects/PromptWars/StubSnap/stubsnap/src/components/CodeViewer.tsx) (add `MCP Tool` and `Function Calling` tabs)
- Modify: [UnderTheHoodDrawer.tsx](file:///home/tejas/Documents/Third%20Year/Third%20Year/HelixNotes/Projects/PromptWars/StubSnap/stubsnap/src/components/UnderTheHoodDrawer.tsx) (add `Eval Scorecard` + Model Duel + `.md`/`.json` export, `Redaction Log`, `Local Endpoint` settings + Test Connection)
- Modify: [App.tsx](file:///home/tejas/Documents/Third%20Year/Third%20Year/HelixNotes/Projects/PromptWars/StubSnap/stubsnap/src/App.tsx) (add `Prose / Docs` mode + textarea, `Enhance with AI` override button, fast-path/redaction status badge, Option A bottom-left switcher between `Verified Mock Lab` & `ToolBoxer Sandbox`, `localStorage` persistence for `LocalLlmConfig` + `LlmProviderMode`, and wiring to `routeAndExtractContract`, `evaluateExtractionFidelity`, `redactionHistory`)
- Modify: [README.md](file:///home/tejas/Documents/Third%20Year/Third%20Year/HelixNotes/Projects/PromptWars/StubSnap/stubsnap/README.md) (document local-first routing, pre-flight redaction, local endpoint, AI Eval Scorecard/Duel, MCP/Function-Calling targets, and ToolBoxer)

**Interfaces:**
- Consumes all core functions produced in Tasks 1–5 (`routeAndExtractContract`, `scrubSecretsPreFlight`, `testLocalLlmConnection`, `LOCAL_LLM_PRESETS`, `evaluateExtractionFidelity`, `runModelDuel`, `createSampleDemoDuelReport`, `formatDuelReportMarkdown`, `compileContract`, `analyzeToolPermissions`, `buildDefaultToolArgs`, `validateToolCallArgs`, `executeSimulatedToolCall`).

- [ ] **Step 1: Add `MCP Tool` and `Function Calling` tabs to `CodeViewer.tsx`**

Update `LANGUAGE_TABS` to include `{ id: 'mcp', label: 'MCP Tool', ext: 'mcp.json', activeBg: 'bg-[#E9D5FF]' }` and `{ id: 'function-calling', label: 'Function Calling', ext: 'tools.json', activeBg: 'bg-[#FEF08A]' }` alongside `TypeScript`, `Zod Schema`, and `Rust (serde)`.

- [ ] **Step 2: Create `src/components/ToolBoxerPanel.tsx`**

Build a crisp Neo-Brutalist UI panel for Option A:
- Displays tool name (`snake_case`), risk level badge (`SAFE • GET` mint / `SIDE EFFECT • POST` yellow / `DESTRUCTIVE • DELETE` coral), and deterministic permission summary (highlighting destructive side effects & redacted auth injection).
- Editable JSON Tool Arguments editor with **Fill Valid Args** and **Inject Invalid Args** buttons + live Zod argument check badge.
- Response scenario selector (`2xx Success Mock` or `ir.errorResponses` statuses) + **Simulate Agent Tool Call** button.
- Interactive **Human-in-the-Loop Confirmation Gate** banner when `status === 'awaiting-approval'` (`Approve & Execute Mock` / `Deny Call`).
- Visual 4-step **Agent Execution Trace** (`1. Tool Invocation` → `2. Schema Validation` → `3. Permission Gate` → `4. Validated Mock Response`) with copyable validated mock JSON output.

- [ ] **Step 3: Expand `src/components/UnderTheHoodDrawer.tsx`**

Add the 3 new tabs cleanly inside the drawer while preserving existing `Validation Log`, `Gemini Prompt & Schema`, and `Intermediate JSON IR`:
- **`Eval Scorecard`**: displays `overallFidelityScore`, `gradeLabel`, `Hallucinated Keys` (plus `Inferred Keys` badge or `N/A (Visual source)` for screenshots), `Dropped Nested Keys`, `Coerced Types`, and `Schema Pass Rate`; below it, **Model Duel** contestant pickers (Contestant A vs B), **Run Model Duel** button, **Run Sample Duel Demo** button, side-by-side comparison cards, and **Export `.md`** / **Export `.json`** download buttons.
- **`Redaction Log`**: displays total secrets scrubbed pre-flight (`stats.total`), category chips, and chronological table of `RedactionEvent` items (rule, category, masked preview, placeholder, entropy score, target, timestamp) with clear privacy indicator (`Raw secrets never leave your browser`).
- **`Local Endpoint`**: provider switch (`Gemini Cloud` vs `Local OpenAI-Compatible`), quick preset chips (`Ollama`, `llama.cpp`, `Jan.ai`, `Custom`), Base URL, Model Name, optional local API key, **Test Connection** button showing discovered models or CORS help (`OLLAMA_ORIGINS=*`).

- [ ] **Step 4: Wire hybrid routing, Prose mode, Option A bottom switcher, and state into `src/App.tsx`**

- Add `Prose / Docs` sticker (`mode === 'prose'`) and textarea + update `Try a Sample` strip to include the Prose preset.
- Replace direct `parseMessy*` / `extractContractWithGemini` branching in `handleExtract` with `routeAndExtractContract(...)`.
- Add `Enhance with AI` button next to `Untangle It` (`forceAi = true`) and show a live route/privacy pill (`Zero-Cloud Fast Path ⚡` / `Pre-flight Scrubbed • X secret(s)` / `Local Endpoint`).
- Add Option A bottom-left switcher above/inside the bottom-left Bento card toggling between **`Verified Mock Lab`** and **`ToolBoxer Sandbox`** (and add a subtle shortcut when user selects `MCP Tool` or `Function Calling`? Keep explicit user control via the clear switcher!).
- Persist `providerMode`, `localLlmConfig`, and `redactionHistory` state in `App.tsx` (`stubsnap_llm_settings` in `localStorage`) and pass `rawSourceInput`, `redactionHistory`, `providerMode`, `localLlmConfig`, and `onSaveProviderSettings` to `UnderTheHoodDrawer.tsx` (and `ir` + `mockVibe` to `ToolBoxerPanel.tsx`).
- Keep `README.md` aligned with the new pipeline and features.

- [ ] **Step 5: Run full test suite, type checks, and production builds**

Run:
```bash
cd stubsnap && npm test && node node_modules/typescript/bin/tsc --noEmit && npm run build && npm run build:wasm
```
Expected: All `node --test` assertions PASS, `tsc --noEmit` exits 0 with zero errors, `vite build` succeeds, `build:wasm` succeeds.

- [ ] **Step 6: Verify real rendered UI in headless browser (if available) and commit**

Start `npm run preview` briefly, verify console errors = 0 and exercise core UI interactions (`cURL` fast path, `Prose` preset, `ToolBoxer Sandbox` destructive confirmation gate, `MCP Tool` tab, `Under the Hood` drawer `Eval Scorecard` / `Redaction Log` / `Local Endpoint` tabs), stop preview server and confirm port closed, then commit:
```bash
cd stubsnap && git add src/ README.md && git commit -m "feat: integrate local-first routing, eval scorecard, MCP/FC tabs, and ToolBoxer UI"
```
