import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateExtractionFidelity } from '../src/core/evalScorecard.ts';
import { buildNormalizedIR } from '../src/core/irBuilder.ts';
import { LOCAL_LLM_PRESETS } from '../src/core/localLlmClient.ts';
import {
  parseMessyCurlLocally,
  parseMessyJsonLocally,
} from '../src/core/localParser.ts';
import {
  computeDuelFieldDiff,
  createSampleDemoDuelReport,
  formatDuelReportMarkdown,
  runModelDuel,
} from '../src/core/modelDuel.ts';
import { runVerifiedMockSuite } from '../src/core/mockEngine.ts';
import {
  DEMO_PRESETS,
  SAMPLE_PROSE_DELETE_CONTRACT,
  SAMPLE_SCREENSHOT_CONTRACT,
} from '../src/core/presets.ts';
import type {
  FlatFieldDescriptor,
  FlatGeminiContractOutput,
  LocalLlmConfig,
} from '../src/core/types.ts';

const DEFAULT_LOCAL_CONFIG: LocalLlmConfig = {
  preset: 'ollama',
  baseUrl: LOCAL_LLM_PRESETS.ollama.defaultBaseUrl,
  modelName: 'qwen2.5:3b',
  apiKey: '',
};

function makeField(
  overrides: Partial<FlatFieldDescriptor> & Pick<FlatFieldDescriptor, 'path' | 'target' | 'type'>
): FlatFieldDescriptor {
  return {
    required: true,
    nullable: false,
    format: 'none',
    enumValues: [],
    minValue: null,
    maxValue: null,
    example: '',
    description: '',
    confidence: 'high',
    ambiguityNote: '',
    ...overrides,
  };
}

test('evaluateExtractionFidelity detects hallucinated keys and dropped nested keys while separating inferred fields', () => {
  const rawJson = `{
    "order_id": "ord_100",
    "customer": {
      "email": "ada@example.com",
      "tier": "enterprise"
    },
    "items": [
      { "sku": "SKU-1", "qty": 2 }
    ]
  }`;

  // Simulated extraction: drops customer.tier, hallucinates discount_pct, and documents inferred audit_hint
  const driftedContract: FlatGeminiContractOutput = {
    endpointTitle: 'GetOrder',
    method: 'GET',
    baseUrl: 'https://api.example.com',
    path: '/v1/orders',
    summary: 'Fetches order details.',
    authType: 'none',
    overallConfidence: 82,
    faithfulnessNotes: [],
    params: [],
    fields: [
      makeField({ path: 'order_id', target: 'response', type: 'string', example: 'ord_100' }),
      makeField({
        path: 'customer.email',
        target: 'response',
        type: 'string',
        format: 'email',
        example: 'ada@example.com',
      }),
      makeField({ path: 'items[].sku', target: 'response', type: 'string', example: 'SKU-1' }),
      makeField({ path: 'items[].qty', target: 'response', type: 'integer', example: '2' }),
      makeField({
        path: 'discount_pct',
        target: 'request',
        type: 'number',
        example: '0.15',
        confidence: 'high',
      }),
      makeField({
        path: 'audit_hint',
        target: 'response',
        type: 'string',
        required: false,
        example: 'ok',
        confidence: 'low',
        ambiguityNote: 'Inferred audit metadata not present in raw JSON sample.',
      }),
    ],
    errorResponses: [],
  };

  const ir = buildNormalizedIR(driftedContract, {
    sourceMode: 'json',
    extractionEngine: 'local-llm',
    modelUsed: 'qwen2.5:3b',
  });

  const scorecard = evaluateExtractionFidelity(rawJson, ir);

  assert.equal(scorecard.groundTruthKind, 'structured-json');
  assert.deepEqual(scorecard.hallucinatedKeys, ['discount_pct']);
  assert.deepEqual(scorecard.inferredKeys, ['audit_hint']);
  assert.deepEqual(scorecard.droppedNestedKeys, ['customer.tier']);
  assert.ok(scorecard.overallFidelityScore < 85);
  assert.notEqual(scorecard.gradeLabel, 'Verified Faithful');
});

test('evaluateExtractionFidelity detects coerced types and reports schemaPassRate from runVerifiedMockSuite', () => {
  const rawJson = `{
    "severity": "urgent",
    "discharge_notes": null,
    "retry_count": "42",
    "active": true
  }`;

  const coercedContract: FlatGeminiContractOutput = {
    endpointTitle: 'GetTriageStatus',
    method: 'GET',
    baseUrl: 'https://api.example.com',
    path: '/v1/triage',
    summary: 'Triage status',
    authType: 'none',
    overallConfidence: 84,
    faithfulnessNotes: [],
    params: [],
    fields: [
      makeField({
        path: 'severity',
        target: 'response',
        type: 'enum',
        enumValues: ['urgent', 'low', 'medium', 'high'],
        example: 'urgent',
        confidence: 'medium',
      }),
      makeField({
        path: 'discharge_notes',
        target: 'response',
        type: 'string',
        required: false,
        nullable: true,
        example: 'null',
        confidence: 'low',
        ambiguityNote: 'Sample value is null; true runtime type cannot be proven.',
      }),
      makeField({
        path: 'retry_count',
        target: 'response',
        type: 'integer',
        example: '42',
      }),
      makeField({
        path: 'active',
        target: 'response',
        type: 'boolean',
        example: 'true',
      }),
    ],
    errorResponses: [],
  };

  const ir = buildNormalizedIR(coercedContract, {
    sourceMode: 'json',
    extractionEngine: 'gemini-live',
    modelUsed: 'gemini-3.5-flash-lite',
  });

  const mockReport = runVerifiedMockSuite(ir, 'response', 'normal');
  const expectedPassRate = Math.round(
    ((mockReport.validPassedCount + mockReport.edgeCaughtCount) / mockReport.total) * 100
  );

  const scorecard = evaluateExtractionFidelity(rawJson, ir, mockReport);

  assert.equal(scorecard.groundTruthKind, 'structured-json');
  assert.deepEqual(scorecard.hallucinatedKeys, []);
  assert.deepEqual(scorecard.droppedNestedKeys, []);
  assert.equal(scorecard.schemaPassRate, expectedPassRate);

  const severityCoercion = scorecard.coercedTypes.find((c) => c.path === 'severity');
  assert.ok(severityCoercion);
  assert.equal(severityCoercion.rawType, 'string');
  assert.equal(severityCoercion.extractedType, 'enum');

  const notesCoercion = scorecard.coercedTypes.find((c) => c.path === 'discharge_notes');
  assert.ok(notesCoercion);
  assert.equal(notesCoercion.rawType, 'null');
  assert.equal(notesCoercion.extractedType, 'string');

  const retryCoercion = scorecard.coercedTypes.find((c) => c.path === 'retry_count');
  assert.ok(retryCoercion);
  assert.equal(retryCoercion.rawType, 'string');
  assert.equal(retryCoercion.extractedType, 'integer');

  // Also ensure partial/failing mockReport reflects accurate lower schemaPassRate
  const partialMockReport = {
    ...mockReport,
    total: 4,
    validExpectedCount: 2,
    validPassedCount: 1,
    edgeExpectedCount: 2,
    edgeCaughtCount: 2,
    allBehavedAsExpected: false,
  };
  const partialScorecard = evaluateExtractionFidelity(rawJson, ir, partialMockReport);
  assert.equal(partialScorecard.schemaPassRate, 75);
  assert.ok(partialScorecard.overallFidelityScore < scorecard.overallFidelityScore);
});

test('evaluateExtractionFidelity keeps screenshot ground truth honest (visual-unverified, null diff arrays) while computing schemaPassRate', () => {
  const ir = buildNormalizedIR(SAMPLE_SCREENSHOT_CONTRACT, {
    sourceMode: 'screenshot',
    extractionEngine: 'demo-preset',
  });

  const mockReport = runVerifiedMockSuite(ir, 'response', 'normal');
  const expectedPassRate = Math.round(
    ((mockReport.validPassedCount + mockReport.edgeCaughtCount) / mockReport.total) * 100
  );

  const scorecard = evaluateExtractionFidelity('', ir, mockReport);
  assert.equal(scorecard.groundTruthKind, 'visual-unverified');
  assert.equal(scorecard.hallucinatedKeys, null);
  assert.equal(scorecard.droppedNestedKeys, null);
  assert.equal(scorecard.schemaPassRate, expectedPassRate);
  assert.ok(scorecard.summaryNotes.some((n) => /visual|screenshot|unverified/i.test(n)));

  // Without explicit mockReport argument, still computes schemaPassRate from runVerifiedMockSuite
  const autoMockScorecard = evaluateExtractionFidelity('', ir);
  assert.equal(autoMockScorecard.groundTruthKind, 'visual-unverified');
  assert.equal(autoMockScorecard.hallucinatedKeys, null);
  assert.equal(autoMockScorecard.droppedNestedKeys, null);
  assert.equal(autoMockScorecard.schemaPassRate, 100);
});

test('evaluateExtractionFidelity handles structured-curl without conflating inferred response fields or URL params', () => {
  const curlInput = DEMO_PRESETS[0].rawText ?? '';
  const flat = parseMessyCurlLocally(curlInput);
  const ir = buildNormalizedIR(flat, {
    sourceMode: 'curl',
    extractionEngine: 'local-deterministic',
  });

  const scorecard = evaluateExtractionFidelity(curlInput, ir);
  assert.equal(scorecard.groundTruthKind, 'structured-curl');
  assert.deepEqual(scorecard.hallucinatedKeys, []);
  assert.deepEqual(scorecard.droppedNestedKeys, []);
  assert.deepEqual(scorecard.inferredKeys.sort(), ['created_at', 'id', 'status']);
  assert.equal(scorecard.schemaPassRate, 100);
  assert.equal(scorecard.gradeLabel, 'Verified Faithful');
});

test('evaluateExtractionFidelity handles prose-tokens on prose presets and broken JSON snippets', () => {
  const proseInput = DEMO_PRESETS[3].rawText ?? '';
  const proseIr = buildNormalizedIR(SAMPLE_PROSE_DELETE_CONTRACT, {
    sourceMode: 'prose',
    extractionEngine: 'demo-preset',
  });

  const cleanProseScore = evaluateExtractionFidelity(proseInput, proseIr);
  assert.equal(cleanProseScore.groundTruthKind, 'prose-tokens');
  assert.deepEqual(cleanProseScore.hallucinatedKeys, []);
  assert.deepEqual(cleanProseScore.droppedNestedKeys, []);
  assert.equal(cleanProseScore.gradeLabel, 'Verified Faithful');

  // Broken JSON falls back to prose-tokens and still catches hallucinations and nested drops
  const brokenJson = `{
    "order_id": "ord_42",
    "customer": {
      "tier": "vip",
      "email": "maya@example.com",`;
  const driftedBrokenIr = buildNormalizedIR(
    {
      endpointTitle: 'BrokenOrder',
      method: 'GET',
      baseUrl: 'https://api.example.com',
      path: '/v1/orders',
      summary: 'Broken order recovery',
      authType: 'none',
      overallConfidence: 70,
      faithfulnessNotes: [],
      params: [],
      fields: [
        makeField({ path: 'order_id', target: 'response', type: 'string', example: 'ord_42' }),
        makeField({
          path: 'customer.email',
          target: 'response',
          type: 'string',
          format: 'email',
          example: 'maya@example.com',
        }),
        makeField({
          path: 'made_up_secret_flag',
          target: 'response',
          type: 'boolean',
          example: 'false',
        }),
      ],
      errorResponses: [],
    },
    { sourceMode: 'json', extractionEngine: 'local-llm', modelUsed: 'qwen2.5:3b' }
  );

  const brokenScore = evaluateExtractionFidelity(brokenJson, driftedBrokenIr);
  assert.equal(brokenScore.groundTruthKind, 'prose-tokens');
  assert.deepEqual(brokenScore.hallucinatedKeys, ['made_up_secret_flag']);
  assert.ok(brokenScore.droppedNestedKeys?.includes('customer.tier'));

  // Prose mentioning model versions (qwen2.5) and e.g. should not create false droppedNestedKeys
  const proseWithVersions =
    'Tested qwen2.5 and llama3.2 (e.g. local endpoint) for `status` and `customer.email`.';
  const versionIr = buildNormalizedIR(
    {
      endpointTitle: 'StatusCheck',
      method: 'GET',
      baseUrl: 'https://api.example.com',
      path: '/v1/status',
      summary: 'Status check',
      authType: 'none',
      overallConfidence: 90,
      faithfulnessNotes: [],
      params: [],
      fields: [
        makeField({ path: 'status', target: 'response', type: 'string', example: 'ok' }),
        makeField({
          path: 'customer.email',
          target: 'response',
          type: 'string',
          format: 'email',
          example: 'a@b.com',
        }),
      ],
      errorResponses: [],
    },
    { sourceMode: 'prose', extractionEngine: 'local-llm', modelUsed: 'qwen2.5:3b' }
  );
  const versionScore = evaluateExtractionFidelity(proseWithVersions, versionIr);
  assert.deepEqual(versionScore.hallucinatedKeys, []);
  assert.deepEqual(versionScore.droppedNestedKeys, []);
});

test('evaluateExtractionFidelity handles parent object descriptors and all DEMO_PRESETS cleanly', () => {
  const rawJson = `{ "customer": { "email": "a@b.com" }, "tags": ["fast"] }`;
  const irWithParent = buildNormalizedIR(
    {
      endpointTitle: 'GetCustomer',
      method: 'GET',
      baseUrl: 'https://api.example.com',
      path: '/v1/customer',
      summary: 'Customer',
      authType: 'none',
      overallConfidence: 95,
      faithfulnessNotes: [],
      params: [],
      fields: [
        makeField({ path: 'customer', target: 'response', type: 'object' }),
        makeField({
          path: 'customer.email',
          target: 'response',
          type: 'string',
          format: 'email',
          example: 'a@b.com',
        }),
        makeField({ path: 'tags[]', target: 'response', type: 'string', example: 'fast' }),
      ],
      errorResponses: [],
    },
    { sourceMode: 'json', extractionEngine: 'gemini-live', modelUsed: 'gemini-4-hydrogen' }
  );
  const parentScore = evaluateExtractionFidelity(rawJson, irWithParent);
  assert.deepEqual(parentScore.hallucinatedKeys, []);
  assert.deepEqual(parentScore.droppedNestedKeys, []);
  assert.deepEqual(parentScore.coercedTypes, []);
  assert.equal(parentScore.gradeLabel, 'Verified Faithful');

  // Verify JSON triage preset evaluates faithfully
  const triageRaw = DEMO_PRESETS[1].rawText ?? '';
  const triageIr = buildNormalizedIR(parseMessyJsonLocally(triageRaw), {
    sourceMode: 'json',
    extractionEngine: 'local-deterministic',
  });
  const triageScore = evaluateExtractionFidelity(triageRaw, triageIr);
  assert.equal(triageScore.groundTruthKind, 'structured-json');
  assert.deepEqual(triageScore.hallucinatedKeys, []);
  assert.deepEqual(triageScore.droppedNestedKeys, []);
  assert.equal(triageScore.gradeLabel, 'Verified Faithful');
});

test('runModelDuel compares contestants with mocked fetchFn, scrubs secrets, captures per-side metrics & keyDiff, and formats Markdown', async () => {
  const rawCurlWithSecret = `curl -X POST "https://api.acme.dev/v1/orders" \\
    -H "Authorization: Bearer sk_live_duel_secret_999111" \\
    -d '{
      "order_id": "550e8400-e29b-41d4-a716-446655440000",
      "amount_cents": "2500",
      "customer": {
        "email": "ada@example.com",
        "tier": "gold"
      }
    }'`;

  const capturedBodies: string[] = [];
  const localLlmPayload: FlatGeminiContractOutput = {
    endpointTitle: 'CreateOrder',
    method: 'POST',
    baseUrl: 'https://api.acme.dev',
    path: '/v1/orders',
    summary: 'Creates order (quantized local extraction).',
    authType: 'bearer',
    overallConfidence: 76,
    faithfulnessNotes: ['Extracted by local 3B model.'],
    params: [
      {
        name: 'Authorization',
        location: 'header',
        type: 'string',
        required: true,
        example: '<REDACTED_BEARER_1>',
        description: 'Bearer auth token',
        redacted: true,
      },
    ],
    fields: [
      makeField({
        path: 'order_id',
        target: 'request',
        type: 'string',
        format: 'uuid',
        example: '550e8400-e29b-41d4-a716-446655440000',
      }),
      makeField({
        path: 'amount_cents',
        target: 'request',
        type: 'integer',
        example: '2500',
      }),
      makeField({
        path: 'customer.email',
        target: 'request',
        type: 'string',
        format: 'email',
        example: 'ada@example.com',
      }),
      // Intentionally drops customer.tier and hallucinates promo_bonus
      makeField({
        path: 'promo_bonus',
        target: 'request',
        type: 'number',
        example: '10',
      }),
    ],
    errorResponses: [],
  };

  const mockFetch: typeof fetch = async (_url, init) => {
    capturedBodies.push(String(init?.body ?? ''));
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify(localLlmPayload) } }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const report = await runModelDuel({
    mode: 'curl',
    rawInput: rawCurlWithSecret,
    contestantA: { id: 'local-deterministic', label: 'Zero-Cloud Parser' },
    contestantB: { id: 'local-openai', label: 'Ollama qwen2.5:3b' },
    geminiApiKey: '',
    localLlmConfig: DEFAULT_LOCAL_CONFIG,
    fetchFn: mockFetch,
  });

  assert.equal(report.isDemoSimulation, false);
  assert.equal(report.mode, 'curl');
  assert.ok(report.redactionCount >= 1);
  assert.equal(capturedBodies.length, 1);
  assert.equal(capturedBodies[0].includes('sk_live_duel_secret_999111'), false);
  assert.equal(JSON.stringify(report).includes('sk_live_duel_secret_999111'), false);

  assert.equal(report.contestantA.status, 'ok');
  assert.equal(report.contestantB.status, 'ok');
  assert.ok(report.contestantA.durationMs >= 0);
  assert.ok(report.contestantB.durationMs >= 0);
  assert.ok(report.contestantA.scorecard);
  assert.ok(report.contestantB.scorecard);
  assert.ok(report.contestantA.mockReport);
  assert.ok(report.contestantB.mockReport);

  // Contestant A kept customer.tier & amount_cents as string; Contestant B dropped customer.tier, coerced amount_cents -> integer, hallucinated promo_bonus
  assert.deepEqual(report.contestantA.scorecard.droppedNestedKeys, []);
  assert.deepEqual(report.contestantB.scorecard.droppedNestedKeys, ['customer.tier']);
  assert.deepEqual(report.contestantB.scorecard.hallucinatedKeys, ['promo_bonus']);
  assert.ok(
    report.contestantA.scorecard.overallFidelityScore >
      report.contestantB.scorecard.overallFidelityScore
  );
  assert.ok(report.winnerLabel.includes('Zero-Cloud Parser'));

  // keyDiff captures unique fields and type disagreements
  const tierDiff = report.keyDiff.find((d) => d.path === 'customer.tier');
  assert.ok(tierDiff);
  assert.equal(tierDiff.inA, true);
  assert.equal(tierDiff.inB, false);

  const promoDiff = report.keyDiff.find((d) => d.path === 'promo_bonus');
  assert.ok(promoDiff);
  assert.equal(promoDiff.inA, false);
  assert.equal(promoDiff.inB, true);

  const amountDiff = report.keyDiff.find((d) => d.path === 'amount_cents');
  assert.ok(amountDiff);
  assert.equal(amountDiff.inA, true);
  assert.equal(amountDiff.inB, true);
  assert.equal(amountDiff.typeA, 'string');
  assert.equal(amountDiff.typeB, 'integer');

  const markdown = formatDuelReportMarkdown(report);
  assert.match(markdown, /^# StubSnap Model Duel Report/m);
  assert.match(markdown, /Zero-Cloud Parser/);
  assert.match(markdown, /Ollama qwen2\.5:3b/);
  assert.match(markdown, /Fidelity Score/);
  assert.match(markdown, /Latency/);
  assert.match(markdown, /Schema Pass Rate/);
  assert.match(markdown, /customer\.tier/);
  assert.match(markdown, /promo_bonus/);
  assert.equal(markdown.includes('sk_live_duel_secret_999111'), false);
});

test('runModelDuel handles individual contestant errors gracefully without crashing', async () => {
  const rawJson = `{ "id": "550e8400-e29b-41d4-a716-446655440000", "status": "ok" }`;

  const failingFetch: typeof fetch = async () =>
    new Response(JSON.stringify({ error: { message: 'Upstream rate limit' } }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });

  const report = await runModelDuel({
    mode: 'json',
    rawInput: rawJson,
    contestantA: { id: 'local-deterministic', label: 'Local Baseline' },
    contestantB: { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' },
    geminiApiKey: 'AIzaFakeDuelKey12345',
    localLlmConfig: DEFAULT_LOCAL_CONFIG,
    fetchFn: failingFetch,
  });

  assert.equal(report.contestantA.status, 'ok');
  assert.equal(report.contestantB.status, 'error');
  assert.ok(report.contestantB.error);
  assert.equal(report.contestantB.ir, null);
  assert.equal(report.contestantB.scorecard, null);
  assert.ok(report.winnerLabel.includes('Local Baseline'));

  const markdown = formatDuelReportMarkdown(report);
  assert.match(markdown, /Local Baseline/);
  assert.match(markdown, /Gemini 4 Hydrogen/);
  assert.match(markdown, /error/i);
});

test('createSampleDemoDuelReport generates deterministic demo comparison flagged isDemoSimulation: true', () => {
  const rawJson = DEMO_PRESETS[1].rawText ?? '';
  const flat = parseMessyJsonLocally(rawJson);
  const ir = buildNormalizedIR(flat, {
    sourceMode: 'json',
    extractionEngine: 'local-deterministic',
  });

  const demo = createSampleDemoDuelReport(rawJson, ir);
  assert.equal(demo.isDemoSimulation, true);
  assert.equal(demo.contestantA.status, 'ok');
  assert.equal(demo.contestantB.status, 'ok');
  assert.ok(demo.contestantA.scorecard);
  assert.ok(demo.contestantB.scorecard);
  assert.ok(
    demo.contestantA.scorecard.overallFidelityScore >
      demo.contestantB.scorecard.overallFidelityScore
  );
  assert.ok(demo.keyDiff.length > 0);

  const md = formatDuelReportMarkdown(demo);
  assert.match(md, /Demo Comparison/i);

  // Also remains honest on screenshot IRs
  const shotIr = buildNormalizedIR(SAMPLE_SCREENSHOT_CONTRACT, {
    sourceMode: 'screenshot',
    extractionEngine: 'demo-preset',
  });
  const shotDemo = createSampleDemoDuelReport('', shotIr);
  assert.equal(shotDemo.isDemoSimulation, true);
  assert.equal(shotDemo.contestantA.scorecard?.groundTruthKind, 'visual-unverified');
  assert.equal(shotDemo.contestantA.scorecard?.hallucinatedKeys, null);
  assert.equal(shotDemo.contestantA.scorecard?.droppedNestedKeys, null);
});

test('evaluateExtractionFidelity preserves embedded partial JSON nested paths when prose contains contractions', () => {
  const proseWithContractions = `Don't send unvalidated payloads — it's critical for users' data!
Example snippet:
{
  "order_id": "ord_901",
  "customer": {
    "tier": "vip",
    "email": "ada@example.com",`;

  const partialIr = buildNormalizedIR(
    {
      endpointTitle: 'CreateOrder',
      method: 'POST',
      baseUrl: 'https://api.example.com',
      path: '/v1/orders',
      summary: 'Create order from Slack prose',
      authType: 'none',
      overallConfidence: 78,
      faithfulnessNotes: [],
      params: [],
      fields: [
        makeField({ path: 'order_id', target: 'request', type: 'string', example: 'ord_901' }),
        makeField({
          path: 'customer.email',
          target: 'request',
          type: 'string',
          format: 'email',
          example: 'ada@example.com',
        }),
      ],
      errorResponses: [],
    },
    { sourceMode: 'prose', extractionEngine: 'local-llm', modelUsed: 'qwen2.5:3b' }
  );

  const scorecard = evaluateExtractionFidelity(proseWithContractions, partialIr);
  assert.equal(scorecard.groundTruthKind, 'prose-tokens');
  assert.deepEqual(scorecard.hallucinatedKeys, []);
  assert.ok(scorecard.droppedNestedKeys?.includes('customer.tier'));

  const completeIr = buildNormalizedIR(
    {
      endpointTitle: 'CreateOrder',
      method: 'POST',
      baseUrl: 'https://api.example.com',
      path: '/v1/orders',
      summary: 'Create order from Slack prose',
      authType: 'none',
      overallConfidence: 90,
      faithfulnessNotes: [],
      params: [],
      fields: [
        ...partialIr.flatFields,
        makeField({ path: 'customer.tier', target: 'request', type: 'string', example: 'vip' }),
      ],
      errorResponses: [],
    },
    { sourceMode: 'prose', extractionEngine: 'gemini-live', modelUsed: 'gemini-4-hydrogen' }
  );

  const cleanScorecard = evaluateExtractionFidelity(proseWithContractions, completeIr);
  assert.deepEqual(cleanScorecard.hallucinatedKeys, []);
  assert.deepEqual(cleanScorecard.droppedNestedKeys, []);
});

test('computeDuelFieldDiff surfaces cross-contestant request vs response target divergence for same path', () => {
  const irA = buildNormalizedIR(
    {
      endpointTitle: 'CreateRefund',
      method: 'POST',
      baseUrl: 'https://api.example.com',
      path: '/v1/refunds',
      summary: 'Refund',
      authType: 'none',
      overallConfidence: 90,
      faithfulnessNotes: [],
      params: [],
      fields: [
        makeField({ path: 'amount_cents', target: 'request', type: 'integer', example: '1500' }),
        makeField({ path: 'currency', target: 'request', type: 'string', example: 'USD' }),
      ],
      errorResponses: [],
    },
    { sourceMode: 'curl', extractionEngine: 'local-deterministic' }
  );

  const irB = buildNormalizedIR(
    {
      endpointTitle: 'CreateRefund',
      method: 'POST',
      baseUrl: 'https://api.example.com',
      path: '/v1/refunds',
      summary: 'Refund',
      authType: 'none',
      overallConfidence: 82,
      faithfulnessNotes: [],
      params: [],
      fields: [
        makeField({ path: 'amount_cents', target: 'response', type: 'integer', example: '1500' }),
        makeField({ path: 'currency', target: 'request', type: 'string', example: 'USD' }),
      ],
      errorResponses: [],
    },
    { sourceMode: 'curl', extractionEngine: 'local-llm', modelUsed: 'qwen2.5:3b' }
  );

  const diffs = computeDuelFieldDiff(irA, irB);
  assert.equal(diffs.some((d) => d.path === 'currency'), false);

  const reqAmount = diffs.find((d) => d.path === 'request:amount_cents');
  const resAmount = diffs.find((d) => d.path === 'response:amount_cents');
  assert.ok(reqAmount);
  assert.equal(reqAmount.inA, true);
  assert.equal(reqAmount.inB, false);
  assert.equal(reqAmount.typeA, 'integer');

  assert.ok(resAmount);
  assert.equal(resAmount.inA, false);
  assert.equal(resAmount.inB, true);
  assert.equal(resAmount.typeB, 'integer');
});
