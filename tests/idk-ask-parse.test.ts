// How idk reads the model's JSON answers. Synthetic text only.
import { describe, expect, it } from 'vitest';
import { DraftAnswerSchema, parseModelJson, ScopeAnswerSchema } from '../src/service/idk/ask/turns.js';

describe("reading a model's JSON answer", () => {
  it('reads an object wrapped in words or a fence', () => {
    const text = 'Sure, here it is:\n```json\n{"kind": "question"}\n```\nHope that helps.';
    expect(parseModelJson(text, ScopeAnswerSchema)).toEqual({ kind: 'question' });
  });

  it('forgives a draft that says nothing with nulls, numbers or an empty template id', () => {
    const text = JSON.stringify({ reply: 'Got it.', templateId: '', fields: { headcount: 200, urgent: true, notes: null }, unknowns: null });
    expect(parseModelJson(text, DraftAnswerSchema)).toEqual({
      reply: 'Got it.', templateId: null, fields: { headcount: '200', urgent: 'true' }, unknowns: [],
    });
  });

  it('reads fields that come as a list of key and value, keeping the first of a repeated key', () => {
    const text = JSON.stringify({ reply: 'Noted.', templateId: 't', fields: [{ key: 'summary', value: 'It broke' }, { key: 'summary', value: 'later' }, { key: 'count', value: '3' }], unknowns: [] });
    expect(parseModelJson(text, DraftAnswerSchema)).toMatchObject({ fields: { summary: 'It broke', count: '3' } });
  });

  it('says why it could not read an answer, without repeating any of it', () => {
    const reasons: string[] = [];
    const why = (reason: string) => reasons.push(reason);
    expect(parseModelJson('', ScopeAnswerSchema, why)).toBeNull();
    expect(parseModelJson('synthetic secret words', ScopeAnswerSchema, why)).toBeNull();
    expect(parseModelJson('{synthetic secret words}', ScopeAnswerSchema, why)).toBeNull();
    expect(parseModelJson('{"kind": "synthetic secret words"}', ScopeAnswerSchema, why)).toBeNull();
    expect(parseModelJson('{"templateId": null}', DraftAnswerSchema, why)).toBeNull();
    expect(reasons.slice(0, 3)).toEqual(['empty', 'no_object', 'not_json']);
    expect(reasons[3]).toMatch(/^schema kind:/);
    expect(reasons[4]).toMatch(/^schema reply:/);
    expect(reasons.join(' ')).not.toMatch(/synthetic secret words/);
  });
});
