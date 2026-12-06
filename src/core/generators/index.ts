import type { NormalizedContractIR, TargetLanguage } from '../types.ts';
import { generateRustCode } from './rustGen.ts';
import { generateTypeScript } from './typescriptGen.ts';
import { generateZodCode } from './zodGen.ts';

export { generateRustCode, generateTypeScript, generateZodCode };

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
    case 'function-calling':
    case 'ir':
      return JSON.stringify(ir, null, 2);
  }
}
