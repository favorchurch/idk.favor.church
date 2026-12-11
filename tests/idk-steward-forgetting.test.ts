import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgliteDatabase } from '../src/adapters/postgres/pglite-database.js';
import { FORGET_TEXT } from '../src/service/idk/jobs/queue.js';

// Traceable, not recorded: finished Bananabot text keeps a digest and a length, never the words.
let db: PgliteDatabase;
beforeAll(async () => { db = await PgliteDatabase.create(); });
afterAll(async () => db.close());

describe("Bananabot's finished text", () => {
  it('is replaced by a digest and a length, and other fields stay', async () => {
    const [row] = await db.admin<{ p: Record<string, unknown> }>(
      `SELECT ${FORGET_TEXT.replaceAll('payload', 'p.payload')} AS p FROM (SELECT $1::jsonb AS payload) p`,
      [JSON.stringify({ text: 'A synthetic follow-up, with a name: Ana.', receiptId: 'r1' })]);
    expect(row?.p).toEqual({
      receiptId: 'r1',
      textDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
      textLength: 40,
    });
    expect(JSON.stringify(row?.p)).not.toContain('Ana');
  });

  it('leaves a payload without text alone', async () => {
    const [row] = await db.admin<{ p: Record<string, unknown> }>(
      `SELECT ${FORGET_TEXT.replaceAll('payload', 'p.payload')} AS p FROM (SELECT $1::jsonb AS payload) p`,
      [JSON.stringify({ receiptId: 'r2' })]);
    expect(row?.p).toEqual({ receiptId: 'r2' });
  });
});
