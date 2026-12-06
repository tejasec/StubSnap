import type { NormalizedContractIR, TargetLanguage } from '../types.ts';
import { generateFunctionCallingSchemas } from './functionCallingGen.ts';
import {
  buildMcpToolObject,
  generateMcpToolDefinition,
} from './mcpGen.ts';
import { generateRustCode } from './rustGen.ts';
import { generateTypeScript } from './typescriptGen.ts';
import { generateZodCode } from './zodGen.ts';

export {
  buildMcpToolObject,
  generateFunctionCallingSchemas,
  generateMcpToolDefinition,
  generateRustCode,
  generateTypeScript,
  generateZodCode,
};

export function compileContract(
  ir: NormalizedContractIR,
  language: TargetLanguage
): string {
  switch (language) {
    case 'typescript':
      return generateTypeScript(ir);
    case 'zod':
      return generateZodCode(ir);
    case 'rust':
      return generateRustCode(ir);
    case 'mcp':
      return generateMcpToolDefinition(ir);
    case 'function-calling':
      return generateFunctionCallingSchemas(ir);
    case 'ir':
      return JSON.stringify(ir, null, 2);
  }
}
