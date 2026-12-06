import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FlatGeminiPayloadValidator,
  extractContractWithGemini,
} from '../src/core/geminiClient.ts';
import { routeAndExtractContract } from '../src/core/hybridRouter.ts';
import {
  LOCAL_LLM_PRESETS,
  extractContractWithLocalLlm,
  extractJsonObjectFromText,
  normalizeOpenAiBaseUrl,
  testLocalLlmConnection,
} from '../src/core/localLlmClient.ts';
import { diagnoseInputMessiness } from '../src/core/messiness.ts';
import { DEMO_PRESETS, SAMPLE_PROSE_DELETE_CONTRACT } from '../src/core/presets.ts';
import type { FlatGeminiContractOutput, LocalLlmConfig } from '../src/core/types.ts';

const DEFAULT_LOCAL_CONFIG: LocalLlmConfig = {
  preset: 'ollama',
  baseUrl: LOCAL_LLM_PRESETS.ollama.defaultBaseUrl,
  modelName: LOCAL_LLM_PRESETS.ollama.defaultModel,
  apiKey: '',
};

function makeValidFlatContract(
  overrides: Partial<FlatGeminiContractOutput> = {}
): FlatGeminiContractOutput {
  return {
    endpointTitle: 'CreatePayment',
    method: 'POST',
    baseUrl: 'https://api.example.com',
    path: '/v1/payments',
    summary: 'Creates a payment record.',
    authType: 'bearer',
    overallConfidence: 90,
    faithfulnessNotes: ['Extracted from test mock response.'],
    params: [
      {
        name: 'Authorization',
        location: 'header',
        type: 'string',
        required: true,
        example: '<REDACTED_BEARER_1>',
        description: 'Bearer credential.',
        redacted: true,
      },
    ],
    fields: [
      {
        path: 'amount',
        target: 'request',
        type: 'integer',
        required: true,
        nullable: false,
        format: 'none',
        enumValues: [],
        minValue: 1,
        maxValue: null,
        example: '1000',
        description: 'Amount in cents.',
        confidence: 'high',
        ambiguityNote: '',
      },
      {
        path: 'id',
        target: 'response',
        type: 'string',
        required: true,
        nullable: false,
        format: 'uuid',
        enumValues: [],
        minValue: null,
        maxValue: null,
        example: '550e8400-e29b-41d4-a716-446655440000',
        description: 'Payment ID.',
        confidence: 'high',
        ambiguityNote: '',
      },
    ],
    errorResponses: [
      { status: 400, code: 'BAD_REQUEST', message: 'Invalid request' },
    ],
    ...overrides,
  };
}

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('zero-cloud fast path parses clean JSON and cURL with 0 fetch calls and records local cURL redactions', async () => {
  let fetchCalls = 0;
  const mockFetch: typeof fetch = async () => {
    fetchCalls += 1;
    throw new Error('fetchFn must not be called on clean local fast path');
  };

  const cleanJson = `{
    // inline comment
    "order_id": "550e8400-e29b-41d4-a716-446655440000",
    "total_cents": 4200,
    "status": "completed",
  }`;

  const jsonOutcome = await routeAndExtractContract({
    mode: 'json',
    textInput: cleanJson,
    forceAi: false,
    providerMode: 'gemini',
    geminiApiKey: 'AIzaTestKey1234567890',
    geminiModel: 'gemini-4-hydrogen',
    localLlmConfig: DEFAULT_LOCAL_CONFIG,
    fetchFn: mockFetch,
  });

  assert.equal(jsonOutcome.routeUsed, 'zero-cloud-fast-path');
  assert.equal(jsonOutcome.escalatedFromLocal, false);
  assert.equal(jsonOutcome.ir.extractionEngine, 'local-deterministic');
  assert.equal(fetchCalls, 0);
  assert.ok(jsonOutcome.ir.flatFields.some((f) => f.path === 'order_id'));

  const cleanCurl = `curl -X POST "https://api.payflow.dev/v1/charges/ch_12345/refunds?dry_run=true" \\
    -H "Authorization: Bearer sk_live_super_secret_token_9911" \\
    -H "Content-Type: application/json" \\
    -d '{"amount_cents": 1200, "reason": "duplicate"}'`;

  const curlOutcome = await routeAndExtractContract({
    mode: 'curl',
    textInput: cleanCurl,
    forceAi: false,
    providerMode: 'gemini',
    geminiApiKey: 'AIzaTestKey1234567890',
    geminiModel: 'gemini-4-hydrogen',
    localLlmConfig: DEFAULT_LOCAL_CONFIG,
    fetchFn: mockFetch,
  });

  assert.equal(curlOutcome.routeUsed, 'zero-cloud-fast-path');
  assert.equal(curlOutcome.escalatedFromLocal, false);
  assert.equal(curlOutcome.ir.extractionEngine, 'local-deterministic');
  assert.equal(fetchCalls, 0);
  assert.ok((curlOutcome.ir.redactions?.length ?? 0) >= 1);
  assert.equal(
    JSON.stringify(curlOutcome).includes('sk_live_super_secret_token_9911'),
    false
  );
  assert.match(curlOutcome.scrubbedInput, /<REDACTED_/);
});

test('broken JSON and malformed -d cURL escalate to active LLM with pre-flight secret redaction', async () => {
  const capturedBodies: string[] = [];
  const contract = makeValidFlatContract();

  const geminiFetch: typeof fetch = async (_url, init) => {
    capturedBodies.push(String(init?.body ?? ''));
    return makeJsonResponse({
      candidates: [{ content: { parts: [{ text: JSON.stringify(contract) }] } }],
    });
  };

  const brokenJsonWithSecret = `{
    "api_key": "sk_live_broken_json_secret_7788",
    "user": `;

  const brokenJsonOutcome = await routeAndExtractContract({
    mode: 'json',
    textInput: brokenJsonWithSecret,
    forceAi: false,
    providerMode: 'gemini',
    geminiApiKey: 'AIzaTestKey1234567890',
    geminiModel: 'gemini-4-hydrogen',
    localLlmConfig: DEFAULT_LOCAL_CONFIG,
    fetchFn: geminiFetch,
  });

  assert.equal(brokenJsonOutcome.routeUsed, 'gemini-live');
  assert.equal(brokenJsonOutcome.escalatedFromLocal, true);
  assert.ok(brokenJsonOutcome.escalationReason);
  assert.equal(capturedBodies.length, 1);
  assert.equal(
    capturedBodies[0].includes('sk_live_broken_json_secret_7788'),
    false
  );
  assert.match(capturedBodies[0], /<REDACTED_/);
  assert.ok(brokenJsonOutcome.redactions.length >= 1);
  assert.equal(
    brokenJsonOutcome.ir.redactions?.length,
    brokenJsonOutcome.redactions.length
  );

  const localCapturedBodies: string[] = [];
  const localFetch: typeof fetch = async (_url, init) => {
    localCapturedBodies.push(String(init?.body ?? ''));
    return makeJsonResponse({
      choices: [{ message: { content: JSON.stringify(contract) } }],
    });
  };

  const brokenCurlWithSecret = `curl -X POST "https://api.example.com/v1/payments" \\
    -H "Authorization: Bearer tok_super_secret_bearer_4455" \\
    -d '{bad json`;

  const brokenCurlOutcome = await routeAndExtractContract({
    mode: 'curl',
    textInput: brokenCurlWithSecret,
    forceAi: false,
    providerMode: 'local-openai',
    geminiApiKey: '',
    geminiModel: 'gemini-4-hydrogen',
    localLlmConfig: DEFAULT_LOCAL_CONFIG,
    fetchFn: localFetch,
  });

  assert.equal(brokenCurlOutcome.routeUsed, 'local-llm');
  assert.equal(brokenCurlOutcome.escalatedFromLocal, true);
  assert.ok(brokenCurlOutcome.escalationReason);
  assert.equal(localCapturedBodies.length, 1);
  assert.equal(
    localCapturedBodies[0].includes('tok_super_secret_bearer_4455'),
    false
  );
  assert.match(localCapturedBodies[0], /<REDACTED_/);
  assert.ok(brokenCurlOutcome.redactions.length >= 1);
});

test('forceAi override on clean cURL scrubs secrets and invokes the active LLM provider', async () => {
  const capturedBodies: string[] = [];
  const contract = makeValidFlatContract({ endpointTitle: 'EnhancedRefund' });

  const mockFetch: typeof fetch = async (_url, init) => {
    capturedBodies.push(String(init?.body ?? ''));
    return makeJsonResponse({
      candidates: [{ content: { parts: [{ text: JSON.stringify(contract) }] } }],
    });
  };

  const cleanCurl = `curl -X POST "https://api.example.com/v1/payments" \\
    -H "Authorization: Bearer secret_force_ai_998877" \\
    -d '{"amount": 500}'`;

  const outcome = await routeAndExtractContract({
    mode: 'curl',
    textInput: cleanCurl,
    forceAi: true,
    providerMode: 'gemini',
    geminiApiKey: 'AIzaForceAiKey',
    geminiModel: 'gemini-3.5-flash-lite',
    localLlmConfig: DEFAULT_LOCAL_CONFIG,
    fetchFn: mockFetch,
  });

  assert.equal(outcome.routeUsed, 'gemini-live');
  assert.equal(outcome.escalatedFromLocal, false);
  assert.equal(outcome.ir.extractionEngine, 'gemini-live');
  assert.equal(capturedBodies.length, 1);
  assert.equal(capturedBodies[0].includes('secret_force_ai_998877'), false);
  assert.match(capturedBodies[0], /<REDACTED_/);
  assert.ok(outcome.redactions.length >= 1);
});

test('prose mode routes through pre-flight redaction to active LLM or loads presetContract when offline', async () => {
  const prosePreset = DEMO_PRESETS.find((p) => p.mode === 'prose');
  assert.ok(prosePreset, 'DEMO_PRESETS must include a prose preset');
  assert.ok(prosePreset.proseContract, 'prose preset must include proseContract');

  let offlineFetchCalls = 0;
  const offlineOutcome = await routeAndExtractContract({
    mode: 'prose',
    textInput: prosePreset.rawText,
    isPreset: true,
    presetContract: prosePreset.proseContract,
    forceAi: false,
    providerMode: 'gemini',
    geminiApiKey: '',
    geminiModel: 'gemini-4-hydrogen',
    localLlmConfig: DEFAULT_LOCAL_CONFIG,
    fetchFn: async () => {
      offlineFetchCalls += 1;
      throw new Error('Must not fetch when offline with demo preset');
    },
  });

  assert.equal(offlineFetchCalls, 0);
  assert.equal(offlineOutcome.routeUsed, 'demo-preset');
  assert.equal(offlineOutcome.ir.extractionEngine, 'demo-preset');
  assert.equal(offlineOutcome.ir.method, 'DELETE');
  assert.ok(offlineOutcome.redactions.length >= 1);

  const sentBodies: string[] = [];
  const localContract = makeValidFlatContract({
    endpointTitle: 'RemoveWorkspaceMember',
    method: 'DELETE',
    path: '/v1/workspaces/{workspaceId}/members/{memberId}',
  });

  const liveOutcome = await routeAndExtractContract({
    mode: 'prose',
    textInput: `Hey team, call DELETE /v1/workspaces/{workspaceId}/members/{memberId} with Authorization: Bearer sk_live_prose_secret_1234`,
    forceAi: false,
    providerMode: 'local-openai',
    geminiApiKey: '',
    geminiModel: 'gemini-4-hydrogen',
    localLlmConfig: DEFAULT_LOCAL_CONFIG,
    fetchFn: async (_url, init) => {
      sentBodies.push(String(init?.body ?? ''));
      return makeJsonResponse({
        choices: [{ message: { content: JSON.stringify(localContract) } }],
      });
    },
  });

  assert.equal(liveOutcome.routeUsed, 'local-llm');
  assert.equal(liveOutcome.ir.extractionEngine, 'local-llm');
  assert.equal(sentBodies.length, 1);
  assert.equal(sentBodies[0].includes('sk_live_prose_secret_1234'), false);
  assert.match(sentBodies[0], /<REDACTED_/);
  assert.ok(liveOutcome.redactions.length >= 1);
});

test('localLlmClient retries without response_format on HTTP 400/422, strips markdown/prose wrappers, and validates via FlatGeminiPayloadValidator', async () => {
  const seenPayloads: Array<Record<string, unknown>> = [];
  const contract = makeValidFlatContract({
    endpointTitle: 'DeleteMemberFromDocs',
    method: 'DELETE',
    path: '/v1/workspaces/{workspaceId}/members/{memberId}',
  });

  const fencedContent = [
    'Sure, here is your normalized contract JSON:',
    '```json',
    JSON.stringify(contract, null, 2),
    '```',
    'Let me know if you want anything else!',
  ].join('\n');

  const mockFetch: typeof fetch = async (_url, init) => {
    const parsedBody = JSON.parse(String(init?.body ?? '{}')) as Record<
      string,
      unknown
    >;
    seenPayloads.push(parsedBody);

    if (seenPayloads.length === 1) {
      return makeJsonResponse(
        { error: { message: 'response_format json_object is not supported' } },
        400
      );
    }

    return makeJsonResponse({
      choices: [{ message: { content: fencedContent } }],
    });
  };

  const ir = await extractContractWithLocalLlm({
    config: {
      ...DEFAULT_LOCAL_CONFIG,
      baseUrl: 'http://localhost:11434/',
      apiKey: 'local-opt-key',
    },
    mode: 'prose',
    textInput:
      'DELETE /v1/workspaces/{workspaceId}/members/{memberId} with Authorization: Bearer secret_abc_999',
    fetchFn: mockFetch,
  });

  assert.equal(seenPayloads.length, 2);
  assert.deepEqual(seenPayloads[0].response_format, { type: 'json_object' });
  assert.equal('response_format' in seenPayloads[1], false);
  assert.equal(ir.extractionEngine, 'local-llm');
  assert.equal(ir.modelUsed, DEFAULT_LOCAL_CONFIG.modelName);
  assert.equal(ir.endpointTitle, 'DeleteMemberFromDocs');
  assert.ok((ir.redactions?.length ?? 0) >= 1);
  assert.equal(JSON.stringify(seenPayloads).includes('secret_abc_999'), false);

  const parsedFromProse = extractJsonObjectFromText(
    '<think>Considering {workspaceId}</think>\nResult:\n{"endpointTitle":"Ok","method":"GET","path":"/v1/workspaces/{id}"}\nDone.'
  );
  const validated = FlatGeminiPayloadValidator.parse(parsedFromProse);
  assert.equal(validated.endpointTitle, 'Ok');
  assert.equal(validated.path, '/v1/workspaces/{id}');
});

test('normalizeOpenAiBaseUrl and testLocalLlmConnection handle URL shapes, /models discovery, and connection errors', async () => {
  assert.equal(
    normalizeOpenAiBaseUrl('http://localhost:11434'),
    'http://localhost:11434/v1'
  );
  assert.equal(
    normalizeOpenAiBaseUrl('http://localhost:11434/v1/'),
    'http://localhost:11434/v1'
  );
  assert.equal(
    normalizeOpenAiBaseUrl('http://localhost:8080/v1/chat/completions'),
    'http://localhost:8080/v1'
  );
  assert.equal(
    normalizeOpenAiBaseUrl('http://localhost:1337/v1/models'),
    'http://localhost:1337/v1'
  );

  const okConn = await testLocalLlmConnection(
    DEFAULT_LOCAL_CONFIG,
    async (url) => {
      assert.equal(String(url), 'http://localhost:11434/v1/models');
      return makeJsonResponse({
        data: [{ id: 'qwen2.5:3b' }, { id: 'llama3.2:3b' }],
      });
    }
  );
  assert.equal(okConn.ok, true);
  assert.deepEqual(okConn.models, ['qwen2.5:3b', 'llama3.2:3b']);

  const failConn = await testLocalLlmConnection(
    DEFAULT_LOCAL_CONFIG,
    async () => {
      throw new TypeError('Failed to fetch');
    }
  );
  assert.equal(failConn.ok, false);
  assert.ok(failConn.error && failConn.error.toLowerCase().includes('cors'));
});

test('extractContractWithGemini scrubs secrets pre-flight and populates ir.redactions and ir.rawSourceInput', async () => {
  const captured: string[] = [];
  const contract = makeValidFlatContract();

  const ir = await extractContractWithGemini({
    apiKey: 'AIzaMockKey',
    model: 'gemini-4-hydrogen',
    mode: 'prose',
    textInput:
      'POST /v1/payments with X-API-Key: my_secret_api_key_555 and JSON {"amount": 1000}',
    fetchFn: async (_url, init) => {
      captured.push(String(init?.body ?? ''));
      return makeJsonResponse({
        candidates: [
          { content: { parts: [{ text: JSON.stringify(contract) }] } },
        ],
      });
    },
  });

  assert.equal(captured.length, 1);
  assert.equal(captured[0].includes('my_secret_api_key_555'), false);
  assert.match(captured[0], /<REDACTED_/);
  assert.equal(ir.extractionEngine, 'gemini-live');
  assert.ok((ir.redactions?.length ?? 0) >= 1);
  assert.ok(ir.rawSourceInput && !ir.rawSourceInput.includes('my_secret_api_key_555'));
});

test('diagnoseInputMessiness handles prose mode and SAMPLE_PROSE_DELETE_CONTRACT is valid', () => {
  const prosePreset = DEMO_PRESETS.find((p) => p.mode === 'prose');
  assert.ok(prosePreset?.rawText);

  const diag = diagnoseInputMessiness({
    mode: 'prose',
    text: prosePreset.rawText,
    hasImage: false,
  });
  assert.ok(
    diag.badge === 'Certified Spaghetti 🍝' ||
      diag.badge === 'API Doc Napkin 📄' ||
      diag.badge === 'Spicy Secret Leak 🌶️'
  );
  assert.ok(diag.signals.length > 0);

  const shortProseDiag = diagnoseInputMessiness({
    mode: 'prose',
    text: 'GET /v1/health returns { ok: boolean }',
    hasImage: false,
  });
  assert.equal(shortProseDiag.badge, 'API Doc Napkin 📄');

  assert.equal(SAMPLE_PROSE_DELETE_CONTRACT.method, 'DELETE');
  assert.equal(
    SAMPLE_PROSE_DELETE_CONTRACT.path,
    '/v1/workspaces/{workspaceId}/members/{memberId}'
  );
});

test('zero-cloud fast path handles DEMO_PRESETS cURL/JSON and skips fetchFn even when local-openai is configured', async () => {
  let fetchCalls = 0;
  const neverFetch: typeof fetch = async () => {
    fetchCalls += 1;
    throw new Error('Must not call fetchFn on clean cURL/JSON');
  };

  const curlPreset = DEMO_PRESETS[0];
  const jsonPreset = DEMO_PRESETS[1];

  const curlRes = await routeAndExtractContract({
    mode: 'curl',
    textInput: curlPreset.rawText,
    forceAi: false,
    providerMode: 'local-openai',
    geminiApiKey: '',
    geminiModel: 'gemini-4-hydrogen',
    localLlmConfig: DEFAULT_LOCAL_CONFIG,
    fetchFn: neverFetch,
  });

  assert.equal(curlRes.routeUsed, 'zero-cloud-fast-path');
  assert.equal(curlRes.escalatedFromLocal, false);
  assert.equal(fetchCalls, 0);
  assert.ok((curlRes.ir.redactions?.length ?? 0) >= 1);
  assert.equal(
    JSON.stringify(curlRes).includes('sk_live_9918273645_SECRET_DO_NOT_LEAK'),
    false
  );

  const jsonRes = await routeAndExtractContract({
    mode: 'json',
    textInput: jsonPreset.rawText,
    forceAi: false,
    providerMode: 'local-openai',
    geminiApiKey: '',
    geminiModel: 'gemini-4-hydrogen',
    localLlmConfig: DEFAULT_LOCAL_CONFIG,
    fetchFn: neverFetch,
  });

  assert.equal(jsonRes.routeUsed, 'zero-cloud-fast-path');
  assert.equal(jsonRes.escalatedFromLocal, false);
  assert.equal(fetchCalls, 0);
  assert.ok(jsonRes.ir.flatFields.some((f) => f.path === 'triage_id'));
});

test('localLlmClient retries on HTTP 422 and extracts unwrapped prose JSON, and empty {} JSON escalates', async () => {
  const seenPayloads: Array<Record<string, unknown>> = [];
  const contract = makeValidFlatContract({ endpointTitle: 'Retry422Contract' });

  const ir = await extractContractWithLocalLlm({
    config: DEFAULT_LOCAL_CONFIG,
    mode: 'json',
    textInput: '{"empty": }',
    fetchFn: async () => {
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: `Here is the contract you requested:\n${JSON.stringify(contract)}\nEnd of response.`,
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    },
  });
  assert.equal(ir.endpointTitle, 'Retry422Contract');

  const retryIr = await extractContractWithLocalLlm({
    config: DEFAULT_LOCAL_CONFIG,
    mode: 'prose',
    textInput: 'POST /v1/payments with amount integer',
    fetchFn: async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      seenPayloads.push(body);
      if (seenPayloads.length === 1) {
        return makeJsonResponse({ error: 'unprocessable response_format' }, 422);
      }
      return makeJsonResponse({
        choices: [{ message: { content: JSON.stringify(contract) } }],
      });
    },
  });
  assert.equal(seenPayloads.length, 2);
  assert.equal('response_format' in seenPayloads[1], false);
  assert.equal(retryIr.endpointTitle, 'Retry422Contract');

  const emptyObjOutcome = await routeAndExtractContract({
    mode: 'json',
    textInput: '{}',
    forceAi: false,
    providerMode: 'gemini',
    geminiApiKey: 'AIzaTestKey',
    geminiModel: 'gemini-4-hydrogen',
    localLlmConfig: DEFAULT_LOCAL_CONFIG,
    fetchFn: async () =>
      makeJsonResponse({
        candidates: [{ content: { parts: [{ text: JSON.stringify(contract) }] } }],
      }),
  });
  assert.equal(emptyObjOutcome.routeUsed, 'gemini-live');
  assert.equal(emptyObjOutcome.escalatedFromLocal, true);

  const errConn = await testLocalLlmConnection(DEFAULT_LOCAL_CONFIG, async () =>
    makeJsonResponse({ error: { message: 'unauthorized' } }, 401)
  );
  assert.equal(errConn.ok, false);
  assert.match(errConn.error ?? '', /401/);
});
