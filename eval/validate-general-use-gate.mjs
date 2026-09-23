import { readFileSync } from 'node:fs';
import { validateGeneralUseGate } from './general-use-gate.mjs';

const [recordPath] = process.argv.slice(2);
if (!recordPath || process.argv.length !== 3) {
  console.error('Usage: node eval/validate-general-use-gate.mjs <approved-general-use-record.json>');
  process.exit(2);
}

try {
  validateGeneralUseGate(JSON.parse(readFileSync(recordPath, 'utf8')));
  console.log('General-use evaluation gate record is structurally complete. Review the referenced controlled evidence before promotion.');
} catch (error) {
  console.error(`General-use evaluation gate record rejected: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
