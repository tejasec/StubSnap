import {
  safeRustIdent,
  singularize,
  toPascalCase,
  toSnakeCase,
} from '../naming.ts';
import type { NormalizedContractIR, SchemaNode } from '../types.ts';

function collectRustTypes(
  node: SchemaNode,
  suggestedName: string,
  blocks: string[],
  usedNames: Set<string>
): string {
  const uniqueName = (base: string): string => {
    let candidate = toPascalCase(base, 'ApiNode');
    let counter = 2;
    while (usedNames.has(candidate)) {
      candidate = `${toPascalCase(base, 'ApiNode')}${counter++}`;
    }
    usedNames.add(candidate);
    return candidate;
  };

  const resolveType = (n: SchemaNode, hint: string): string => {
    let baseType = 'serde_json::Value';

    if (n.type === 'string') baseType = 'String';
    else if (n.type === 'integer') baseType = 'i64';
    else if (n.type === 'number') baseType = 'f64';
    else if (n.type === 'boolean') baseType = 'bool';
    else if (n.type === 'enum') {
      if (n.enumValues.length > 0) {
        const enumName = uniqueName(hint);
        const variants = n.enumValues.map((val) => {
          const variantIdent = toPascalCase(val, 'Variant');
          const renameLine =
            variantIdent !== val ? `    #[serde(rename = ${JSON.stringify(val)})]\n` : '';
          return `${renameLine}    ${variantIdent},`;
        });
        blocks.push(
          [
            `#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]`,
            `pub enum ${enumName} {`,
            variants.join('\n'),
            `}`,
          ].join('\n')
        );
        baseType = enumName;
      } else {
        baseType = 'String';
      }
    } else if (n.type === 'array') {
      if (n.itemSchema) {
        const inner = resolveType(n.itemSchema, singularize(hint));
        baseType = `Vec<${inner}>`;
      } else {
        baseType = 'Vec<serde_json::Value>';
      }
    } else if (n.type === 'object') {
      if (n.children.length === 0) {
        baseType = 'serde_json::Value';
      } else {
        const structName = uniqueName(hint);
        const fieldLines: string[] = [];
        for (const child of n.children) {
          const { ident, needsRename } = safeRustIdent(child.name);
          const childType = resolveType(
            child,
            `${structName}${toPascalCase(child.name)}`
          );
          const isOptional = !child.required || child.nullable;
          const wrappedType = isOptional ? `Option<${childType}>` : childType;

          if (child.ambiguityNote) {
            fieldLines.push(`    /// Note: ${child.ambiguityNote}`);
          }
          if (needsRename) {
            fieldLines.push(`    #[serde(rename = ${JSON.stringify(child.name)})]`);
          }
          if (isOptional) {
            fieldLines.push(
              `    #[serde(skip_serializing_if = "Option::is_none")]`
            );
          }
          fieldLines.push(`    pub ${ident}: ${wrappedType},`);
        }

        blocks.push(
          [
            `#[derive(Debug, Clone, Serialize, Deserialize)]`,
            `pub struct ${structName} {`,
            fieldLines.join('\n'),
            `}`,
          ].join('\n')
        );
        baseType = structName;
      }
    }

    return baseType;
  };

  return resolveType(node, suggestedName);
}

export function generateRustCode(ir: NormalizedContractIR): string {
  const blocks: string[] = [];
  const usedNames = new Set<string>();

  const header = [
    `// Generated deterministically by SpecForge from Normalized IR`,
    `// Endpoint: ${ir.method} ${ir.path}`,
    `use serde::{Deserialize, Serialize};`,
  ].join('\n');

  let reqStruct: string | null = null;
  if (ir.requestSchema) {
    reqStruct = collectRustTypes(
      ir.requestSchema,
      `${ir.contractName}Request`,
      blocks,
      usedNames
    );
  }

  let resStruct: string | null = null;
  if (ir.responseSchema) {
    resStruct = collectRustTypes(
      ir.responseSchema,
      `${ir.contractName}Response`,
      blocks,
      usedNames
    );
  }

  const fnName = toSnakeCase(ir.endpointTitle || ir.contractName, 'call_endpoint');
  const args: string[] = ['client: &reqwest::Client', 'base_url: &str'];
  if (ir.authType !== 'none') args.push('token: &str');
  for (const p of ir.params.filter((x) => x.location === 'path')) {
    const rustTy =
      p.type === 'integer' ? 'i64' : p.type === 'number' ? 'f64' : 'String';
    args.push(`${toSnakeCase(p.name)}: ${rustTy}`);
  }
  if (reqStruct) {
    args.push(`body: &${reqStruct}`);
  }

  const retType = resStruct ?? 'serde_json::Value';
  const methodCall = ir.method.toLowerCase();
  const pathStr = ir.path.replace(/\{([^}]+)\}/g, (_, name: string) => `{${toSnakeCase(name)}}`);

  const fnLines = [
    `pub async fn ${fnName}(`,
    `    ${args.join(',\n    ')}`,
    `) -> Result<${retType}, reqwest::Error> {`,
    `    let url = format!("{}${pathStr}", base_url);`,
    `    let req = client.${methodCall}(&url)`,
  ];

  if (ir.authType === 'bearer') {
    fnLines.push(`        .bearer_auth(token)`);
  } else if (ir.authType === 'api-key') {
    fnLines.push(`        .header("X-API-Key", token)`);
  }
  if (reqStruct && ir.method !== 'GET' && ir.method !== 'DELETE') {
    fnLines.push(`        .json(body)`);
  }
  fnLines.push(`        ;`);
  fnLines.push(`    req.send().await?.error_for_status()?.json::<${retType}>().await`);
  fnLines.push(`}`);

  blocks.push(fnLines.join('\n'));

  return `${header}\n\n${blocks.join('\n\n')}\n`;
}
