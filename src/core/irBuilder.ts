import { singularize, toPascalCase } from './naming.ts';
import type {
  ConfidenceLevel,
  FieldFormat,
  FieldType,
  FlatFieldDescriptor,
  FlatGeminiContractOutput,
  InputMode,
  NormalizedContractIR,
  SchemaNode,
} from './types.ts';

interface BuildIROptions {
  sourceMode: InputMode;
  extractionEngine: NormalizedContractIR['extractionEngine'];
  modelUsed?: string;
}

function makeDefaultNode(
  path: string,
  name: string,
  type: FieldType = 'object'
): SchemaNode {
  return {
    id: path,
    name,
    path,
    type,
    required: true,
    nullable: false,
    format: 'none',
    enumValues: [],
    minValue: null,
    maxValue: null,
    example: '',
    description: '',
    confidence: 'medium',
    ambiguityNote: '',
    children: [],
  };
}

function normalizeSegment(seg: string): { key: string; isArray: boolean } {
  const isArray = seg.endsWith('[]');
  return {
    key: isArray ? seg.slice(0, -2) : seg,
    isArray,
  };
}

function applyDescriptorToNode(node: SchemaNode, field: FlatFieldDescriptor): void {
  node.type = field.type;
  node.required = field.required;
  node.nullable = field.nullable;
  node.format = field.format;
  node.enumValues = [...field.enumValues];
  node.minValue = field.minValue;
  node.maxValue = field.maxValue;
  node.example = field.example;
  node.description = field.description;
  node.confidence = field.confidence;
  node.ambiguityNote = field.ambiguityNote;
}

function findOrCreateChild(
  parent: SchemaNode,
  key: string,
  pathPrefix: string
): SchemaNode {
  const existing = parent.children.find((c) => c.name === key);
  if (existing) return existing;
  const childPath = pathPrefix ? `${pathPrefix}.${key}` : key;
  const created = makeDefaultNode(childPath, key, 'object');
  parent.children.push(created);
  return created;
}

/**
 * Reconstructs a clean recursive SchemaNode tree from flat dot/array field paths
 * such as "data.customer.email" or "items[].unit_price".
 */
export function buildTreeFromFlatFields(
  fields: FlatFieldDescriptor[],
  rootName: string
): SchemaNode | null {
  if (fields.length === 0) return null;

  const root = makeDefaultNode('__root__', rootName, 'object');
  root.confidence = 'high';

  // Sort shallower paths first so explicit parent descriptors initialize before children.
  const sorted = [...fields].sort((a, b) => {
    const depthDiff = a.path.split('.').length - b.path.split('.').length;
    if (depthDiff !== 0) return depthDiff;
    return a.path.localeCompare(b.path);
  });

  for (const field of sorted) {
    const cleanPath = field.path.replace(/^\.+|\.+$/g, '').trim();
    if (!cleanPath) continue;

    // Handle root-level array notation like "[]" or "[].id"
    if (cleanPath === '[]') {
      root.type = 'array';
      applyDescriptorToNode(root, { ...field, type: 'array' });
      continue;
    }

    const segments = cleanPath.split('.').filter(Boolean);
    let current = root;
    let runningPath = '';

    for (let i = 0; i < segments.length; i++) {
      const { key, isArray } = normalizeSegment(segments[i]);
      const isLast = i === segments.length - 1;

      // Support top-level array paths like "[].name"
      if (key === '' && isArray) {
        current.type = 'array';
        if (!current.itemSchema) {
          current.itemSchema = makeDefaultNode(
            `${current.path}[]`,
            singularize(rootName),
            isLast ? field.type : 'object'
          );
        }
        current = current.itemSchema;
        runningPath = runningPath ? `${runningPath}[]` : '[]';
        if (isLast) {
          applyDescriptorToNode(current, field);
        }
        continue;
      }

      const childNode = findOrCreateChild(current, key, runningPath);
      const nextPath = runningPath ? `${runningPath}.${key}` : key;

      if (isArray) {
        childNode.type = 'array';
        if (!childNode.itemSchema) {
          childNode.itemSchema = makeDefaultNode(
            `${nextPath}[]`,
            singularize(key),
            isLast ? (field.type === 'array' ? 'unknown' : field.type) : 'object'
          );
        }

        if (isLast) {
          if (field.type === 'array') {
            applyDescriptorToNode(childNode, field);
          } else {
            // Flat path like "tags[]" with type "string" describes the array's element schema.
            childNode.required = field.required;
            childNode.confidence = field.confidence;
            childNode.ambiguityNote = field.ambiguityNote;
            childNode.description = field.description;
            applyDescriptorToNode(childNode.itemSchema, {
              ...field,
              required: true,
            });
          }
        } else {
          current = childNode.itemSchema;
          runningPath = `${nextPath}[]`;
        }
      } else if (isLast) {
        applyDescriptorToNode(childNode, field);
      } else {
        if (childNode.type !== 'object' && childNode.type !== 'array') {
          childNode.type = 'object';
        }
        current = childNode;
        runningPath = nextPath;
      }
    }
  }

  return root;
}

function scoreFromConfidence(level: ConfidenceLevel): number {
  if (level === 'high') return 96;
  if (level === 'medium') return 74;
  return 45;
}

export function computeOverallConfidence(
  fields: FlatFieldDescriptor[],
  explicitConfidence?: number
): number {
  if (fields.length === 0) {
    return typeof explicitConfidence === 'number'
      ? Math.max(0, Math.min(100, Math.round(explicitConfidence)))
      : 70;
  }
  const avg =
    fields.reduce((acc, f) => acc + scoreFromConfidence(f.confidence), 0) /
    fields.length;
  if (typeof explicitConfidence === 'number' && explicitConfidence > 0) {
    return Math.round((avg * 0.65 + explicitConfidence * 0.35));
  }
  return Math.round(avg);
}

export function buildNormalizedIR(
  flat: FlatGeminiContractOutput,
  options: BuildIROptions
): NormalizedContractIR {
  const contractName = toPascalCase(flat.endpointTitle || flat.path, 'ApiContract');
  const reqFields = flat.fields.filter((f) => f.target === 'request');
  const resFields = flat.fields.filter((f) => f.target === 'response');

  const requestSchema = buildTreeFromFlatFields(
    reqFields,
    `${contractName}Request`
  );
  const responseSchema = buildTreeFromFlatFields(
    resFields,
    `${contractName}Response`
  );

  const overallConfidence = computeOverallConfidence(
    flat.fields,
    flat.overallConfidence
  );

  const ambiguityCount = flat.fields.filter((f) => f.ambiguityNote.trim().length > 0).length;
  const notes = [...flat.faithfulnessNotes];
  if (ambiguityCount > 0 && !notes.some((n) => n.toLowerCase().includes('ambiguous'))) {
    notes.push(
      `${ambiguityCount} field(s) marked with inferred or ambiguous semantics — review amber badges before shipping.`
    );
  }

  return {
    id: `${flat.method}_${flat.path}_${Date.now()}`,
    endpointTitle: flat.endpointTitle,
    contractName,
    method: flat.method,
    baseUrl: flat.baseUrl,
    path: flat.path,
    summary: flat.summary,
    authType: flat.authType,
    sourceMode: options.sourceMode,
    extractionEngine: options.extractionEngine,
    modelUsed: options.modelUsed,
    overallConfidence,
    faithfulnessNotes: notes,
    params: flat.params,
    flatFields: flat.fields,
    requestSchema,
    responseSchema,
    errorResponses: flat.errorResponses,
    generatedAt: new Date().toISOString(),
  };
}

/**
 * Allows interactive refinement of a field in the IR inspector and deterministically
 * rebuilds the recursive tree schemas so TS/Zod/Rust and Mocks update synchronously.
 */
export function updateFlatFieldInIR(
  ir: NormalizedContractIR,
  index: number,
  patch: Partial<{
    required: boolean;
    nullable: boolean;
    type: FieldType;
    format: FieldFormat;
    confidence: ConfidenceLevel;
    ambiguityNote: string;
  }>
): NormalizedContractIR {
  const updatedFields = ir.flatFields.map((field, idx) =>
    idx === index ? { ...field, ...patch } : field
  );

  const reqFields = updatedFields.filter((f) => f.target === 'request');
  const resFields = updatedFields.filter((f) => f.target === 'response');

  return {
    ...ir,
    flatFields: updatedFields,
    requestSchema: buildTreeFromFlatFields(reqFields, `${ir.contractName}Request`),
    responseSchema: buildTreeFromFlatFields(resFields, `${ir.contractName}Response`),
    overallConfidence: computeOverallConfidence(updatedFields),
  };
}
