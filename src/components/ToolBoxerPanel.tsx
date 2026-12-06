import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Lock,
  Play,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wrench,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  analyzeToolPermissions,
  buildDefaultToolArgs,
  executeSimulatedToolCall,
  validateToolCallArgs,
} from '../core/toolboxer.ts';
import type {
  MockVibe,
  NormalizedContractIR,
  ToolBoxerExecutionTrace,
  ToolBoxerTraceStep,
} from '../core/types.ts';

interface ToolBoxerPanelProps {
  ir: NormalizedContractIR;
  mockVibe: MockVibe;
}

const STEP_LABELS: Record<ToolBoxerTraceStep['step'], string> = {
  invocation: '1. Tool Invocation',
  'schema-validation': '2. Schema Validation',
  'permission-gate': '3. Permission Gate',
  'mock-execution': '4. Validated Mock Response',
};

function buildInvalidArgsJson(
  ir: NormalizedContractIR,
  mockVibe: MockVibe
): string {
  const validObj = buildDefaultToolArgs(ir, mockVibe);
  const mutated: Record<string, unknown> = { ...validObj };
  const keys = Object.keys(mutated);

  if (keys.length > 0) {
    const firstKey = keys[0];
    const currentVal = mutated[firstKey];
    if (typeof currentVal === 'number') {
      mutated[firstKey] = 'invalid_number_text';
    } else if (typeof currentVal === 'boolean') {
      mutated[firstKey] = 'invalid_boolean_text';
    } else if (typeof currentVal === 'string') {
      mutated[firstKey] = 999999;
    } else {
      mutated[firstKey] = '__invalid_nested_type__';
    }

    if (validateToolCallArgs(ir, mutated).valid) {
      delete mutated[firstKey];
    }
  }

  if (validateToolCallArgs(ir, mutated).valid) {
    mutated.__unexpected_agent_arg = 'schema_violation_probe';
  }

  return JSON.stringify(mutated, null, 2);
}

export function ToolBoxerPanel({ ir, mockVibe }: ToolBoxerPanelProps) {
  const assessment = useMemo(() => analyzeToolPermissions(ir), [ir]);
  const defaultArgsJson = useMemo(
    () => JSON.stringify(buildDefaultToolArgs(ir, mockVibe), null, 2),
    [ir, mockVibe]
  );
  const errorScenarios = useMemo(() => {
    const seen = new Set<number>();
    return ir.errorResponses.filter((err) => {
      if (seen.has(err.status)) return false;
      seen.add(err.status);
      return true;
    });
  }, [ir.errorResponses]);

  const [argsText, setArgsText] = useState<string>(defaultArgsJson);
  const [responseScenario, setResponseScenario] = useState<string>('success');
  const [trace, setTrace] = useState<ToolBoxerExecutionTrace | null>(null);
  const [deniedByHuman, setDeniedByHuman] = useState<boolean>(false);
  const [copiedOutput, setCopiedOutput] = useState<boolean>(false);

  // Reset pending human approval and trace whenever the contract IR changes
  useEffect(() => {
    setTrace(null);
    setDeniedByHuman(false);
  }, [ir]);

  // Keep default tool arguments synchronized with IR & mock vibe updates
  useEffect(() => {
    setArgsText(defaultArgsJson);
  }, [defaultArgsJson]);

  // Reset response scenario when switching to a different endpoint
  useEffect(() => {
    setResponseScenario('success');
  }, [ir.id]);

  const liveArgCheck = useMemo(() => {
    try {
      const parsed = JSON.parse(argsText) as unknown;
      const res = validateToolCallArgs(ir, parsed);
      return { parseError: null as string | null, ...res };
    } catch (err) {
      return {
        parseError:
          err instanceof Error ? err.message : 'Invalid JSON syntax.',
        valid: false,
        issues: [],
      };
    }
  }, [ir, argsText]);

  const riskBadgeBg =
    assessment.riskLevel === 'destructive'
      ? 'bg-[#FFADAD] text-black'
      : assessment.riskLevel === 'mutating'
        ? 'bg-[#FEF08A] text-black'
        : 'bg-[#B8F2E6] text-black';

  const runSimulation = (approved: boolean) => {
    const responseMode: 'success' | number =
      responseScenario === 'success' ? 'success' : Number(responseScenario);
    const nextTrace = executeSimulatedToolCall(ir, argsText, {
      approved,
      responseMode,
      vibe: mockVibe,
    });
    setDeniedByHuman(false);
    setTrace(nextTrace);
  };

  const handleDenyCall = () => {
    if (!trace) return;
    setDeniedByHuman(true);
    setTrace({
      ...trace,
      steps: trace.steps.map((s) => {
        if (s.step === 'permission-gate') {
          return {
            ...s,
            status: 'blocked',
            detail: `Human operator denied ${trace.assessment.badgeText} execution.`,
          };
        }
        if (s.step === 'mock-execution') {
          return {
            ...s,
            status: 'skipped',
            detail: 'Skipped — execution cancelled at Permission Gate.',
          };
        }
        return s;
      }),
    });
  };

  const handleCopyResponse = async () => {
    if (!trace || trace.responsePayload === null) return;
    const text = JSON.stringify(trace.responsePayload, null, 2);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // ignore clipboard errors
    }
    setCopiedOutput(true);
    setTimeout(() => setCopiedOutput(false), 1600);
  };

  return (
    <section className="rounded-2xl border-2 border-black bg-white shadow-[4px_4px_0px_#000] overflow-hidden flex flex-col">
      {/* Header + Risk Badge */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-black bg-[#FED7AA] px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border-2 border-black bg-white shadow-[2px_2px_0px_#000]">
            <Wrench className="h-4 w-4 text-black" />
          </div>
          <div>
            <h2 className="font-display text-base font-bold text-black">
              ToolBoxer Sandbox
            </h2>
            <p className="text-[11px] font-medium text-neutral-800">
              Simulate agent tool calls with Zod schema guards &amp; permission gates
            </p>
          </div>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 rounded-full border-2 border-black px-3 py-1 text-xs font-extrabold shadow-[2px_2px_0px_#000] ${riskBadgeBg}`}
          title={`Risk level: ${assessment.riskLevel}`}
        >
          {assessment.riskLevel === 'safe' ? (
            <ShieldCheck className="h-3.5 w-3.5" />
          ) : (
            <ShieldAlert className="h-3.5 w-3.5" />
          )}
          <span>{assessment.badgeText}</span>
        </span>
      </div>

      {/* Tool Signature & Permission Policy Summary */}
      <div className="border-b-2 border-black bg-[#FFFDF7] px-4 py-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="rounded-lg border-2 border-black bg-white px-2.5 py-0.5 font-mono text-xs font-extrabold text-black shadow-[2px_2px_0px_#000]">
              {assessment.toolName}(args)
            </span>
            <code className="font-mono text-[11px] font-bold text-neutral-700 truncate">
              {ir.method} {ir.path}
            </code>
          </div>
          <span className="rounded-full border border-black bg-[#FFF8E7] px-2 py-0.5 text-[10px] font-bold uppercase">
            {assessment.requiresApproval ? 'Human Gate Required' : 'Auto-Approved Read'}
          </span>
        </div>

        <ul className="space-y-1 text-[11px] text-neutral-800">
          {assessment.reasons.map((reason, idx) => (
            <li key={idx} className="flex items-start gap-1.5">
              <span className="mt-1 h-1.5 w-1.5 rounded-full bg-black shrink-0" />
              <span>{reason}</span>
            </li>
          ))}
        </ul>

        {assessment.authGuardNote && (
          <div className="flex items-start gap-2 rounded-xl border-2 border-black bg-[#E9D5FF]/70 px-3 py-2 text-[11px] font-semibold text-black shadow-[2px_2px_0px_#000]">
            <Lock className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            <span>{assessment.authGuardNote}</span>
          </div>
        )}
      </div>

      {/* Editable JSON Arguments + Controls */}
      <div className="p-4 space-y-3 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-extrabold text-black">
              Agent Tool Arguments (JSON)
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded-full border-2 border-black px-2 py-0.5 text-[10px] font-extrabold ${
                liveArgCheck.parseError || !liveArgCheck.valid
                  ? 'bg-[#FFADAD] text-black'
                  : 'bg-[#B8F2E6] text-black'
              }`}
            >
              {liveArgCheck.parseError ? (
                <>
                  <XCircle className="h-3 w-3" />
                  <span>Invalid JSON</span>
                </>
              ) : liveArgCheck.valid ? (
                <>
                  <CheckCircle2 className="h-3 w-3" />
                  <span>Zod Valid ✓</span>
                </>
              ) : (
                <>
                  <AlertTriangle className="h-3 w-3" />
                  <span>{liveArgCheck.issues.length} Zod Issue(s)</span>
                </>
              )}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setArgsText(defaultArgsJson);
                setTrace(null);
                setDeniedByHuman(false);
              }}
              className="rounded-lg border-2 border-black bg-[#B8F2E6] hover:bg-[#86EFAC] px-2.5 py-1 text-[11px] font-bold text-black shadow-[2px_2px_0px_#000] cursor-pointer"
            >
              Fill Valid Args
            </button>
            <button
              type="button"
              onClick={() => {
                setArgsText(buildInvalidArgsJson(ir, mockVibe));
                setTrace(null);
                setDeniedByHuman(false);
              }}
              className="rounded-lg border-2 border-black bg-[#FFADAD] hover:bg-[#FDA4AF] px-2.5 py-1 text-[11px] font-bold text-black shadow-[2px_2px_0px_#000] cursor-pointer"
            >
              Inject Invalid Args
            </button>
          </div>
        </div>

        <textarea
          value={argsText}
          onChange={(e) => {
            setArgsText(e.target.value);
            setTrace(null);
            setDeniedByHuman(false);
          }}
          rows={7}
          spellCheck={false}
          aria-label="ToolBoxer JSON tool arguments"
          className="w-full rounded-xl border-2 border-black bg-[#FFFDF7] p-3 font-mono text-xs text-black focus:bg-white focus:outline-none focus:ring-2 focus:ring-black leading-5"
        />

        {/* Response Scenario + Simulate CTA */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <label
              htmlFor="toolboxer-scenario"
              className="text-[11px] font-extrabold uppercase tracking-wider text-neutral-700"
            >
              Mock Response:
            </label>
            <select
              id="toolboxer-scenario"
              value={responseScenario}
              onChange={(e) => setResponseScenario(e.target.value)}
              className="rounded-xl border-2 border-black bg-[#FFFDF7] px-2.5 py-1.5 font-mono text-xs font-bold text-black shadow-[2px_2px_0px_#000] focus:outline-none cursor-pointer"
            >
              <option value="success">
                2xx Success Mock ({ir.method === 'POST' ? 201 : 200})
              </option>
              {errorScenarios.map((err) => (
                <option key={err.status} value={String(err.status)}>
                  {err.status} • {err.code}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={() => runSimulation(false)}
            className="inline-flex items-center gap-2 rounded-xl border-2 border-black bg-[#FEF08A] hover:bg-[#FDE047] px-4 py-2 text-xs font-extrabold text-black shadow-[3px_3px_0px_#000] active:translate-x-[1px] active:translate-y-[1px] active:shadow-none transition-all cursor-pointer"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            <span>Simulate Agent Tool Call</span>
          </button>
        </div>

        {/* Human-in-the-Loop Confirmation Gate */}
        {trace?.status === 'awaiting-approval' && !deniedByHuman && (
          <div className="rounded-xl border-2 border-black bg-[#FFADAD] p-3.5 space-y-2.5 shadow-[3px_3px_0px_#000]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-extrabold text-black">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                <span>Human-in-the-Loop Confirmation Gate</span>
              </div>
              <span className="rounded-full border-2 border-black bg-white px-2.5 py-0.5 font-mono text-[10px] font-extrabold">
                {trace.assessment.badgeText}
              </span>
            </div>

            <p className="text-xs font-semibold text-black leading-relaxed">
              This simulated agent call requests a state-changing action on{' '}
              <code className="font-mono font-bold">{ir.method} {ir.path}</code>. Review the
              validated arguments below before allowing mock execution:
            </p>

            {trace.parsedArgs && (
              <pre className="max-h-32 overflow-auto rounded-lg border-2 border-black bg-[#FFFDF7] p-2.5 font-mono text-[11px] text-black">
                {JSON.stringify(trace.parsedArgs, null, 2)}
              </pre>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => runSimulation(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border-2 border-black bg-[#B8F2E6] hover:bg-[#86EFAC] px-3.5 py-1.5 text-xs font-extrabold text-black shadow-[2px_2px_0px_#000] cursor-pointer"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Approve &amp; Execute Mock</span>
              </button>
              <button
                type="button"
                onClick={handleDenyCall}
                className="inline-flex items-center gap-1.5 rounded-xl border-2 border-black bg-white hover:bg-neutral-100 px-3.5 py-1.5 text-xs font-extrabold text-black shadow-[2px_2px_0px_#000] cursor-pointer"
              >
                <XCircle className="h-3.5 w-3.5" />
                <span>Deny Call</span>
              </button>
            </div>
          </div>
        )}

        {/* Denied Call Banner */}
        {deniedByHuman && (
          <div className="rounded-xl border-2 border-black bg-[#FFE4E6] p-3 text-xs font-bold text-black flex items-center gap-2 shadow-[2px_2px_0px_#000]">
            <XCircle className="h-4 w-4 shrink-0" />
            <span>
              Call denied by human operator — mock execution was blocked at the Permission Gate.
            </span>
          </div>
        )}

        {/* Schema Validation Failures */}
        {trace?.status === 'validation-failed' && (
          <div className="rounded-xl border-2 border-black bg-[#FFADAD] p-3 space-y-1.5 shadow-[2px_2px_0px_#000]">
            <div className="flex items-center gap-2 text-xs font-extrabold text-black">
              <XCircle className="h-4 w-4 shrink-0" />
              <span>
                Schema Guard Rejected ({trace.validationIssues.length} issue
                {trace.validationIssues.length === 1 ? '' : 's'})
              </span>
            </div>
            <ul className="space-y-1 pl-6 text-xs font-mono text-black">
              {trace.validationIssues.map((issue, idx) => (
                <li key={idx} className="list-disc">
                  <span className="font-bold underline">{issue.path}</span>: {issue.message}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Visual 4-Step Agent Execution Trace */}
        {trace ? (
          <div className="rounded-xl border-2 border-black bg-[#FFFDF7] p-3.5 space-y-2.5 shadow-[2px_2px_0px_#000]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold uppercase tracking-wider text-black flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5" />
                <span>Agent Execution Trace</span>
              </span>
              <span className="font-mono text-[10px] font-semibold text-neutral-600">
                {new Date(trace.executedAt).toLocaleTimeString()}
              </span>
            </div>

            <div className="space-y-2">
              {trace.steps.map((step) => {
                const statusBg =
                  step.status === 'passed'
                    ? 'bg-[#B8F2E6]'
                    : step.status === 'blocked'
                      ? 'bg-[#FFADAD]'
                      : step.status === 'pending'
                        ? 'bg-[#FEF08A]'
                        : 'bg-neutral-100 text-neutral-600';

                return (
                  <div
                    key={step.step}
                    className="rounded-xl border-2 border-black bg-white px-3 py-2 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-xs font-extrabold text-black">
                        {STEP_LABELS[step.step]}
                      </div>
                      <div className="text-[11px] text-neutral-700 leading-snug">
                        {step.detail}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 inline-flex items-center gap-1 rounded-full border-2 border-black px-2 py-0.5 text-[10px] font-extrabold uppercase ${statusBg}`}
                    >
                      {step.status === 'passed' && <CheckCircle2 className="h-3 w-3" />}
                      {step.status === 'blocked' && <XCircle className="h-3 w-3" />}
                      {step.status === 'pending' && <Clock className="h-3 w-3" />}
                      <span>{step.status}</span>
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Validated Mock Response JSON */}
            {trace.status === 'executed' && trace.responsePayload !== null && (
              <div className="rounded-xl border-2 border-black bg-white overflow-hidden shadow-[2px_2px_0px_#000]">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-black bg-[#B8F2E6] px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded-lg border-2 border-black bg-white px-2 py-0.5 font-mono text-[11px] font-extrabold">
                      HTTP {trace.responseStatus}
                    </span>
                    <span className="text-xs font-extrabold text-black">
                      {trace.responseValid
                        ? 'Validated Mock Output ✓'
                        : 'Mock Output Warning'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopyResponse()}
                    className="inline-flex items-center gap-1 rounded-lg border-2 border-black bg-white px-2.5 py-1 text-[11px] font-bold hover:bg-[#FEF08A] cursor-pointer"
                  >
                    {copiedOutput ? (
                      <Check className="h-3 w-3 text-emerald-700" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    <span>{copiedOutput ? 'Copied' : 'Copy JSON'}</span>
                  </button>
                </div>
                <pre className="max-h-52 overflow-auto p-3 font-mono text-[11px] leading-4 text-black bg-[#FFFDF7]">
                  {JSON.stringify(trace.responsePayload, null, 2)}
                </pre>
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-xl border-2 border-dashed border-black bg-[#FFFDF7] p-4 text-center text-xs font-semibold text-neutral-600">
            Edit tool arguments above or click <span className="font-bold text-black">Simulate Agent Tool Call</span> to
            preview schema validation, permission gating, and mock response output.
          </div>
        )}
      </div>
    </section>
  );
}
