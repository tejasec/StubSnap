import assert from 'node:assert/strict';
import test from 'node:test';
import { buildNormalizedIR } from '../src/core/irBuilder.ts';
import { parseMessyCurlLocally, parseMessyJsonLocally } from '../src/core/localParser.ts';
import { buildRuntimeZodSchema, validatePayloadWithSchema } from '../src/core/mockEngine.ts';
import {
  DEMO_PRESETS,
  SAMPLE_PROSE_DELETE_CONTRACT,
  SAMPLE_SCREENSHOT_CONTRACT,
} from '../src/core/presets.ts';
import {
  analyzeToolPermissions,
  buildDefaultToolArgs,
  buildToolCallArgsSchema,
  executeSimulatedToolCall,
  validateToolCallArgs,
} from '../src/core/toolboxer.ts';
import type { FlatGeminiContractOutput, HttpMethod, NormalizedContractIR } from '../src/core/types.ts';

function makeCurlRefundIR(): NormalizedContractIR {
  const curlPreset = DEMO_PRESETS.find((p) => p.id === 'preset-curl-refund');
  assert.ok(curlPreset?.rawText);
  const flat = parseMessyCurlLocally(curlPreset.rawText);
  return buildNormalizedIR(flat, {
    sourceMode: 'curl',
    extractionEngine: 'local-deterministic',
  });
}

function makeDeleteProseIR(): NormalizedContractIR {
  return buildNormalizedIR(SAMPLE_PROSE_DELETE_CONTRACT, {
    sourceMode: 'prose',
    extractionEngine: 'demo-preset',
  });
}

function makeScreenshotPostIR(): NormalizedContractIR {
  return buildNormalizedIR(SAMPLE_SCREENSHOT_CONTRACT, {
    sourceMode: 'screenshot',
    extractionEngine: 'demo-preset',
  });
}

function makeSimpleMethodIR(method: HttpMethod, options?: { withAuth?: boolean }): NormalizedContractIR {
  const withAuth = options?.withAuth ?? false;
  const flat: FlatGeminiContractOutput = {
    endpointTitle:
      method === 'GET'
        ? 'GetCustomerInvoices'
        : method === 'PUT'
          ? 'ReplaceOrderSettings'
          : method === 'PATCH'
            ? 'PatchSubscriptionPlan'
            : 'CancelWorkspaceBilling',
    method,
    baseUrl: 'https://api.example.com',
    path: '/v1/accounts/{accountId}/billing',
    summary:
      method === 'GET'
        ? 'Reads current account billing status.'
        : 'Updates or cancels account billing state.',
    authType: withAuth ? 'api-key' : 'none',
    overallConfidence: 92,
    faithfulnessNotes: [],
    params: [
      {
        name: 'accountId',
        location: 'path',
        type: 'string',
        required: true,
        example: 'acc_101',
        description: 'Account identifier',
      },
      {
        name: 'dry_run',
        location: 'query',
        type: 'boolean',
        required: false,
        example: 'false',
        description: 'Dry-run flag',
      },
      ...(withAuth
        ? [
            {
              name: 'X-API-Key',
              location: 'header' as const,
              type: 'string' as const,
              required: true,
              example: '<REDACTED_API_KEY_1>',
              description: 'Secret API key',
              redacted: true,
            },
          ]
        : []),
    ],
    fields: [
      ...(method === 'GET'
        ? []
        : [
            {
              path: 'reason',
              target: 'request' as const,
              type: 'string' as const,
              required: true,
              nullable: false,
              format: 'none' as const,
              enumValues: [],
              minValue: null,
              maxValue: null,
              example: 'customer_request',
              description: 'Change reason',
              confidence: 'high' as const,
              ambiguityNote: '',
            },
          ]),
      {
        path: 'account_id',
        target: 'response',
        type: 'string',
        required: true,
        nullable: false,
        format: 'none',
        enumValues: [],
        minValue: null,
        maxValue: null,
        example: 'acc_101',
        description: 'Account ID',
        confidence: 'high',
        ambiguityNote: '',
      },
      {
        path: 'active',
        target: 'response',
        type: 'boolean',
        required: true,
        nullable: false,
        format: 'none',
        enumValues: [],
        minValue: null,
        maxValue: null,
        example: 'true',
        description: 'Active state',
        confidence: 'high',
        ambiguityNote: '',
      },
    ],
    errorResponses: [
      { status: 404, code: 'ACCOUNT_NOT_FOUND', message: 'Account does not exist' },
      { status: 422, code: 'INVALID_BILLING_STATE', message: 'Cannot apply billing update' },
    ],
  };
  return buildNormalizedIR(flat, {
    sourceMode: 'prose',
    extractionEngine: 'local-llm',
  });
}

test('analyzeToolPermissions classifies DELETE/POST/PUT/PATCH/GET risk levels, detects side-effect keywords, and flags redacted auth guards', () => {
  const deleteIr = makeDeleteProseIR();
  const deleteRisk = analyzeToolPermissions(deleteIr);
  assert.equal(deleteRisk.toolName, 'remove_workspace_member');
  assert.equal(deleteRisk.method, 'DELETE');
  assert.equal(deleteRisk.riskLevel, 'destructive');
  assert.equal(deleteRisk.requiresApproval, true);
  assert.equal(deleteRisk.badgeText, 'DESTRUCTIVE • DELETE');
  assert.ok(deleteRisk.reasons.some((r) => /delete|remove|revoke/i.test(r)));
  assert.ok(deleteRisk.authGuardNote);
  assert.match(deleteRisk.authGuardNote, /Authorization/);

  const refundIr = makeCurlRefundIR();
  const refundRisk = analyzeToolPermissions(refundIr);
  assert.equal(refundRisk.method, 'POST');
  assert.equal(refundRisk.riskLevel, 'mutating');
  assert.equal(refundRisk.requiresApproval, true);
  assert.equal(refundRisk.badgeText, 'SIDE EFFECT • POST');
  assert.ok(refundRisk.reasons.some((r) => /refund/i.test(r)));
  assert.ok(refundRisk.reasons.some((r) => /charge/i.test(r)));
  assert.ok(refundRisk.authGuardNote);
  assert.match(refundRisk.authGuardNote, /Authorization/);

  const putRisk = analyzeToolPermissions(makeSimpleMethodIR('PUT', { withAuth: true }));
  assert.equal(putRisk.riskLevel, 'mutating');
  assert.equal(putRisk.requiresApproval, true);
  assert.equal(putRisk.badgeText, 'SIDE EFFECT • PUT');
  assert.ok(putRisk.reasons.some((r) => /cancel/i.test(r)));
  assert.ok(putRisk.authGuardNote);
  assert.match(putRisk.authGuardNote, /X-API-Key/);

  const patchRisk = analyzeToolPermissions(makeSimpleMethodIR('PATCH'));
  assert.equal(patchRisk.riskLevel, 'mutating');
  assert.equal(patchRisk.requiresApproval, true);
  assert.equal(patchRisk.badgeText, 'SIDE EFFECT • PATCH');
  assert.equal(patchRisk.authGuardNote, null);

  const getRisk = analyzeToolPermissions(makeSimpleMethodIR('GET'));
  assert.equal(getRisk.toolName, 'get_customer_invoices');
  assert.equal(getRisk.method, 'GET');
  assert.equal(getRisk.riskLevel, 'safe');
  assert.equal(getRisk.requiresApproval, false);
  assert.equal(getRisk.badgeText, 'READ-ONLY • GET');
  assert.equal(getRisk.authGuardNote, null);
});

test('buildDefaultToolArgs produces valid args passing validateToolCallArgs across all DEMO_PRESETS, vibes, and collisions while excluding secrets', () => {
  for (const preset of DEMO_PRESETS) {
    const flat =
      preset.mode === 'curl'
        ? parseMessyCurlLocally(preset.rawText ?? '')
        : preset.mode === 'json'
          ? parseMessyJsonLocally(preset.rawText ?? '')
          : preset.mode === 'prose'
            ? preset.proseContract
            : preset.screenshotContract;
    assert.ok(flat);
    const ir = buildNormalizedIR(flat, {
      sourceMode: preset.mode,
      extractionEngine:
        preset.mode === 'screenshot' || preset.mode === 'prose'
          ? 'demo-preset'
          : 'local-deterministic',
    });

    const schema = buildToolCallArgsSchema(ir);
    for (const vibe of ['normal', 'fun', 'chaos'] as const) {
      const args = buildDefaultToolArgs(ir, vibe);
      assert.equal('Authorization' in args, false);
      assert.equal(JSON.stringify(args).includes('<REDACTED'), false);
      assert.equal(JSON.stringify(args).includes('sk_live_'), false);

      const validation = validateToolCallArgs(ir, args);
      assert.equal(validation.valid, true, `Expected valid args for ${preset.id} (${vibe}): ${JSON.stringify(validation.issues)}`);
      assert.deepEqual(validation.issues, []);
      assert.equal(schema.safeParse(args).success, true);
    }
  }

  // Param-vs-body collision nests body cleanly under `body`
  const collisionFlat: FlatGeminiContractOutput = {
    endpointTitle: 'UpdateWidget',
    method: 'PUT',
    baseUrl: 'https://api.example.com',
    path: '/v1/widgets/{id}',
    summary: 'Updates widget.',
    authType: 'none',
    overallConfidence: 90,
    faithfulnessNotes: [],
    params: [
      {
        name: 'id',
        location: 'path',
        type: 'string',
        required: true,
        example: 'w_99',
        description: 'Path ID',
      },
    ],
    fields: [
      {
        path: 'id',
        target: 'request',
        type: 'integer',
        required: true,
        nullable: false,
        format: 'none',
        enumValues: [],
        minValue: 1,
        maxValue: 500,
        example: '42',
        description: 'Numeric body ID',
        confidence: 'high',
        ambiguityNote: '',
      },
      {
        path: 'mode',
        target: 'request',
        type: 'enum',
        required: true,
        nullable: false,
        format: 'none',
        enumValues: ['fast', 'accurate'],
        minValue: null,
        maxValue: null,
        example: 'fast',
        description: 'Mode',
        confidence: 'high',
        ambiguityNote: '',
      },
    ],
    errorResponses: [],
  };
  const collisionIr = buildNormalizedIR(collisionFlat, {
    sourceMode: 'prose',
    extractionEngine: 'local-llm',
  });
  const collisionArgs = buildDefaultToolArgs(collisionIr);
  assert.equal(collisionArgs.id, 'w_99');
  assert.deepEqual(collisionArgs.body, { id: 42, mode: 'fast' });
  assert.equal(validateToolCallArgs(collisionIr, collisionArgs).valid, true);

  // Secret injection is rejected by strict args schema
  const deleteIr = makeDeleteProseIR();
  const deleteDefaults = buildDefaultToolArgs(deleteIr);
  const withInjectedAuth = validateToolCallArgs(deleteIr, {
    ...deleteDefaults,
    Authorization: 'Bearer sk_live_should_be_rejected',
  });
  assert.equal(withInjectedAuth.valid, false);
  assert.ok(withInjectedAuth.issues.length > 0);
});

test('executeSimulatedToolCall gates DELETE/POST/PUT/PATCH until approved: true, executes GET immediately, and validates mock response + error scenarios', () => {
  // 1. DELETE with approved: false -> awaiting-approval, NO payload emitted
  const deleteIr = makeDeleteProseIR();
  const deleteArgsJson = JSON.stringify(buildDefaultToolArgs(deleteIr));

  const gatedDelete = executeSimulatedToolCall(deleteIr, deleteArgsJson, { approved: false });
  assert.equal(gatedDelete.status, 'awaiting-approval');
  assert.equal(gatedDelete.toolName, 'remove_workspace_member');
  assert.equal(gatedDelete.assessment.riskLevel, 'destructive');
  assert.equal(gatedDelete.responsePayload, null);
  assert.equal(gatedDelete.responseStatus, null);
  assert.equal(gatedDelete.responseValid, false);
  assert.deepEqual(gatedDelete.validationIssues, []);
  assert.equal(gatedDelete.steps.find((s) => s.step === 'schema-validation')?.status, 'passed');
  assert.equal(gatedDelete.steps.find((s) => s.step === 'permission-gate')?.status, 'pending');
  assert.equal(gatedDelete.steps.find((s) => s.step === 'mock-execution')?.status, 'skipped');

  // Also defaults to awaiting-approval when options omitted
  const gatedDeleteDefault = executeSimulatedToolCall(deleteIr, deleteArgsJson);
  assert.equal(gatedDeleteDefault.status, 'awaiting-approval');
  assert.equal(gatedDeleteDefault.responsePayload, null);
  assert.equal(gatedDeleteDefault.responseStatus, null);

  // 2. DELETE with approved: true -> executed with Zod-validated responsePayload
  const execDelete = executeSimulatedToolCall(deleteIr, deleteArgsJson, { approved: true });
  assert.equal(execDelete.status, 'executed');
  assert.equal(execDelete.responseStatus, 200);
  assert.equal(execDelete.responseValid, true);
  assert.ok(execDelete.responsePayload && typeof execDelete.responsePayload === 'object');
  assert.ok(deleteIr.responseSchema);
  assert.equal(
    validatePayloadWithSchema(
      buildRuntimeZodSchema(deleteIr.responseSchema, false),
      execDelete.responsePayload
    ).valid,
    true
  );
  assert.equal(execDelete.steps.find((s) => s.step === 'permission-gate')?.status, 'passed');
  assert.equal(execDelete.steps.find((s) => s.step === 'mock-execution')?.status, 'passed');

  // 3. POST with approved: false -> awaiting-approval; approved: true -> executed + 422 error scenario
  const postIr = makeScreenshotPostIR();
  const postArgsJson = JSON.stringify(buildDefaultToolArgs(postIr));

  const gatedPost = executeSimulatedToolCall(postIr, postArgsJson, { approved: false });
  assert.equal(gatedPost.status, 'awaiting-approval');
  assert.equal(gatedPost.assessment.riskLevel, 'mutating');
  assert.equal(gatedPost.responsePayload, null);
  assert.equal(gatedPost.responseStatus, null);

  const execPost = executeSimulatedToolCall(postIr, postArgsJson, { approved: true });
  assert.equal(execPost.status, 'executed');
  assert.equal(execPost.responseStatus, 201);
  assert.equal(execPost.responseValid, true);
  assert.ok(postIr.responseSchema);
  assert.equal(
    validatePayloadWithSchema(
      buildRuntimeZodSchema(postIr.responseSchema, false),
      execPost.responsePayload
    ).valid,
    true
  );

  const err422Post = executeSimulatedToolCall(postIr, postArgsJson, {
    approved: true,
    responseMode: 422,
  });
  assert.equal(err422Post.status, 'executed');
  assert.equal(err422Post.responseStatus, 422);
  assert.equal(err422Post.responseValid, true);
  assert.deepEqual(err422Post.responsePayload, {
    status: 422,
    code: 'INSUFFICIENT_INVENTORY',
    message: 'Warehouse lacks requested SKU quantity',
  });

  // 4. PUT and PATCH also gate when not approved
  for (const method of ['PUT', 'PATCH'] as const) {
    const ir = makeSimpleMethodIR(method);
    const argsJson = JSON.stringify(buildDefaultToolArgs(ir));
    const gated = executeSimulatedToolCall(ir, argsJson, { approved: false });
    assert.equal(gated.status, 'awaiting-approval');
    assert.equal(gated.responsePayload, null);
    assert.equal(gated.responseStatus, null);

    const executed = executeSimulatedToolCall(ir, argsJson, { approved: true });
    assert.equal(executed.status, 'executed');
    assert.equal(executed.responseStatus, 200);
    assert.equal(executed.responseValid, true);
  }

  // 5. GET executes immediately without approval
  const getIr = makeSimpleMethodIR('GET');
  const getArgsJson = JSON.stringify(buildDefaultToolArgs(getIr));
  const execGet = executeSimulatedToolCall(getIr, getArgsJson);
  assert.equal(execGet.status, 'executed');
  assert.equal(execGet.assessment.riskLevel, 'safe');
  assert.equal(execGet.responseStatus, 200);
  assert.equal(execGet.responseValid, true);
  assert.ok(execGet.responsePayload);
});

test('executeSimulatedToolCall fails invalid JSON and malformed arg types at schema-validation prior to permission dispatch', () => {
  const deleteIr = makeDeleteProseIR();
  const postIr = makeScreenshotPostIR();

  // 1. Invalid JSON syntax fails prior to permission dispatch (even on DELETE / approved: true)
  const badJsonTrace = executeSimulatedToolCall(deleteIr, '{ "workspaceId": "ws_1", ', {
    approved: true,
  });
  assert.equal(badJsonTrace.status, 'validation-failed');
  assert.equal(badJsonTrace.parsedArgs, null);
  assert.equal(badJsonTrace.responseStatus, null);
  assert.equal(badJsonTrace.responsePayload, null);
  assert.equal(badJsonTrace.responseValid, false);
  assert.equal(badJsonTrace.validationIssues.length, 1);
  assert.equal(badJsonTrace.validationIssues[0].code, 'invalid_json');
  assert.match(badJsonTrace.validationIssues[0].message, /json/i);
  assert.equal(badJsonTrace.steps.find((s) => s.step === 'schema-validation')?.status, 'blocked');
  assert.equal(badJsonTrace.steps.find((s) => s.step === 'permission-gate')?.status, 'skipped');
  assert.equal(badJsonTrace.steps.find((s) => s.step === 'mock-execution')?.status, 'skipped');

  // 2. Valid JSON non-object fails at schema validation
  const arrayJsonTrace = executeSimulatedToolCall(postIr, '["not", "an", "object"]');
  assert.equal(arrayJsonTrace.status, 'validation-failed');
  assert.equal(arrayJsonTrace.parsedArgs, null);
  assert.equal(arrayJsonTrace.responsePayload, null);
  assert.equal(arrayJsonTrace.steps.find((s) => s.step === 'schema-validation')?.status, 'blocked');
  assert.equal(arrayJsonTrace.steps.find((s) => s.step === 'permission-gate')?.status, 'skipped');

  // 3. Malformed field types & missing required fields report field-level Zod issues prior to permission gate
  const badArgs = {
    // missing orderId & warehouse_id
    priority: 'teleport', // invalid enum
    notify_customer: 'yes', // wrong type (string instead of boolean)
    line_items: [{ sku: 'SKU-1', quantity: 'two' }], // wrong nested type
  };
  const malformedTrace = executeSimulatedToolCall(postIr, JSON.stringify(badArgs), {
    approved: false,
  });
  assert.equal(malformedTrace.status, 'validation-failed');
  assert.deepEqual(malformedTrace.parsedArgs, badArgs);
  assert.equal(malformedTrace.responseStatus, null);
  assert.equal(malformedTrace.responsePayload, null);
  assert.equal(malformedTrace.responseValid, false);
  const paths = malformedTrace.validationIssues.map((i) => i.path);
  assert.ok(paths.includes('orderId'));
  assert.ok(paths.includes('warehouse_id'));
  assert.ok(paths.includes('priority'));
  assert.ok(paths.includes('notify_customer'));
  assert.ok(paths.includes('line_items.0.quantity'));
  assert.equal(malformedTrace.steps.find((s) => s.step === 'schema-validation')?.status, 'blocked');
  assert.equal(malformedTrace.steps.find((s) => s.step === 'permission-gate')?.status, 'skipped');
});

test('handles root-array request bodies, no-arg GET, null responseSchema, fun vibe, and unlisted error status simulation', () => {
  // 1. Root-array request body + null responseSchema
  const batchFlat: FlatGeminiContractOutput = {
    endpointTitle: 'PatchBatchItems',
    method: 'PATCH',
    baseUrl: 'https://api.example.com',
    path: '/v1/items/batch',
    summary: 'Updates items in batch.',
    authType: 'bearer',
    overallConfidence: 88,
    faithfulnessNotes: [],
    params: [
      {
        name: 'Proxy-Authorization',
        location: 'header',
        type: 'string',
        required: true,
        example: 'Basic abc',
        description: 'Proxy auth',
        redacted: false,
      },
    ],
    fields: [
      {
        path: '[].sku',
        target: 'request',
        type: 'string',
        required: true,
        nullable: false,
        format: 'none',
        enumValues: [],
        minValue: null,
        maxValue: null,
        example: 'SKU-42',
        description: 'Item SKU',
        confidence: 'high',
        ambiguityNote: '',
      },
    ],
    errorResponses: [],
  };
  const batchIr = buildNormalizedIR(batchFlat, {
    sourceMode: 'prose',
    extractionEngine: 'local-llm',
  });

  const batchRisk = analyzeToolPermissions(batchIr);
  assert.equal(batchRisk.riskLevel, 'mutating');
  assert.ok(batchRisk.authGuardNote);
  assert.match(batchRisk.authGuardNote, /Proxy-Authorization/);

  const batchArgs = buildDefaultToolArgs(batchIr, 'fun');
  assert.equal('Proxy-Authorization' in batchArgs, false);
  assert.equal(Array.isArray(batchArgs.body), true);
  assert.equal(validateToolCallArgs(batchIr, batchArgs).valid, true);

  const execBatch = executeSimulatedToolCall(batchIr, JSON.stringify(batchArgs), {
    approved: true,
    vibe: 'fun',
  });
  assert.equal(execBatch.status, 'executed');
  assert.equal(execBatch.responseStatus, 200);
  assert.equal(execBatch.responseValid, true);
  assert.ok(execBatch.responsePayload);

  // Unlisted synthetic error status simulation (503)
  const err503 = executeSimulatedToolCall(batchIr, JSON.stringify(batchArgs), {
    approved: true,
    responseMode: 503,
  });
  assert.equal(err503.status, 'executed');
  assert.equal(err503.responseStatus, 503);
  assert.equal(err503.responseValid, true);
  assert.deepEqual(err503.responsePayload, {
    status: 503,
    code: 'HTTP_503',
    message: 'Simulated HTTP 503 error response for patch_batch_items.',
  });

  // 2. No-arg GET from raw JSON executes immediately with {}
  const jsonIr = buildNormalizedIR(parseMessyJsonLocally('{"ok": true, "count": 3}'), {
    sourceMode: 'json',
    extractionEngine: 'local-deterministic',
  });
  const jsonArgs = buildDefaultToolArgs(jsonIr);
  assert.deepEqual(jsonArgs, {});
  const execJson = executeSimulatedToolCall(jsonIr, '{}');
  assert.equal(execJson.status, 'executed');
  assert.equal(execJson.responseStatus, 200);
  assert.deepEqual(execJson.responsePayload, { ok: true, count: 3 });
  assert.equal(execJson.responseValid, true);
});

