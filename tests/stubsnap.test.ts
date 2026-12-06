import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EXTRACTION_SYSTEM_PROMPT,
  FLAT_CONTRACT_RESPONSE_SCHEMA,
} from '../src/core/geminiClient.ts';
import {
  generateRustCode,
  generateTypeScript,
  generateZodCode,
} from '../src/core/generators/index.ts';
import {
  buildNormalizedIR,
  buildTreeFromFlatFields,
  updateFlatFieldInIR,
} from '../src/core/irBuilder.ts';
import {
  parseMessyCurlLocally,
  parseMessyJsonLocally,
  sanitizeMessyJson,
} from '../src/core/localParser.ts';
import { diagnoseInputMessiness } from '../src/core/messiness.ts';
import {
  buildFieldValidationLog,
  buildRuntimeZodSchema,
  runVerifiedMockSuite,
} from '../src/core/mockEngine.ts';
import {
  DEMO_PRESETS,
  SAMPLE_SCREENSHOT_CONTRACT,
} from '../src/core/presets.ts';

test('sanitizeMessyJson strips comments and trailing commas while keeping URLs intact', () => {
  const messy = `{
    // line comment
    "callback_url": "https://api.example.com//v1/hook",
    /* block
       comment */
    "items": [1, 2,],
  }`;
  const cleaned = sanitizeMessyJson(messy);
  const parsed = JSON.parse(cleaned) as { callback_url: string; items: number[] };
  assert.equal(parsed.callback_url, 'https://api.example.com//v1/hook');
  assert.deepEqual(parsed.items, [1, 2]);
});

test('parseMessyCurlLocally extracts method, params, redacts secrets, and parses JSON body', () => {
  const curl = `curl -X POST "https://api.payflow.dev/v1/charges/ch_9821a4/refunds?dry_run=false" \\
    -H "Authorization: Bearer sk_live_super_secret" \\
    -H "Content-Type: application/json" \\
    -d '{ "amount_cents": 1500, "currency": "USD", "customer": { "email": "ada@example.com" }, }'`;

  const flat = parseMessyCurlLocally(curl);
  assert.equal(flat.method, 'POST');
  assert.equal(flat.authType, 'bearer');
  assert.equal(flat.path, '/v1/charges/{chargeId}/refunds');

  const authHeader = flat.params.find((p) => p.name === 'Authorization');
  assert.ok(authHeader);
  assert.equal(authHeader.redacted, true);
  assert.equal(authHeader.example, '<REDACTED_SECRET>');

  const queryParam = flat.params.find((p) => p.name === 'dry_run');
  assert.ok(queryParam);
  assert.equal(queryParam.location, 'query');
  assert.equal(queryParam.type, 'boolean');

  const emailField = flat.fields.find((f) => f.path === 'customer.email');
  assert.ok(emailField);
  assert.equal(emailField.format, 'email');
});

test('parseMessyJsonLocally flags null fields and empty arrays with low confidence', () => {
  const raw = `{
    // noisy webhook sample
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "allergies": [],
    "notes": null,
  }`;
  const flat = parseMessyJsonLocally(raw);
  const allergies = flat.fields.find((f) => f.path === 'allergies[]');
  const notes = flat.fields.find((f) => f.path === 'notes');
  assert.ok(allergies);
  assert.equal(allergies.confidence, 'low');
  assert.ok(allergies.ambiguityNote.includes('Empty array'));

  assert.ok(notes);
  assert.equal(notes.nullable, true);
  assert.equal(notes.confidence, 'low');
});

test('buildTreeFromFlatFields reconstructs nested objects and arrays of objects', () => {
  const ir = buildNormalizedIR(SAMPLE_SCREENSHOT_CONTRACT, {
    sourceMode: 'screenshot',
    extractionEngine: 'demo-preset',
  });
  assert.ok(ir.requestSchema);
  assert.ok(ir.responseSchema);

  const lineItems = ir.requestSchema.children.find((c) => c.name === 'line_items');
  assert.ok(lineItems);
  assert.equal(lineItems.type, 'array');
  assert.ok(lineItems.itemSchema);
  assert.equal(lineItems.itemSchema.type, 'object');
  assert.ok(lineItems.itemSchema.children.some((c) => c.name === 'sku'));
  assert.ok(lineItems.itemSchema.children.some((c) => c.name === 'quantity'));

  const tracking = ir.responseSchema.children.find((c) => c.name === 'tracking');
  assert.ok(tracking);
  assert.equal(tracking.type, 'object');
  assert.ok(tracking.children.some((c) => c.name === 'tracking_url'));
});

test('deterministic generators emit valid TypeScript, Zod, and Rust from same IR', () => {
  const ir = buildNormalizedIR(SAMPLE_SCREENSHOT_CONTRACT, {
    sourceMode: 'screenshot',
    extractionEngine: 'demo-preset',
  });

  const tsCode = generateTypeScript(ir);
  assert.match(tsCode, /export interface CreateOrderFulfillmentRequest/);
  assert.match(tsCode, /export interface CreateOrderFulfillmentResponse/);
  assert.match(tsCode, /export async function createOrderFulfillment\(/);
  assert.match(tsCode, /tracking_url\?: string \| null;/);

  const zodCode = generateZodCode(ir);
  assert.match(zodCode, /import \{ z \} from 'zod';/);
  assert.match(zodCode, /z\.enum\(\["queued", "label_created", "in_transit", "delivered"\]\)/);
  assert.match(zodCode, /z\.string\(\)\.url\(\)\.nullable\(\)\.optional\(\)/);

  const rustCode = generateRustCode(ir);
  assert.match(rustCode, /use serde::\{Deserialize, Serialize\};/);
  assert.match(rustCode, /pub struct CreateOrderFulfillmentResponse/);
  assert.match(rustCode, /pub enum CreateOrderFulfillmentResponseStatus/);
  assert.match(rustCode, /pub tracking_url: Option<String>/);
});

test('runVerifiedMockSuite validates happy mocks and catches all adversarial edge cases via Zod', () => {
  const ir = buildNormalizedIR(SAMPLE_SCREENSHOT_CONTRACT, {
    sourceMode: 'screenshot',
    extractionEngine: 'demo-preset',
  });

  const resReport = runVerifiedMockSuite(ir, 'response');
  assert.equal(resReport.validExpectedCount, 3);
  assert.equal(resReport.validPassedCount, 3);
  assert.ok(resReport.edgeExpectedCount >= 4);
  assert.equal(resReport.edgeCaughtCount, resReport.edgeExpectedCount);
  assert.equal(resReport.allBehavedAsExpected, true);

  const reqReport = runVerifiedMockSuite(ir, 'request');
  assert.equal(reqReport.validPassedCount, reqReport.validExpectedCount);
  assert.equal(reqReport.edgeCaughtCount, reqReport.edgeExpectedCount);
  assert.equal(reqReport.allBehavedAsExpected, true);
});

test('updateFlatFieldInIR synchronously updates deterministic validator behavior', () => {
  const ir = buildNormalizedIR(SAMPLE_SCREENSHOT_CONTRACT, {
    sourceMode: 'screenshot',
    extractionEngine: 'demo-preset',
  });
  const notesIndex = ir.flatFields.findIndex(
    (f) => f.target === 'response' && f.path === 'carrier_notes'
  );
  assert.ok(notesIndex >= 0);

  const stricterIr = updateFlatFieldInIR(ir, notesIndex, {
    required: true,
    nullable: false,
  });
  assert.ok(stricterIr.responseSchema);
  const schema = buildRuntimeZodSchema(stricterIr.responseSchema);

  const report = runVerifiedMockSuite(stricterIr, 'response');
  const minimal = report.results.find((r) => r.category === 'valid-minimal');
  assert.ok(minimal);
  assert.equal(schema.safeParse(minimal.payload).success, true);
});

test('Gemini FLAT_CONTRACT_RESPONSE_SCHEMA stays shallow and free of unsupported JSON Schema keywords', () => {
  const serialized = JSON.stringify(FLAT_CONTRACT_RESPONSE_SCHEMA);
  assert.equal(serialized.includes('$schema'), false);
  assert.equal(serialized.includes('additionalProperties'), false);
  assert.equal(FLAT_CONTRACT_RESPONSE_SCHEMA.type, 'OBJECT');
  assert.ok(FLAT_CONTRACT_RESPONSE_SCHEMA.properties.fields.items.properties.path);
});

test('buildTreeFromFlatFields handles top-level array paths gracefully', () => {
  const tree = buildTreeFromFlatFields(
    [
      {
        path: '[].id',
        target: 'response',
        type: 'integer',
        required: true,
        nullable: false,
        format: 'none',
        enumValues: [],
        minValue: 1,
        maxValue: null,
        example: '10',
        description: '',
        confidence: 'high',
        ambiguityNote: '',
      },
    ],
    'ItemsResponse'
  );
  assert.ok(tree);
  assert.equal(tree.type, 'array');
  assert.ok(tree.itemSchema);
  assert.equal(tree.itemSchema.children[0].name, 'id');
});

test('all DEMO_PRESETS parse, compile to TS/Zod/Rust, and pass browser mock verification', () => {
  for (const preset of DEMO_PRESETS) {
    const flat =
      preset.mode === 'curl'
        ? parseMessyCurlLocally(preset.rawText ?? '')
        : preset.mode === 'json'
          ? parseMessyJsonLocally(preset.rawText ?? '')
          : preset.mode === 'prose'
            ? preset.proseContract
            : preset.screenshotContract;
    assert.ok(flat, `Preset ${preset.id} produced flat contract`);
    const ir = buildNormalizedIR(flat, {
      sourceMode: preset.mode,
      extractionEngine:
        preset.mode === 'screenshot' || preset.mode === 'prose'
          ? 'demo-preset'
          : 'local-deterministic',
    });
    assert.ok(generateTypeScript(ir).includes('export async function'));
    assert.ok(generateZodCode(ir).includes("import { z } from 'zod';"));
    assert.ok(generateRustCode(ir).includes('pub async fn'));

    const report = runVerifiedMockSuite(ir);
    assert.equal(
      report.allBehavedAsExpected,
      true,
      `Preset ${preset.id} mock suite behaved as expected`
    );
  }
});

test('diagnoseInputMessiness stamps spaghetti cURL, noisy JSON, and crumpled screenshots', () => {
  const curlDiag = diagnoseInputMessiness({
    mode: 'curl',
    text: DEMO_PRESETS[0].rawText ?? '',
    hasImage: false,
  });
  assert.equal(curlDiag.badge, 'Certified Spaghetti 🍝');
  assert.ok(curlDiag.signals.length > 0);

  const jsonDiag = diagnoseInputMessiness({
    mode: 'json',
    text: DEMO_PRESETS[1].rawText ?? '',
    hasImage: false,
  });
  assert.equal(jsonDiag.badge, 'Certified Spaghetti 🍝');

  const shotDiag = diagnoseInputMessiness({
    mode: 'screenshot',
    text: '',
    hasImage: true,
    isPresetImage: true,
  });
  assert.equal(shotDiag.badge, 'Crumpled Screenshot 📸');
});

test('Mock Vibe Fun Mode produces playful valid mocks and Chaos Mode produces stress tests', () => {
  const ir = buildNormalizedIR(SAMPLE_SCREENSHOT_CONTRACT, {
    sourceMode: 'screenshot',
    extractionEngine: 'demo-preset',
  });

  const funReport = runVerifiedMockSuite(ir, 'response', 'fun');
  assert.equal(funReport.vibe, 'fun');
  assert.equal(funReport.validPassedCount, funReport.validExpectedCount);
  assert.equal(funReport.allBehavedAsExpected, true);
  const funHappy = funReport.results.find((r) => r.category === 'valid-happy');
  assert.ok(funHappy);
  assert.equal(JSON.stringify(funHappy.payload).includes('OWL_POST_TURBO'), true);

  const chaosReport = runVerifiedMockSuite(ir, 'response', 'chaos');
  assert.equal(chaosReport.vibe, 'chaos');
  assert.ok(chaosReport.results.some((r) => r.category === 'chaos-empty-string'));
  assert.ok(chaosReport.results.some((r) => r.category === 'chaos-emoji-payload'));
  assert.ok(chaosReport.results.some((r) => r.category === 'chaos-null-flood'));
  assert.equal(chaosReport.allBehavedAsExpected, true);

  const reqChaos = runVerifiedMockSuite(ir, 'request', 'chaos');
  assert.ok(reqChaos.results.some((r) => r.category === 'chaos-huge-integer'));
  assert.equal(reqChaos.allBehavedAsExpected, true);
});

test('buildFieldValidationLog emits field-by-field pass checks and EXTRACTION_SYSTEM_PROMPT is exported', () => {
  assert.ok(EXTRACTION_SYSTEM_PROMPT.includes('responseSchema'));
  const ir = buildNormalizedIR(SAMPLE_SCREENSHOT_CONTRACT, {
    sourceMode: 'screenshot',
    extractionEngine: 'demo-preset',
  });
  const report = runVerifiedMockSuite(ir, 'response', 'normal');
  const log = buildFieldValidationLog(ir, report);
  assert.equal(log.length, ir.flatFields.length);
  assert.equal(log.every((entry) => entry.passed), true);
  assert.ok(log.some((entry) => entry.edgeCatchesOnField > 0));
});
