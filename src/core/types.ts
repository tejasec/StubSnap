export type InputMode = 'curl' | 'json' | 'prose' | 'screenshot';

export type LlmProviderMode = 'gemini' | 'local-openai';

export type LocalLlmPreset = 'ollama' | 'llamacpp' | 'jan' | 'custom';

export interface LocalLlmConfig {
  preset: LocalLlmPreset;
  baseUrl: string;
  modelName: string;
  apiKey: string;
}

export type RedactionCategory =
  | 'header'
  | 'query'
  | 'token-prefix'
  | 'kv-secret'
  | 'entropy';

export interface RedactionEvent {
  id: string;
  rule: string;
  category: RedactionCategory;
  placeholder: string;
  maskedPreview: string;
  entropyScore?: number;
  target: 'outbound-llm' | 'local-parse';
  timestamp: string;
}

export interface RedactionResult {
  scrubbedText: string;
  redactions: RedactionEvent[];
  stats: {
    total: number;
    byCategory: Record<RedactionCategory, number>;
  };
}

export type GeminiModelId = 'gemini-4-hydrogen' | 'gemini-3.5-flash-lite';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export type FieldType =
  | 'string'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'object'
  | 'array'
  | 'enum'
  | 'unknown';

export type FieldFormat =
  | 'none'
  | 'email'
  | 'uuid'
  | 'date-time'
  | 'uri'
  | 'currency';

export type ConfidenceLevel = 'high' | 'medium' | 'low';

export type ParamLocation = 'path' | 'query' | 'header';

/**
 * Flat field descriptor produced by Gemini's flat response_schema
 * (or local deterministic parsers) before tree reconstruction.
 */
export interface FlatFieldDescriptor {
  path: string;
  target: 'request' | 'response';
  type: FieldType;
  required: boolean;
  nullable: boolean;
  format: FieldFormat;
  enumValues: string[];
  minValue: number | null;
  maxValue: number | null;
  example: string;
  description: string;
  confidence: ConfidenceLevel;
  ambiguityNote: string;
}

export interface ContractParam {
  name: string;
  location: ParamLocation;
  type: 'string' | 'integer' | 'number' | 'boolean';
  required: boolean;
  example: string;
  description: string;
  redacted?: boolean;
}

export interface ErrorResponseSpec {
  status: number;
  code: string;
  message: string;
}

/**
 * Exact flat JSON structure enforced via Gemini response_schema.
 * Kept shallow (depth <= 3) so structured output never breaks on recursion.
 */
export interface FlatGeminiContractOutput {
  endpointTitle: string;
  method: HttpMethod;
  baseUrl: string;
  path: string;
  summary: string;
  authType: 'bearer' | 'api-key' | 'basic' | 'none';
  overallConfidence: number; // 0..100
  faithfulnessNotes: string[];
  params: ContractParam[];
  fields: FlatFieldDescriptor[];
  errorResponses: ErrorResponseSpec[];
}

/**
 * Recursive normalized schema node reconstructed deterministically from flat paths.
 */
export interface SchemaNode {
  id: string;
  name: string;
  path: string;
  type: FieldType;
  required: boolean;
  nullable: boolean;
  format: FieldFormat;
  enumValues: string[];
  minValue: number | null;
  maxValue: number | null;
  example: string;
  description: string;
  confidence: ConfidenceLevel;
  ambiguityNote: string;
  children: SchemaNode[];
  itemSchema?: SchemaNode;
}

export interface NormalizedContractIR {
  id: string;
  endpointTitle: string;
  contractName: string; // PascalCase base name e.g. CreateRefund
  method: HttpMethod;
  baseUrl: string;
  path: string;
  summary: string;
  authType: 'bearer' | 'api-key' | 'basic' | 'none';
  sourceMode: InputMode;
  extractionEngine:
    | 'gemini-live'
    | 'local-llm'
    | 'local-deterministic'
    | 'demo-preset';
  modelUsed?: string;
  overallConfidence: number;
  faithfulnessNotes: string[];
  params: ContractParam[];
  flatFields: FlatFieldDescriptor[];
  requestSchema: SchemaNode | null;
  responseSchema: SchemaNode | null;
  errorResponses: ErrorResponseSpec[];
  redactions?: RedactionEvent[];
  rawSourceInput?: string;
  generatedAt: string;
}

export type TargetLanguage =
  | 'typescript'
  | 'zod'
  | 'rust'
  | 'mcp'
  | 'function-calling'
  | 'ir';

export type MockVibe = 'normal' | 'chaos' | 'fun';

export type MockCategory =
  | 'valid-happy'
  | 'valid-minimal'
  | 'edge-missing-required'
  | 'edge-unexpected-null'
  | 'edge-empty-array'
  | 'edge-invalid-enum'
  | 'edge-wrong-type'
  | 'edge-boundary-violation'
  | 'chaos-empty-string'
  | 'chaos-emoji-payload'
  | 'chaos-huge-integer'
  | 'chaos-null-flood';

export interface MockValidationIssue {
  path: string;
  code: string;
  message: string;
}

export interface MockTestCase {
  id: string;
  name: string;
  category: MockCategory;
  target: 'response' | 'request';
  expectedValid: boolean;
  description: string;
  payload: unknown;
}

export interface MockTestResult extends MockTestCase {
  actualValid: boolean;
  matchesExpectation: boolean;
  issues: MockValidationIssue[];
}

export interface MockSuiteReport {
  target: 'response' | 'request';
  vibe: MockVibe;
  total: number;
  validExpectedCount: number;
  validPassedCount: number;
  edgeExpectedCount: number;
  edgeCaughtCount: number;
  allBehavedAsExpected: boolean;
  results: MockTestResult[];
}

export type EvalGroundTruthKind =
  | 'structured-json'
  | 'structured-curl'
  | 'prose-tokens'
  | 'visual-unverified';

export interface CoercedTypeEntry {
  path: string;
  rawType: string;
  extractedType: string;
  reason: string;
}

export interface EvalScorecard {
  groundTruthKind: EvalGroundTruthKind;
  hallucinatedKeys: string[] | null;
  inferredKeys: string[];
  droppedNestedKeys: string[] | null;
  coercedTypes: CoercedTypeEntry[];
  schemaPassRate: number;
  overallFidelityScore: number;
  gradeLabel: 'Verified Faithful' | 'Minor Drift' | 'Needs Review';
  summaryNotes: string[];
}

export type DuelContestantId =
  | 'gemini-4-hydrogen'
  | 'gemini-3.5-flash-lite'
  | 'local-openai'
  | 'local-deterministic';

export interface DuelContestantConfig {
  id: DuelContestantId;
  label: string;
}

export interface ModelDuelEntry {
  contestantId: DuelContestantId;
  engineLabel: string;
  modelId: string;
  durationMs: number;
  status: 'ok' | 'error';
  error?: string;
  ir: NormalizedContractIR | null;
  scorecard: EvalScorecard | null;
  mockReport: MockSuiteReport | null;
}

export interface ModelDuelFieldDiff {
  path: string;
  inA: boolean;
  inB: boolean;
  typeA?: string;
  typeB?: string;
}

export interface ModelDuelReport {
  id: string;
  generatedAt: string;
  mode: InputMode;
  isDemoSimulation: boolean;
  redactionCount: number;
  contestantA: ModelDuelEntry;
  contestantB: ModelDuelEntry;
  keyDiff: ModelDuelFieldDiff[];
  winnerLabel: string;
}

export type ToolRiskLevel = 'safe' | 'mutating' | 'destructive';

export interface ToolBoxerRiskAssessment {
  toolName: string;
  method: HttpMethod;
  riskLevel: ToolRiskLevel;
  requiresApproval: boolean;
  badgeText: string;
  reasons: string[];
  authGuardNote: string | null;
}

export interface ToolBoxerTraceStep {
  step: 'invocation' | 'schema-validation' | 'permission-gate' | 'mock-execution';
  title: string;
  status: 'passed' | 'blocked' | 'pending' | 'skipped';
  detail: string;
}

export interface ToolBoxerExecutionTrace {
  status: 'validation-failed' | 'awaiting-approval' | 'executed';
  toolName: string;
  assessment: ToolBoxerRiskAssessment;
  parsedArgs: Record<string, unknown> | null;
  validationIssues: MockValidationIssue[];
  steps: ToolBoxerTraceStep[];
  responseStatus: number | null;
  responsePayload: unknown;
  responseValid: boolean;
  executedAt: string;
}
