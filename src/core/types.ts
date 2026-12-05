export type InputMode = 'curl' | 'json' | 'screenshot';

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
  extractionEngine: 'gemini-live' | 'local-deterministic' | 'demo-preset';
  modelUsed?: string;
  overallConfidence: number;
  faithfulnessNotes: string[];
  params: ContractParam[];
  flatFields: FlatFieldDescriptor[];
  requestSchema: SchemaNode | null;
  responseSchema: SchemaNode | null;
  errorResponses: ErrorResponseSpec[];
  generatedAt: string;
}

export type TargetLanguage = 'typescript' | 'zod' | 'rust' | 'ir';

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
