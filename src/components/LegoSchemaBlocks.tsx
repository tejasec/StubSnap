import { AlertTriangle, Blocks, Lock, Sparkles } from 'lucide-react';
import type { FieldFormat, FieldType, FlatFieldDescriptor, NormalizedContractIR } from '../core/types.ts';

interface LegoSchemaBlocksProps {
  ir: NormalizedContractIR;
  onUpdateField: (
    index: number,
    patch: Partial<{
      required: boolean;
      nullable: boolean;
      type: FieldType;
      ambiguityNote: string;
    }>
  ) => void;
}

interface LegoTypeStyle {
  symbol: string;
  bg: string;
  studBg: string;
  label: string;
}

function getLegoTypeStyle(type: FieldType, format: FieldFormat): LegoTypeStyle {
  switch (type) {
    case 'integer':
    case 'number':
      return {
        symbol: '[123]',
        bg: 'bg-[#FEF08A]',
        studBg: 'bg-[#FDE047]',
        label: type === 'integer' ? 'int' : 'num',
      };
    case 'string':
      return {
        symbol: '[Aa]',
        bg: 'bg-[#B8F2E6]',
        studBg: 'bg-[#6EE7B7]',
        label: format !== 'none' ? format : 'text',
      };
    case 'boolean':
      return {
        symbol: '[✓/✗]',
        bg: 'bg-[#BAE6FD]',
        studBg: 'bg-[#7DD3FC]',
        label: 'bool',
      };
    case 'enum':
      return {
        symbol: '[A|B]',
        bg: 'bg-[#E9D5FF]',
        studBg: 'bg-[#D8B4FE]',
        label: 'choice',
      };
    case 'array':
      return {
        symbol: '[...]',
        bg: 'bg-[#FED7AA]',
        studBg: 'bg-[#FDBA74]',
        label: 'list',
      };
    case 'object':
      return {
        symbol: '{ }',
        bg: 'bg-[#FDE68A]',
        studBg: 'bg-[#FCD34D]',
        label: 'group',
      };
    default:
      return {
        symbol: '[?]',
        bg: 'bg-[#FFADAD]',
        studBg: 'bg-[#FCA5A5]',
        label: 'mystery',
      };
  }
}

function formatBlockName(field: FlatFieldDescriptor): string {
  return field.path;
}

export function LegoSchemaBlocks({ ir, onUpdateField }: LegoSchemaBlocksProps) {
  const redactedCount = ir.params.filter((p) => p.redacted).length;
  const requiredCount = ir.flatFields.filter((f) => f.required).length;
  const nullableCount = ir.flatFields.filter((f) => f.nullable).length;

  return (
    <section className="rounded-2xl border-2 border-black bg-white shadow-[4px_4px_0px_#000] overflow-hidden">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-black bg-[#B8F2E6] px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border-2 border-black bg-white shadow-[2px_2px_0px_#000]">
            <Blocks className="h-4 w-4 text-black" />
          </div>
          <div>
            <h2 className="font-display text-base font-bold text-black">
              Interactive Schema Blocks
            </h2>
            <p className="text-[11px] font-medium text-neutral-800">
              Click any block to toggle <span className="font-bold">Required ↔ Optional</span> or{' '}
              <span className="font-bold">Nullable</span> — code &amp; mocks update instantly!
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
          <span className="rounded-full border-2 border-black bg-white px-2.5 py-0.5 shadow-[2px_2px_0px_#000]">
            {ir.flatFields.length} Blocks
          </span>
          <span className="rounded-full border-2 border-black bg-[#FEF08A] px-2.5 py-0.5 shadow-[2px_2px_0px_#000]">
            {requiredCount} Required
          </span>
          {nullableCount > 0 && (
            <span className="rounded-full border-2 border-black bg-[#E9D5FF] px-2.5 py-0.5 shadow-[2px_2px_0px_#000]">
              {nullableCount} Nullable
            </span>
          )}
        </div>
      </div>

      {/* Endpoint Pill Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-black bg-[#FFFDF7] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="rounded-lg border-2 border-black bg-[#FEF08A] px-2 py-0.5 font-mono text-xs font-extrabold shadow-[2px_2px_0px_#000]">
            {ir.method}
          </span>
          <code className="font-mono text-xs font-bold text-black truncate">
            {ir.path}
          </code>
          {ir.params.length > 0 && (
            <span className="rounded-full border border-black bg-white px-2 py-0.5 text-[11px] font-semibold">
              {ir.params.length} param{ir.params.length > 1 ? 's' : ''}
            </span>
          )}
          {redactedCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full border-2 border-black bg-[#FFADAD] px-2 py-0.5 text-[11px] font-bold">
              <Lock className="h-3 w-3" />
              {redactedCount} secret redacted
            </span>
          )}
        </div>

        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-neutral-700">
          <Sparkles className="h-3.5 w-3.5 text-black" />
          Zero-AI live deterministic recompile
        </span>
      </div>

      {/* LEGO Block Canvas */}
      <div className="p-4 bg-[#FFFDF7]">
        {ir.flatFields.length === 0 ? (
          <div className="rounded-xl border-2 border-dashed border-black bg-white p-6 text-center text-xs font-semibold text-neutral-600">
            No schema fields extracted yet — drop a cURL, JSON, or Screenshot and hit Untangle It!
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[380px] overflow-auto pr-1 pt-1.5">
            {ir.flatFields.map((field, idx) => {
              const style = getLegoTypeStyle(field.type, field.format);
              const hasAmbiguity =
                field.confidence !== 'high' || field.ambiguityNote.trim().length > 0;

              return (
                <div
                  key={`${field.target}-${field.path}-${idx}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => onUpdateField(idx, { required: !field.required })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onUpdateField(idx, { required: !field.required });
                    }
                  }}
                  title="Click block to toggle Required vs. Optional"
                  className={`group relative rounded-xl border-2 border-black ${style.bg} p-3 pt-3.5 shadow-[4px_4px_0px_#000] hover:-translate-y-0.5 active:translate-x-[2px] active:translate-y-[2px] active:shadow-none transition-all cursor-pointer select-none ${
                    !field.required ? 'border-dashed opacity-90' : ''
                  }`}
                >
                  {/* Subtle interlocking block studs */}
                  <div className="absolute -top-[6px] left-3 flex gap-1.5 pointer-events-none">
                    <span
                      className={`h-1.5 w-3.5 rounded-t-sm border-2 border-b-0 border-black ${style.studBg}`}
                    />
                    <span
                      className={`h-1.5 w-3.5 rounded-t-sm border-2 border-b-0 border-black ${style.studBg}`}
                    />
                  </div>

                  {/* Top Row: Field Name + Type Pill */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 mb-0.5">
                        <span
                          className={`rounded border border-black px-1 py-0.2 font-mono text-[9px] font-extrabold uppercase ${
                            field.target === 'request' ? 'bg-white' : 'bg-black text-white'
                          }`}
                        >
                          {field.target === 'request' ? 'REQ' : 'RES'}
                        </span>
                        {hasAmbiguity && (
                          <span
                            className="inline-flex items-center gap-0.5 rounded border border-black bg-[#FEF08A] px-1 py-0.2 text-[9px] font-bold"
                            title={field.ambiguityNote || `Confidence: ${field.confidence}`}
                          >
                            <AlertTriangle className="h-2.5 w-2.5" />
                            <span>{field.confidence}</span>
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-xs font-extrabold text-black break-all">
                        {formatBlockName(field)}
                      </div>
                    </div>

                    <span className="shrink-0 rounded-lg border-2 border-black bg-white px-2 py-0.5 font-mono text-[11px] font-extrabold text-black shadow-[2px_2px_0px_#000]">
                      {style.symbol}
                    </span>
                  </div>

                  {/* Bottom Row: Required/Optional Status + Nullable Pill */}
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1.5">
                    <span
                      className={`inline-flex items-center rounded-full border-2 border-black px-2 py-0.5 text-[10px] font-extrabold ${
                        field.required ? 'bg-black text-white' : 'bg-white text-black'
                      }`}
                    >
                      {field.required ? 'Required' : 'Optional'}
                    </span>

                    <div className="flex items-center gap-1.5">
                      <span className="rounded-md border border-black/40 bg-white/70 px-1.5 py-0.5 font-mono text-[10px] font-bold">
                        {style.label}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onUpdateField(idx, { nullable: !field.nullable });
                        }}
                        className={`rounded-full border-2 border-black px-2 py-0.5 text-[10px] font-extrabold transition-colors cursor-pointer ${
                          field.nullable
                            ? 'bg-[#FFADAD] text-black shadow-[1px_1px_0px_#000]'
                            : 'bg-white/85 text-neutral-700 hover:bg-white'
                        }`}
                        title="Toggle Nullable"
                      >
                        {field.nullable ? 'Nullable ✓' : 'Non-null'}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
