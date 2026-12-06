import type { FlatGeminiContractOutput, InputMode } from './types.ts';

export interface DemoPreset {
  id: string;
  label: string;
  badge: string;
  mode: InputMode;
  description: string;
  rawText?: string;
  screenshotContract?: FlatGeminiContractOutput;
  proseContract?: FlatGeminiContractOutput;
}

export const SAMPLE_SCREENSHOT_CONTRACT: FlatGeminiContractOutput = {
  endpointTitle: 'CreateOrderFulfillment',
  method: 'POST',
  baseUrl: 'https://api.acme-commerce.io',
  path: '/v2/orders/{orderId}/fulfillments',
  summary:
    'Creates a warehouse fulfillment shipment for an existing order and dispatches tracking notifications.',
  authType: 'bearer',
  overallConfidence: 91,
  faithfulnessNotes: [
    'Extracted from visual API documentation table: endpoint badge, path parameter, request schema, 201 Created response, and 422 error.',
    'Note: "carrier_notes" appeared with a nullable badge in the doc screenshot; "tracking_url" was listed as conditional on carrier assignment.',
  ],
  params: [
    {
      name: 'orderId',
      location: 'path',
      type: 'string',
      required: true,
      example: 'ord_01J9XK2M8P',
      description: 'Unique order identifier from the URL path.',
    },
    {
      name: 'idempotency_key',
      location: 'header',
      type: 'string',
      required: false,
      example: '550e8400-e29b-41d4-a716-446655440000',
      description: 'Optional UUID to prevent duplicate fulfillment creation.',
    },
  ],
  fields: [
    {
      path: 'warehouse_id',
      target: 'request',
      type: 'string',
      required: true,
      nullable: false,
      format: 'none',
      enumValues: [],
      minValue: null,
      maxValue: null,
      example: 'wh_us_east_02',
      description: 'Originating fulfillment warehouse code.',
      confidence: 'high',
      ambiguityNote: '',
    },
    {
      path: 'priority',
      target: 'request',
      type: 'enum',
      required: true,
      nullable: false,
      format: 'none',
      enumValues: ['standard', 'express', 'overnight'],
      minValue: null,
      maxValue: null,
      example: 'express',
      description: 'Shipping speed tier.',
      confidence: 'high',
      ambiguityNote: '',
    },
    {
      path: 'notify_customer',
      target: 'request',
      type: 'boolean',
      required: false,
      nullable: false,
      format: 'none',
      enumValues: [],
      minValue: null,
      maxValue: null,
      example: 'true',
      description: 'Whether to send webhook & email tracking updates.',
      confidence: 'high',
      ambiguityNote: '',
    },
    {
      path: 'line_items[].sku',
      target: 'request',
      type: 'string',
      required: true,
      nullable: false,
      format: 'none',
      enumValues: [],
      minValue: null,
      maxValue: null,
      example: 'SKU-MECH-KB-88',
      description: 'Product SKU being fulfilled.',
      confidence: 'high',
      ambiguityNote: '',
    },
    {
      path: 'line_items[].quantity',
      target: 'request',
      type: 'integer',
      required: true,
      nullable: false,
      format: 'none',
      enumValues: [],
      minValue: 1,
      maxValue: 500,
      example: '2',
      description: 'Units packed in this shipment (1..500).',
      confidence: 'high',
      ambiguityNote: '',
    },
    {
      path: 'fulfillment_id',
      target: 'response',
      type: 'string',
      required: true,
      nullable: false,
      format: 'uuid',
      enumValues: [],
      minValue: null,
      maxValue: null,
      example: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d',
      description: 'Server-generated fulfillment UUID.',
      confidence: 'high',
      ambiguityNote: '',
    },
    {
      path: 'status',
      target: 'response',
      type: 'enum',
      required: true,
      nullable: false,
      format: 'none',
      enumValues: ['queued', 'label_created', 'in_transit', 'delivered'],
      minValue: null,
      maxValue: null,
      example: 'label_created',
      description: 'Current fulfillment lifecycle status.',
      confidence: 'high',
      ambiguityNote: '',
    },
    {
      path: 'tracking.carrier',
      target: 'response',
      type: 'string',
      required: true,
      nullable: false,
      format: 'none',
      enumValues: [],
      minValue: null,
      maxValue: null,
      example: 'DHL_EXPRESS',
      description: 'Assigned logistics carrier.',
      confidence: 'high',
      ambiguityNote: '',
    },
    {
      path: 'tracking.tracking_url',
      target: 'response',
      type: 'string',
      required: false,
      nullable: true,
      format: 'uri',
      enumValues: [],
      minValue: null,
      maxValue: null,
      example: 'https://track.acme-commerce.io/dhl/994810',
      description: 'Public tracking link once carrier confirms pickup.',
      confidence: 'medium',
      ambiguityNote: 'Screenshot marks tracking_url as "conditional" — modeled as optional & nullable.',
    },
    {
      path: 'carrier_notes',
      target: 'response',
      type: 'string',
      required: false,
      nullable: true,
      format: 'none',
      enumValues: [],
      minValue: null,
      maxValue: null,
      example: 'Leave at security desk',
      description: 'Optional delivery instructions.',
      confidence: 'medium',
      ambiguityNote: 'Doc table lists "string | null" without max length.',
    },
    {
      path: 'items[].sku',
      target: 'response',
      type: 'string',
      required: true,
      nullable: false,
      format: 'none',
      enumValues: [],
      minValue: null,
      maxValue: null,
      example: 'SKU-MECH-KB-88',
      description: 'Confirmed fulfilled SKU.',
      confidence: 'high',
      ambiguityNote: '',
    },
    {
      path: 'items[].quantity',
      target: 'response',
      type: 'integer',
      required: true,
      nullable: false,
      format: 'none',
      enumValues: [],
      minValue: 1,
      maxValue: null,
      example: '2',
      description: 'Confirmed fulfilled unit count.',
      confidence: 'high',
      ambiguityNote: '',
    },
    {
      path: 'created_at',
      target: 'response',
      type: 'string',
      required: true,
      nullable: false,
      format: 'date-time',
      enumValues: [],
      minValue: null,
      maxValue: null,
      example: '2026-12-05T11:20:00Z',
      description: 'ISO-8601 creation timestamp.',
      confidence: 'high',
      ambiguityNote: '',
    },
  ],
  errorResponses: [
    { status: 404, code: 'ORDER_NOT_FOUND', message: 'No order matches orderId' },
    { status: 422, code: 'INSUFFICIENT_INVENTORY', message: 'Warehouse lacks requested SKU quantity' },
  ],
};

export const SAMPLE_PROSE_DELETE_CONTRACT: FlatGeminiContractOutput = {
  endpointTitle: 'RemoveWorkspaceMember',
  method: 'DELETE',
  baseUrl: 'https://api.teamgrid.dev',
  path: '/v1/workspaces/{workspaceId}/members/{memberId}',
  summary:
    'Revokes a workspace member seat, optionally reassigns owned assets, and returns revocation audit details.',
  authType: 'bearer',
  overallConfidence: 88,
  faithfulnessNotes: [
    'Extracted from unstructured Slack thread and Markdown API table.',
    'Note: "cleanup_summary" is nullable when the removed member owned no workspace assets.',
  ],
  params: [
    {
      name: 'workspaceId',
      location: 'path',
      type: 'string',
      required: true,
      example: 'ws_9481prod',
      description: 'Unique workspace identifier from the URL path.',
    },
    {
      name: 'memberId',
      location: 'path',
      type: 'string',
      required: true,
      example: 'usr_3029maya',
      description: 'Workspace member identifier to revoke.',
    },
    {
      name: 'reassign_to',
      location: 'query',
      type: 'string',
      required: false,
      example: 'usr_1001admin',
      description: 'Optional teammate ID to inherit owned projects.',
    },
    {
      name: 'Authorization',
      location: 'header',
      type: 'string',
      required: true,
      example: '<REDACTED_SECRET>',
      description: 'Admin Bearer credential automatically redacted before export or LLM calls.',
      redacted: true,
    },
  ],
  fields: [
    {
      path: 'deleted',
      target: 'response',
      type: 'boolean',
      required: true,
      nullable: false,
      format: 'none',
      enumValues: [],
      minValue: null,
      maxValue: null,
      example: 'true',
      description: 'True once the member seat has been revoked.',
      confidence: 'high',
      ambiguityNote: '',
    },
    {
      path: 'workspace_id',
      target: 'response',
      type: 'string',
      required: true,
      nullable: false,
      format: 'none',
      enumValues: [],
      minValue: null,
      maxValue: null,
      example: 'ws_9481prod',
      description: 'Target workspace identifier.',
      confidence: 'high',
      ambiguityNote: '',
    },
    {
      path: 'member_id',
      target: 'response',
      type: 'string',
      required: true,
      nullable: false,
      format: 'none',
      enumValues: [],
      minValue: null,
      maxValue: null,
      example: 'usr_3029maya',
      description: 'Removed member identifier.',
      confidence: 'high',
      ambiguityNote: '',
    },
    {
      path: 'status',
      target: 'response',
      type: 'enum',
      required: true,
      nullable: false,
      format: 'none',
      enumValues: ['revoked', 'pending_cleanup'],
      minValue: null,
      maxValue: null,
      example: 'revoked',
      description: 'Current member removal lifecycle state.',
      confidence: 'high',
      ambiguityNote: '',
    },
    {
      path: 'revoked_at',
      target: 'response',
      type: 'string',
      required: true,
      nullable: false,
      format: 'date-time',
      enumValues: [],
      minValue: null,
      maxValue: null,
      example: '2026-12-06T09:15:00Z',
      description: 'ISO-8601 UTC revocation timestamp.',
      confidence: 'high',
      ambiguityNote: '',
    },
    {
      path: 'cleanup_summary',
      target: 'response',
      type: 'string',
      required: false,
      nullable: true,
      format: 'none',
      enumValues: [],
      minValue: null,
      maxValue: null,
      example: 'Reassigned 4 boards to usr_1001admin',
      description: 'Summary of reassigned workspace resources.',
      confidence: 'medium',
      ambiguityNote: 'Doc table marks cleanup_summary as string | null when no assets exist.',
    },
  ],
  errorResponses: [
    { status: 403, code: 'INSUFFICIENT_ROLE', message: 'Only workspace owners can remove members' },
    { status: 404, code: 'MEMBER_NOT_FOUND', message: 'Workspace member does not exist' },
  ],
};

export const DEMO_PRESETS: DemoPreset[] = [
  {
    id: 'preset-curl-refund',
    label: 'Messy Payment Refund cURL',
    badge: 'cURL',
    mode: 'curl',
    description:
      'Multiline cURL with Bearer secret (auto-redacted), query params, nested customer/line items, and trailing comma.',
    rawText: `curl -X POST "https://api.payflow.dev/v1/charges/ch_9821a4/refunds?dry_run=false&notify=true" \\
  -H "Authorization: Bearer sk_live_9918273645_SECRET_DO_NOT_LEAK" \\
  -H "Content-Type: application/json" \\
  -H "X-Idempotency-Key: 550e8400-e29b-41d4-a716-446655440000" \\
  -d '{
    // Partial refund request copied from Slack
    "amount_cents": 2450,
    "currency": "USD",
    "reason": "requested_by_customer",
    "customer": {
      "email": "maya.lin@example.org",
      "vip_tier": true
    },
    "line_items": [
      { "sku": "PRO-ANNUAL", "quantity": 1, "refundable": true },
    ],
    "metadata_note": null,
  }'`,
  },
  {
    id: 'preset-json-triage',
    label: 'Clinical Triage JSON (Noisy)',
    badge: 'JSON',
    mode: 'json',
    description:
      'Raw healthcare triage payload with inline // comments, trailing commas, null fields, empty array, and enum status.',
    rawText: `{
  // Copied from staging hospital webhook logs
  "triage_id": "7f9c24aa-6c8e-4e8d-9b30-1a2b3c4d5e6f",
  "severity": "urgent",
  "patient": {
    "age_years": 64,
    "contact_email": "caregiver.alerts@clinic.org",
    "oxygen_saturation_pct": 93.5
  },
  "vitals": [
    { "code": "HR", "value": 108, "unit": "bpm" },
    { "code": "BP_SYS", "value": 146, "unit": "mmHg", "flag": "elevated" }
  ],
  "allergies": [], // Empty in this sample -> triggers ambiguity badge!
  "discharge_notes": null, // Null in sample -> low confidence warning
  "recorded_at": "2026-12-05T09:42:10Z",
}`,
  },
  {
    id: 'preset-screenshot-fulfillment',
    label: 'API Doc Screenshot (Fulfillments)',
    badge: 'Screenshot',
    mode: 'screenshot',
    description:
      'Synthetic API documentation screenshot (rendered PNG) ready for visual Gemini extraction or instant demo verification.',
    screenshotContract: SAMPLE_SCREENSHOT_CONTRACT,
  },
  {
    id: 'preset-prose-delete',
    label: 'Slack / Docs Delete Member',
    badge: 'Prose / Docs',
    mode: 'prose',
    description:
      'Messy Slack thread + Markdown table for a destructive DELETE endpoint with an embedded Bearer token and offline fallback contract.',
    rawText: `Slack note from @platform-eng:
"Hey! To revoke workspace access immediately, call DELETE https://api.teamgrid.dev/v1/workspaces/{workspaceId}/members/{memberId}?reassign_to=usr_1001admin
Pass Authorization: Bearer sk_live_teamgrid_99481209_DO_NOT_SHARE in headers (admin scope required)."

| Response Field | Type | Required | Notes |
| --- | --- | --- | --- |
| \`deleted\` | boolean | required | True once member access is revoked |
| \`workspace_id\` | string | required | Target workspace ID |
| \`member_id\` | string | required | Removed member ID |
| \`status\` | enum (\`revoked\`, \`pending_cleanup\`) | required | Lifecycle state |
| \`revoked_at\` | date-time | required | ISO-8601 UTC timestamp |
| \`cleanup_summary\` | string \\| null | optional | Nullable if member owned zero assets |

Errors: 403 INSUFFICIENT_ROLE, 404 MEMBER_NOT_FOUND`,
    proseContract: SAMPLE_PROSE_DELETE_CONTRACT,
  },
];

/**
 * Generates a realistic PNG Data URL of an API documentation page right in the browser
 * so judges can test Screenshot-to-Schema immediately without needing an external file.
 */
export function renderSampleDocScreenshotDataUrl(): string {
  const canvas = document.createElement('canvas');
  canvas.width = 1120;
  canvas.height = 760;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Background
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Top docs navbar
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, 0, canvas.width, 58);
  ctx.fillStyle = '#38bdf8';
  ctx.font = 'bold 20px monospace';
  ctx.fillText('ACME COMMERCE API DOCS  v2.4', 32, 36);

  // Endpoint banner
  ctx.fillStyle = '#10b981';
  ctx.fillRect(32, 86, 76, 30);
  ctx.fillStyle = '#052e16';
  ctx.font = 'bold 15px monospace';
  ctx.fillText('POST', 50, 106);

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 22px monospace';
  ctx.fillText('/v2/orders/{orderId}/fulfillments', 124, 108);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '15px sans-serif';
  ctx.fillText(
    'Auth: Bearer Token   |   Header: idempotency_key (optional UUID)   |   Base: https://api.acme-commerce.io',
    32,
    144
  );

  // Left Card: Request Body
  ctx.fillStyle = '#111827';
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.fillRect(32, 174, 512, 420);
  ctx.strokeRect(32, 174, 512, 420);

  ctx.fillStyle = '#38bdf8';
  ctx.font = 'bold 16px monospace';
  ctx.fillText('REQUEST BODY (application/json)', 52, 206);

  const reqRows = [
    ['warehouse_id', 'string', 'REQUIRED', 'e.g. wh_us_east_02'],
    ['priority', 'enum', 'REQUIRED', 'standard | express | overnight'],
    ['notify_customer', 'boolean', 'optional', 'default: true'],
    ['line_items[].sku', 'string', 'REQUIRED', 'Product SKU code'],
    ['line_items[].quantity', 'integer', 'REQUIRED', 'min: 1, max: 500'],
  ];

  let y = 246;
  for (const [name, ty, req, note] of reqRows) {
    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 14px monospace';
    ctx.fillText(name, 52, y);

    ctx.fillStyle = '#a78bfa';
    ctx.font = '13px monospace';
    ctx.fillText(ty, 255, y);

    ctx.fillStyle = req === 'REQUIRED' ? '#f87171' : '#94a3b8';
    ctx.fillText(req, 335, y);

    ctx.fillStyle = '#64748b';
    ctx.font = '12px sans-serif';
    ctx.fillText(note, 52, y + 18);

    ctx.strokeStyle = '#1e293b';
    ctx.beginPath();
    ctx.moveTo(52, y + 28);
    ctx.lineTo(520, y + 28);
    ctx.stroke();
    y += 58;
  }

  // Right Card: 201 Response
  ctx.fillStyle = '#111827';
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.fillRect(576, 174, 512, 420);
  ctx.strokeRect(576, 174, 512, 420);

  ctx.fillStyle = '#34d399';
  ctx.font = 'bold 16px monospace';
  ctx.fillText('201 CREATED RESPONSE', 596, 206);

  const resRows = [
    ['fulfillment_id', 'uuid', 'REQUIRED', 'Generated shipment ID'],
    ['status', 'enum', 'REQUIRED', 'queued | label_created | in_transit | delivered'],
    ['tracking.carrier', 'string', 'REQUIRED', 'Carrier identifier'],
    ['tracking.tracking_url', 'uri | null', 'conditional', 'Present after pickup'],
    ['carrier_notes', 'string | null', 'optional', 'Delivery instructions'],
    ['items[].sku / quantity', 'array', 'REQUIRED', 'Confirmed line items'],
    ['created_at', 'date-time', 'REQUIRED', 'ISO-8601 UTC timestamp'],
  ];

  y = 246;
  for (const [name, ty, req, note] of resRows) {
    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 13px monospace';
    ctx.fillText(name, 596, y);

    ctx.fillStyle = '#34d399';
    ctx.font = '12px monospace';
    ctx.fillText(ty, 795, y);

    ctx.fillStyle = req === 'REQUIRED' ? '#f87171' : '#fbbf24';
    ctx.fillText(req, 895, y);

    ctx.fillStyle = '#64748b';
    ctx.font = '11px sans-serif';
    ctx.fillText(note, 596, y + 16);

    y += 48;
  }

  // Footer: Errors
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(32, 622, 1056, 102);
  ctx.fillStyle = '#fb7185';
  ctx.font = 'bold 15px monospace';
  ctx.fillText('ERROR RESPONSES', 52, 652);
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '14px monospace';
  ctx.fillText(
    '404 ORDER_NOT_FOUND — No order matches {orderId}   |   422 INSUFFICIENT_INVENTORY — Warehouse stock too low',
    52,
    686
  );

  return canvas.toDataURL('image/png');
}
