import { singularize, toPascalCase } from '../naming.ts';
import type { NormalizedContractIR, SchemaNode } from '../types.ts';

function buildZodExpr(
  node: SchemaNode,
  suggestedName: string,
  blocks: string[],
  usedNames: Set<string>,
  isProperty = false
): string {
  const uniqueSchemaName = (base: string): string => {
    let candidate = `${toPascalCase(base, 'Schema')}Schema`;
    let counter = 2;
    while (usedNames.has(candidate)) {
      candidate = `${toPascalCase(base, 'Schema')}${counter++}Schema`;
    }
    usedNames.add(candidate);
    return candidate;
  };

  let expr = 'z.unknown()';

  if (node.type === 'string') {
    expr = 'z.string()';
    if (node.format === 'email') expr += '.email()';
    else if (node.format === 'uuid') expr += '.uuid()';
    else if (node.format === 'uri') expr += '.url()';
    else if (node.format === 'date-time') expr += '.datetime({ offset: true })';
    else if (node.format === 'currency') expr += '.regex(/^[A-Z]{3}$/)';
  } else if (node.type === 'integer') {
    expr = 'z.number().int()';
    if (node.minValue !== null) expr += `.min(${node.minValue})`;
    if (node.maxValue !== null) expr += `.max(${node.maxValue})`;
  } else if (node.type === 'number') {
    expr = 'z.number()';
    if (node.minValue !== null) expr += `.min(${node.minValue})`;
    if (node.maxValue !== null) expr += `.max(${node.maxValue})`;
  } else if (node.type === 'boolean') {
    expr = 'z.boolean()';
  } else if (node.type === 'enum') {
    if (node.enumValues.length > 0) {
      const tuple = node.enumValues.map((v) => JSON.stringify(v)).join(', ');
      expr = `z.enum([${tuple}])`;
    } else {
      expr = 'z.string()';
    }
  } else if (node.type === 'array') {
    if (node.itemSchema) {
      const itemExpr = buildZodExpr(
        node.itemSchema,
        singularize(suggestedName),
        blocks,
        usedNames,
        false
      );
      expr = `z.array(${itemExpr})`;
    } else {
      expr = 'z.array(z.unknown())';
    }
  } else if (node.type === 'object') {
    if (node.children.length === 0) {
      expr = 'z.record(z.unknown())';
    } else {
      const schemaVar = uniqueSchemaName(suggestedName);
      const propLines: string[] = [];
      for (const child of node.children) {
        const childExpr = buildZodExpr(
          child,
          `${suggestedName}${toPascalCase(child.name)}`,
          blocks,
          usedNames,
          true
        );
        propLines.push(`  ${JSON.stringify(child.name)}: ${childExpr},`);
      }
      blocks.push(
        `export const ${schemaVar} = z.object({\n${propLines.join('\n')}\n});`
      );
      expr = schemaVar;
    }
  }

  if (node.nullable) {
    expr += '.nullable()';
  }
  if (isProperty && !node.required) {
    expr += '.optional()';
  }
  return expr;
}

export function generateZodCode(ir: NormalizedContractIR): string {
  const blocks: string[] = [];
  const usedNames = new Set<string>();

  const header = [
    `// Generated deterministically by SpecForge from Normalized IR`,
    `// Endpoint: ${ir.method} ${ir.path}`,
    `import { z } from 'zod';`,
  ].join('\n');

  let reqSchemaVar: string | null = null;
  if (ir.requestSchema) {
    reqSchemaVar = buildZodExpr(
      ir.requestSchema,
      `${ir.contractName}Request`,
      blocks,
      usedNames
    );
    blocks.push(
      `export type ${ir.contractName}Request = z.infer<typeof ${reqSchemaVar}>;`
    );
  }

  let resSchemaVar: string | null = null;
  if (ir.responseSchema) {
    resSchemaVar = buildZodExpr(
      ir.responseSchema,
      `${ir.contractName}Response`,
      blocks,
      usedNames
    );
    blocks.push(
      `export type ${ir.contractName}Response = z.infer<typeof ${resSchemaVar}>;`
    );
  }

  const validatorVar = resSchemaVar ?? reqSchemaVar;
  if (validatorVar) {
    blocks.push(
      [
        `export function validate${ir.contractName}(payload: unknown) {`,
        `  return ${validatorVar}.safeParse(payload);`,
        `}`,
      ].join('\n')
    );
  }

  return `${header}\n\n${blocks.join('\n\n')}\n`;
}
