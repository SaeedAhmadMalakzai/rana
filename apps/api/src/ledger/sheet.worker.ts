import { parentPort, workerData } from 'node:worker_threads';
import { parseSheet, SHEET_TASK, SheetError, type SheetReply } from './sheet-parse';

/**
 * Worker-thread entry for src/ledger/sheet.ts (SEC-3): parses one uploaded file
 * and posts the rows back. Runs with a time limit and resourceLimits; the parent
 * terminates it after the reply.
 */
const input = workerData as { task?: string; bytes?: Uint8Array } | null;
if (parentPort && input?.task === SHEET_TASK && input.bytes) {
  let reply: SheetReply;
  try {
    reply = { ok: true, rows: parseSheet(Buffer.from(input.bytes.buffer, input.bytes.byteOffset, input.bytes.byteLength)) };
  } catch (err) {
    reply = { ok: false, message: err instanceof SheetError ? err.message : 'The file could not be read.' };
  }
  parentPort.postMessage(reply);
}
