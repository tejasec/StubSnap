import { evaluateExtractionFidelity } from './evalScorecard.ts';
import { routeAndExtractContract } from './hybridRouter.ts';
import { buildNormalizedIR } from './irBuilder.ts';
import { runVerifiedMockSuite } from './mockEngine.ts';
import { scrubSecretsPreFlight } from './secretRedactor.ts';
import type {
  DuelContestantConfig,
  DuelContestantId,
  EvalScorecard,
  FlatFieldDescriptor,
  InputMode,
  LocalLlmConfig,
  MockSuiteReport,
  ModelDuelEntry,
  ModelDuelFieldDiff,
  ModelDuelReport,
  NormalizedContractIR,
} from './types.ts';

export interface DuelExecutionOptions {
  mode: InputMode;
  rawInput: string;
  imageDataUrl?: string;
  contestantA: DuelContestantConfig;
  contestantB: DuelContestantConfig;
  geminiApiKey: string;
  localLlmConfig: LocalLlmConfig;
  fetchFn?: typeof fetch;
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function resolveModelId(
  contestantId: DuelContestantId,
  localLlmConfig: LocalLlmConfig
): string {
  if (contestantId === 'local-openai') {
    return localLlmConfig.modelName.trim() || 'local-openai';
  }
  if (contestantId === 'local-deterministic') {
    return 'local-deterministic-v1';
  }
  return contestantId;
}

function collectMultiTargetPaths(
  irA: NormalizedContractIR | null,
  irB: NormalizedContractIR | null
): Set<string> {
  const multi = new Set<string>();
  for (const ir of [irA, irB]) {
    if (!ir) continue;
    const targetsByPath = new Map<string, Set<string>>();
    for (const f of ir.flatFields) {
      const set = targetsByPath.get(f.path) ?? new Set<string>();
      set.add(f.target);
      targetsByPath.set(f.path, set);
    }
    for (const [path, targets] of targetsByPath.entries()) {
      if (targets.size > 1) multi.add(path);
    }
  }
  return multi;
}

function buildFieldTypeMap(
  ir: NormalizedContractIR | null,
  multiTargetPaths: Set<string>
): Map<string, string> {
  const map = new Map<string, string>();
  if (!ir) return map;
  for (const field of ir.flatFields) {
    const key = multiTargetPaths.has(field.path)
      ? `${field.target}:${field.path}`
      : field.path;
    const typeLabel = field.nullable ? `${field.type} | null` : field.type;
    map.set(key, typeLabel);
  }
  return map;
}

export function computeDuelFieldDiff(
  irA: NormalizedContractIR | null,
  irB: NormalizedContractIR | null
): ModelDuelFieldDiff[] {
  const multiTargetPaths = collectMultiTargetPaths(irA, irB);
  const mapA = buildFieldTypeMap(irA, multiTargetPaths);
  const mapB = buildFieldTypeMap(irB, multiTargetPaths);
  const allPaths = Array.from(new Set([...mapA.keys(), ...mapB.keys()])).sort();

  const diffs: ModelDuelFieldDiff[] = [];
  for (const path of allPaths) {
    const inA = mapA.has(path);
    const inB = mapB.has(path);
    const typeA = mapA.get(path);
    const typeB = mapB.get(path);

    if (!inA || !inB || typeA !== typeB) {
      diffs.push({
        path,
        inA,
        inB,
        ...(typeA !== undefined ? { typeA } : {}),
        ...(typeB !== undefined ? { typeB } : {}),
      });
    }
  }
  return diffs;
}

function determineWinnerLabel(
  entryA: ModelDuelEntry,
  entryB: ModelDuelEntry
): string {
  if (entryA.status === 'error' && entryB.status === 'error') {
    return 'No Winner (Both Contestants Failed)';
  }
  if (entryA.status === 'ok' && entryB.status === 'error') {
    return `${entryA.engineLabel} (Opponent Errored)`;
  }
  if (entryB.status === 'ok' && entryA.status === 'error') {
    return `${entryB.engineLabel} (Opponent Errored)`;
  }

  const scoreA = entryA.scorecard?.overallFidelityScore ?? 0;
  const scoreB = entryB.scorecard?.overallFidelityScore ?? 0;

  if (scoreA > scoreB) {
    return `${entryA.engineLabel} (+${scoreA - scoreB} fidelity)`;
  }
  if (scoreB > scoreA) {
    return `${entryB.engineLabel} (+${scoreB - scoreA} fidelity)`;
  }

  const passA = entryA.scorecard?.schemaPassRate ?? 0;
  const passB = entryB.scorecard?.schemaPassRate ?? 0;
  if (passA > passB) {
    return `${entryA.engineLabel} (Higher Schema Pass Rate)`;
  }
  if (passB > passA) {
    return `${entryB.engineLabel} (Higher Schema Pass Rate)`;
  }

  const driftA =
    (entryA.scorecard?.hallucinatedKeys?.length ?? 0) +
    (entryA.scorecard?.droppedNestedKeys?.length ?? 0);
  const driftB =
    (entryB.scorecard?.hallucinatedKeys?.length ?? 0) +
    (entryB.scorecard?.droppedNestedKeys?.length ?? 0);
  if (driftA < driftB) {
    return `${entryA.engineLabel} (Fewer Schema Drifts)`;
  }
  if (driftB < driftA) {
    return `${entryB.engineLabel} (Fewer Schema Drifts)`;
  }

  if (entryA.durationMs < entryB.durationMs) {
    return `${entryA.engineLabel} (Tie on Fidelity, Faster Latency)`;
  }
  if (entryB.durationMs < entryA.durationMs) {
    return `${entryB.engineLabel} (Tie on Fidelity, Faster Latency)`;
  }
  return 'Tie (Equal Fidelity & Latency)';
}

async function runSingleContestant(
  contestant: DuelContestantConfig,
  options: DuelExecutionOptions,
  safeRawInput: string
): Promise<ModelDuelEntry> {
  const modelId = resolveModelId(contestant.id, options.localLlmConfig);
  const start = nowMs();

  try {
    let ir: NormalizedContractIR;

    if (contestant.id === 'local-deterministic') {
      if (options.mode === 'prose' || options.mode === 'screenshot') {
        throw new Error(
          `Local deterministic parser does not support "${options.mode}" mode without an LLM.`
        );
      }
      const outcome = await routeAndExtractContract({
        mode: options.mode,
        textInput: options.rawInput,
        forceAi: false,
        providerMode: 'gemini',
        geminiApiKey: '',
        geminiModel: 'gemini-4-hydrogen',
        localLlmConfig: {
          ...options.localLlmConfig,
          baseUrl: '',
          modelName: '',
        },
        fetchFn: options.fetchFn,
      });
      ir = outcome.ir;
    } else if (contestant.id === 'local-openai') {
      const outcome = await routeAndExtractContract({
        mode: options.mode,
        textInput: options.rawInput,
        imageDataUrl: options.imageDataUrl,
        forceAi: true,
        providerMode: 'local-openai',
        geminiApiKey: options.geminiApiKey,
        geminiModel: 'gemini-4-hydrogen',
        localLlmConfig: options.localLlmConfig,
        fetchFn: options.fetchFn,
      });
      ir = outcome.ir;
    } else {
      const outcome = await routeAndExtractContract({
        mode: options.mode,
        textInput: options.rawInput,
        imageDataUrl: options.imageDataUrl,
        forceAi: true,
        providerMode: 'gemini',
        geminiApiKey: options.geminiApiKey,
        geminiModel: contestant.id,
        localLlmConfig: options.localLlmConfig,
        fetchFn: options.fetchFn,
      });
      ir = outcome.ir;
    }

    const durationMs = Math.max(0, Math.round(nowMs() - start));
    const mockReport: MockSuiteReport = runVerifiedMockSuite(ir);
    const scorecard: EvalScorecard = evaluateExtractionFidelity(
      safeRawInput,
      ir
    );

    return {
      contestantId: contestant.id,
      engineLabel: contestant.label,
      modelId,
      durationMs,
      status: 'ok',
      ir,
      scorecard,
      mockReport,
    };
  } catch (err) {
    const durationMs = Math.max(0, Math.round(nowMs() - start));
    const rawMsg = err instanceof Error ? err.message : String(err);
    const safeError = scrubSecretsPreFlight(rawMsg, 'local-parse').scrubbedText;

    return {
      contestantId: contestant.id,
      engineLabel: contestant.label,
      modelId,
      durationMs,
      status: 'error',
      error: safeError,
      ir: null,
      scorecard: null,
      mockReport: null,
    };
  }
}

export async function runModelDuel(
  options: DuelExecutionOptions
): Promise<ModelDuelReport> {
  const preScrub = options.rawInput.trim()
    ? scrubSecretsPreFlight(options.rawInput, 'local-parse')
    : null;
  const safeRawInput = preScrub ? preScrub.scrubbedText : options.rawInput;

  const [contestantA, contestantB] = await Promise.all([
    runSingleContestant(options.contestantA, options, safeRawInput),
    runSingleContestant(options.contestantB, options, safeRawInput),
  ]);

  const redactionCount = Math.max(
    preScrub?.redactions.length ?? 0,
    contestantA.ir?.redactions?.length ?? 0,
    contestantB.ir?.redactions?.length ?? 0
  );

  const keyDiff = computeDuelFieldDiff(contestantA.ir, contestantB.ir);
  const winnerLabel = determineWinnerLabel(contestantA, contestantB);

  return {
    id: `duel_${Date.now()}`,
    generatedAt: new Date().toISOString(),
    mode: options.mode,
    isDemoSimulation: false,
    redactionCount,
    contestantA,
    contestantB,
    keyDiff,
    winnerLabel,
  };
}

function buildSimulatedDriftedFields(
  fields: FlatFieldDescriptor[],
  sourceMode: InputMode
): FlatFieldDescriptor[] {
  const cloned = fields.map((f) => ({ ...f, enumValues: [...f.enumValues] }));

  // 1. Drop one nested field (or final field when multiple exist)
  if (cloned.length > 1) {
    const nestedIdx = cloned.findIndex(
      (f) => f.path.includes('.') || f.path.includes('[]')
    );
    const dropIdx = nestedIdx >= 0 ? nestedIdx : cloned.length - 1;
    cloned.splice(dropIdx, 1);
  }

  // 2. Coerce a typed field to plain string (or degrade confidence on screenshot demo)
  const coerceIdx = cloned.findIndex(
    (f) =>
      f.type === 'integer' ||
      f.type === 'number' ||
      f.type === 'enum' ||
      f.type === 'boolean'
  );
  if (coerceIdx >= 0) {
    const target = cloned[coerceIdx];
    cloned[coerceIdx] = {
      ...target,
      type: 'string',
      enumValues: [],
      minValue: null,
      maxValue: null,
      confidence: 'low',
      ambiguityNote: 'Quantized demo drift: coerced structured field to plain string.',
    };
  } else if (cloned.length > 0) {
    cloned[0] = {
      ...cloned[0],
      confidence: 'low',
      ambiguityNote: 'Quantized demo drift: uncertain field semantics.',
    };
  }

  if (sourceMode === 'screenshot') {
    for (let i = 0; i < cloned.length; i++) {
      if (i % 2 === 0) {
        cloned[i] = {
          ...cloned[i],
          confidence: 'low',
          ambiguityNote:
            cloned[i].ambiguityNote ||
            'Quantized demo drift: low-confidence visual crop.',
        };
      }
    }
  }

  // 3. Inject an ungrounded hallucinated field
  const fallbackTarget: 'request' | 'response' = cloned.some(
    (f) => f.target === 'response'
  )
    ? 'response'
    : 'request';
  cloned.push({
    path: 'internal_audit_score',
    target: fallbackTarget,
    type: 'number',
    required: false,
    nullable: false,
    format: 'none',
    enumValues: [],
    minValue: 0,
    maxValue: 1,
    example: '0.94',
    description: 'Simulated hallucinated field injected for offline demo comparison.',
    confidence: 'high',
    ambiguityNote: '',
  });

  return cloned;
}

/**
 * Produces an offline simulated comparison (High-Fidelity Baseline vs Quantized 4B Drift)
 * so users without a live local inference server can inspect and export a Model Duel report.
 */
export function createSampleDemoDuelReport(
  rawInput: string,
  ir: NormalizedContractIR
): ModelDuelReport {
  const preScrub = rawInput.trim()
    ? scrubSecretsPreFlight(rawInput, 'local-parse')
    : null;
  const safeRawInput = preScrub ? preScrub.scrubbedText : rawInput;
  const redactionCount = Math.max(
    preScrub?.redactions.length ?? 0,
    ir.redactions?.length ?? 0
  );

  const irA: NormalizedContractIR = {
    ...ir,
    extractionEngine: 'demo-preset',
    modelUsed: 'gemini-4-hydrogen',
    rawSourceInput: safeRawInput || ir.rawSourceInput,
  };
  const mockA = runVerifiedMockSuite(irA);
  const scorecardA = evaluateExtractionFidelity(safeRawInput, irA);

  const driftedFields = buildSimulatedDriftedFields(ir.flatFields, ir.sourceMode);
  const irB = buildNormalizedIR(
    {
      endpointTitle: ir.endpointTitle,
      method: ir.method,
      baseUrl: ir.baseUrl,
      path: ir.path,
      summary: ir.summary,
      authType: ir.authType,
      overallConfidence: Math.max(45, ir.overallConfidence - 22),
      faithfulnessNotes: [
        ...ir.faithfulnessNotes,
        'Demo Comparison: simulated quantized 4B drift (dropped field, coerced type, ungrounded key).',
      ],
      params: ir.params.map((p) => ({ ...p })),
      fields: driftedFields,
      errorResponses: ir.errorResponses.map((e) => ({ ...e })),
    },
    {
      sourceMode: ir.sourceMode,
      extractionEngine: 'local-llm',
      modelUsed: 'qwen2.5:3b-q4_demo',
    }
  );
  irB.redactions = ir.redactions;
  irB.rawSourceInput = safeRawInput || ir.rawSourceInput;

  const mockB = runVerifiedMockSuite(irB);
  const scorecardB = evaluateExtractionFidelity(safeRawInput, irB);

  const contestantA: ModelDuelEntry = {
    contestantId: 'gemini-4-hydrogen',
    engineLabel: 'Gemini 4 Hydrogen (Demo Baseline)',
    modelId: 'gemini-4-hydrogen',
    durationMs: 420,
    status: 'ok',
    ir: irA,
    scorecard: scorecardA,
    mockReport: mockA,
  };

  const contestantB: ModelDuelEntry = {
    contestantId: 'local-openai',
    engineLabel: 'Local 4B Quantized (Demo Drift)',
    modelId: 'qwen2.5:3b-q4_demo',
    durationMs: 1180,
    status: 'ok',
    ir: irB,
    scorecard: scorecardB,
    mockReport: mockB,
  };

  return {
    id: `duel_demo_${Date.now()}`,
    generatedAt: new Date().toISOString(),
    mode: ir.sourceMode,
    isDemoSimulation: true,
    redactionCount,
    contestantA,
    contestantB,
    keyDiff: computeDuelFieldDiff(irA, irB),
    winnerLabel: determineWinnerLabel(contestantA, contestantB),
  };
}

function escMd(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function formatNullableListMetric(items: string[] | null | undefined): string {
  if (items === null) return 'N/A (Visual source)';
  if (!items) return '—';
  if (items.length === 0) return '0';
  return `${items.length} (\`${items.slice(0, 4).join('`, `')}${items.length > 4 ? '…' : ''}\`)`;
}

function formatContestantStatus(entry: ModelDuelEntry): string {
  if (entry.status === 'ok') return 'ok';
  return `error (${escMd(entry.error ?? 'Unknown error')})`;
}

export function formatDuelReportMarkdown(report: ModelDuelReport): string {
  const a = report.contestantA;
  const b = report.contestantB;
  const labelA = escMd(a.engineLabel);
  const labelB = escMd(b.engineLabel);

  const lines: string[] = [
    '# StubSnap Model Duel Report',
    '',
  ];

  if (report.isDemoSimulation) {
    lines.push(
      '> **Demo Comparison (Simulated Drift):** Generated offline to preview Model Duel metrics and divergence export.',
      ''
    );
  }

  lines.push(
    `- **Report ID:** \`${report.id}\``,
    `- **Generated At:** ${report.generatedAt}`,
    `- **Input Mode:** \`${report.mode}\``,
    `- **Pre-Flight Secrets Redacted:** ${report.redactionCount}`,
    `- **Winner:** ${escMd(report.winnerLabel)}`,
    '',
    '## Side-by-Side Metrics',
    '',
    `| Metric | ${labelA} | ${labelB} |`,
    '| --- | --- | --- |',
    `| Model ID | \`${escMd(a.modelId)}\` | \`${escMd(b.modelId)}\` |`,
    `| Status | ${formatContestantStatus(a)} | ${formatContestantStatus(b)} |`,
    `| Latency (ms) | ${a.durationMs} ms | ${b.durationMs} ms |`,
    `| Ground Truth | ${a.scorecard ? `\`${a.scorecard.groundTruthKind}\`` : '—'} | ${b.scorecard ? `\`${b.scorecard.groundTruthKind}\`` : '—'} |`,
    `| Fidelity Score | ${a.scorecard ? `${a.scorecard.overallFidelityScore}/100 (${a.scorecard.gradeLabel})` : '—'} | ${b.scorecard ? `${b.scorecard.overallFidelityScore}/100 (${b.scorecard.gradeLabel})` : '—'} |`,
    `| Schema Pass Rate | ${a.scorecard ? `${a.scorecard.schemaPassRate}%` : '—'} | ${b.scorecard ? `${b.scorecard.schemaPassRate}%` : '—'} |`,
    `| Hallucinated Keys | ${a.scorecard ? formatNullableListMetric(a.scorecard.hallucinatedKeys) : '—'} | ${b.scorecard ? formatNullableListMetric(b.scorecard.hallucinatedKeys) : '—'} |`,
    `| Inferred Keys | ${a.scorecard ? formatNullableListMetric(a.scorecard.inferredKeys) : '—'} | ${b.scorecard ? formatNullableListMetric(b.scorecard.inferredKeys) : '—'} |`,
    `| Dropped Nested Keys | ${a.scorecard ? formatNullableListMetric(a.scorecard.droppedNestedKeys) : '—'} | ${b.scorecard ? formatNullableListMetric(b.scorecard.droppedNestedKeys) : '—'} |`,
    `| Coerced Types | ${a.scorecard ? a.scorecard.coercedTypes.length : '—'} | ${b.scorecard ? b.scorecard.coercedTypes.length : '—'} |`,
    '',
    '## Field-by-Field Divergence',
    ''
  );

  if (report.keyDiff.length === 0) {
    lines.push('No schema field divergences detected between Contestant A and Contestant B.');
  } else {
    lines.push(
      `| Field Path | ${labelA} | ${labelB} | Divergence |`,
      '| --- | --- | --- | --- |'
    );
    for (const diff of report.keyDiff) {
      const divergence =
        diff.inA && !diff.inB
          ? 'Only in A'
          : !diff.inA && diff.inB
            ? 'Only in B'
            : 'Type mismatch';
      lines.push(
        `| \`${escMd(diff.path)}\` | ${diff.typeA ? `\`${escMd(diff.typeA)}\`` : '—'} | ${diff.typeB ? `\`${escMd(diff.typeB)}\`` : '—'} | ${divergence} |`
      );
    }
  }

  for (const entry of [a, b]) {
    if (!entry.scorecard || entry.scorecard.coercedTypes.length === 0) continue;
    lines.push('', `### Coerced Types — ${escMd(entry.engineLabel)}`, '');
    for (const c of entry.scorecard.coercedTypes) {
      lines.push(
        `- \`${escMd(c.path)}\`: \`${escMd(c.rawType)}\` → \`${escMd(c.extractedType)}\` (${escMd(c.reason)})`
      );
    }
  }

  lines.push('');
  return lines.join('\n');
}
