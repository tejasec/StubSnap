import {
  safeTsPropName,
  singularize,
  toCamelCase,
  toPascalCase,
} from '../naming.ts';
import type { NormalizedContractIR, SchemaNode } from '../types.ts';

function collectTypeBlocks(
  node: SchemaNode,
  suggestedName: string,
  blocks: string[],
  usedNames: Set<string>
): string {
  const uniqueName = (base: string): string => {
    let candidate = toPascalCase(base, 'Node');
    let counter = 2;
    while (usedNames.has(candidate)) {
      candidate = `${toPascalCase(base, 'Node')}${counter++}`;
    }
    usedNames.add(candidate);
    return candidate;
  };

  const resolveExpr = (n: SchemaNode, hint: string): string => {
    let baseExpr = 'unknown';

    if (n.type === 'string') baseExpr = 'string';
    else if (n.type === 'number' || n.type === 'integer') baseExpr = 'number';
    else if (n.type === 'boolean') baseExpr = 'boolean';
    else if (n.type === 'enum') {
      if (n.enumValues.length > 0) {
        const typeName = uniqueName(hint);
        const literals = n.enumValues.map((v) => JSON.stringify(v)).join(' | ');
        blocks.push(`export type ${typeName} = ${literals};`);
        baseExpr = typeName;
      } else {
        baseExpr = 'string';
      }
    } else if (n.type === 'array') {
      if (n.itemSchema) {
        const itemType = resolveExpr(
          n.itemSchema,
          singularize(hint)
        );
        baseExpr = itemType.includes(' ') || itemType.includes('|')
          ? `Array<${itemType}>`
          : `${itemType}[]`;
      } else {
        baseExpr = 'unknown[]';
      }
    } else if (n.type === 'object') {
      if (n.children.length === 0) {
        baseExpr = 'Record<string, unknown>';
      } else {
        const ifaceName = uniqueName(hint);
        const lines: string[] = [];
        for (const child of n.children) {
          const propKey = safeTsPropName(child.name);
          const optMark = child.required ? '' : '?';
          const childType = resolveExpr(
            child,
            `${ifaceName}${toPascalCase(child.name)}`
          );
          if (child.description || child.ambiguityNote) {
            const comment = [child.description, child.ambiguityNote]
              .filter(Boolean)
              .join(' — ');
            lines.push(`  /** ${comment.replace(/\*\//g, '* /')} */`);
          }
          lines.push(`  ${propKey}${optMark}: ${childType};`);
        }
        blocks.push(`export interface ${ifaceName} {\n${lines.join('\n')}\n}`);
        baseExpr = ifaceName;
      }
    }

    if (n.nullable && baseExpr !== 'unknown') {
      return `${baseExpr} | null`;
    }
    return baseExpr;
  };

  return resolveExpr(node, suggestedName);
}

function buildParamsInterface(ir: NormalizedContractIR): {
  code: string;
  hasParams: boolean;
} {
  if (ir.params.length === 0) return { code: '', hasParams: false };
  const lines = ir.params.map((p) => {
    const tsType =
      p.type === 'integer' || p.type === 'number'
        ? 'number'
        : p.type === 'boolean'
          ? 'boolean'
          : 'string';
    const opt = p.required ? '' : '?';
    const note = p.redacted ? ' // sensitive credential (redacted)' : '';
    return `  ${safeTsPropName(p.name)}${opt}: ${tsType};${note}`;
  });
  return {
    code: `export interface ${ir.contractName}Params {\n${lines.join('\n')}\n}`,
    hasParams: true,
  };
}

function buildFetchClient(
  ir: NormalizedContractIR,
  reqTypeName: string | null,
  resTypeName: string | null,
  hasParams: boolean
): string {
  const fnName = toCamelCase(ir.endpointTitle || ir.contractName, 'callEndpoint');
  const pathParams = ir.params.filter((p) => p.location === 'path');
  const queryParams = ir.params.filter((p) => p.location === 'query');
  const headerParams = ir.params.filter((p) => p.location === 'header');

  const args: string[] = [];
  if (hasParams) args.push(`params: ${ir.contractName}Params`);
  if (reqTypeName) args.push(`body: ${reqTypeName}`);
  args.push(
    `options?: { baseUrl?: string; token?: string; signal?: AbortSignal }`
  );

  const lines: string[] = [];
  lines.push(`  const base = options?.baseUrl ?? ${JSON.stringify(ir.baseUrl)};`);

  let pathExpr = JSON.stringify(ir.path);
  if (pathParams.length > 0) {
    let template = ir.path;
    for (const p of pathParams) {
      template = template.replace(
        `{${p.name}}`,
        `\${encodeURIComponent(String(params[${JSON.stringify(p.name)}]))}`
      );
    }
    pathExpr = `\`${template}\``;
  }
  lines.push(`  const url = new URL(${pathExpr}, base);`);

  for (const qp of queryParams) {
    const accessor = `params[${JSON.stringify(qp.name)}]`;
    lines.push(
      `  if (${accessor} !== undefined) url.searchParams.set(${JSON.stringify(qp.name)}, String(${accessor}));`
    );
  }

  lines.push(`  const headers: Record<string, string> = {`);
  if (reqTypeName) {
    lines.push(`    'Content-Type': 'application/json',`);
  }
  lines.push(`    Accept: 'application/json',`);
  for (const hp of headerParams) {
    if (hp.redacted) {
      if (ir.authType === 'bearer') {
        lines.push(
          `    ...(options?.token ? { Authorization: \`Bearer \${options.token}\` } : {}),`
        );
      } else {
        lines.push(
          `    ...(options?.token ? { ${JSON.stringify(hp.name)}: options.token } : {}),`
        );
      }
    } else {
      lines.push(
        `    ...(params[${JSON.stringify(hp.name)}] !== undefined ? { ${JSON.stringify(hp.name)}: String(params[${JSON.stringify(hp.name)}]) } : {}),`
      );
    }
  }
  if (headerParams.length === 0 && ir.authType === 'bearer') {
    lines.push(
      `    ...(options?.token ? { Authorization: \`Bearer \${options.token}\` } : {}),`
    );
  }
  lines.push(`  };`);
  lines.push('');
  lines.push(`  const response = await fetch(url.toString(), {`);
  lines.push(`    method: ${JSON.stringify(ir.method)},`);
  lines.push(`    headers,`);
  if (reqTypeName && ir.method !== 'GET' && ir.method !== 'DELETE') {
    lines.push(`    body: JSON.stringify(body),`);
  }
  lines.push(`    signal: options?.signal,`);
  lines.push(`  });`);
  lines.push('');
  lines.push(`  if (!response.ok) {`);
  lines.push(
    `    throw new Error(\`API Error \${response.status}: \${await response.text()}\`);`
  );
  lines.push(`  }`);
  const returnType = resTypeName ?? 'unknown';
  lines.push(`  return (await response.json()) as ${returnType};`);

  return [
    `export async function ${fnName}(`,
    `  ${args.join(',\n  ')}`,
    `): Promise<${returnType}> {`,
    lines.join('\n'),
    `}`,
  ].join('\n');
}

export function generateTypeScript(ir: NormalizedContractIR): string {
  const blocks: string[] = [];
  const usedNames = new Set<string>();

  const header = [
    `// Generated deterministically by SpecForge from Normalized IR`,
    `// Endpoint: ${ir.method} ${ir.path} (Confidence: ${ir.overallConfidence}%)`,
  ].join('\n');

  const paramsBlock = buildParamsInterface(ir);
  if (paramsBlock.code) blocks.push(paramsBlock.code);

  let reqTypeName: string | null = null;
  if (ir.requestSchema) {
    reqTypeName = collectTypeBlocks(
      ir.requestSchema,
      `${ir.contractName}Request`,
      blocks,
      usedNames
    );
  }

  let resTypeName: string | null = null;
  if (ir.responseSchema) {
    resTypeName = collectTypeBlocks(
      ir.responseSchema,
      `${ir.contractName}Response`,
      blocks,
      usedNames
    );
  }

  if (ir.errorResponses.length > 0) {
    const union = ir.errorResponses
      .map(
        (e) =>
          `  | { status: ${e.status}; code: ${JSON.stringify(e.code)}; message: string }`
      )
      .join('\n');
    blocks.push(`export type ${ir.contractName}Error =\n${union};`);
  }

  blocks.push(
    buildFetchClient(ir, reqTypeName, resTypeName, paramsBlock.hasParams)
  );

  return `${header}\n\n${blocks.join('\n\n')}\n`;
}
