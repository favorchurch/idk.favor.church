// LOCAL DEVELOPMENT ONLY. A deterministic stand-in for the model, for the dev server and the
// end-to-end journeys. It is a mock provider (`kind: 'mock'`), so the model gateway accepts it only
// where live calls are off; it never reaches a network and no credential exists here.
//
// It answers by what the request is for and by plain word matching on the person's last message,
// so a journey can steer it: "is broken" drafts an issue request, a question is answered from the
// articles the service retrieved (the stand-in quotes their summaries), anything about the weather
// is declined. Replies stream slowly enough that "stop" can be pressed part-way.
import { ModelAbortedError } from '../../src/model-gateway/errors.js';
import { streamPieces } from '../../src/model-gateway/mock-provider.js';
import type { ModelProvider, ModelRequest, ModelResult, ModelStreamOptions } from '../../src/model-gateway/types.js';
import { DRAFT_PURPOSE, SCOPE_PURPOSE } from '../../src/service/ask-rock/prompts.js';
import { ANSWER_PURPOSE } from '../../src/service/idk/ask/prompts.js';

const UNRELATED = /\b(weather|joke|poem|recipe)\b/i;
const BROKEN = /\b(broken|not working|isn't working|is wrong|error)\b/i;

const lastSaid = (request: ModelRequest) => request.input.filter((part) => part.role === 'staff').at(-1)?.text ?? '';
const hasDraft = (request: ModelRequest) => request.input.some((part) => part.role === 'untrusted-record' && part.text.startsWith('The current draft:'));

export interface DevModelOptions {
  /** Milliseconds between streamed pieces. */
  readonly paceMs?: number;
  /** Characters per streamed piece. */
  readonly chunk?: number;
}

export class DevModel implements ModelProvider {
  readonly kind = 'mock' as const;
  constructor(private readonly options: DevModelOptions = {}) {}

  complete(request: ModelRequest): Promise<ModelResult> {
    return Promise.resolve(this.#result(request));
  }

  async stream(request: ModelRequest, options: ModelStreamOptions): Promise<ModelResult> {
    const result = this.#result(request);
    for (const piece of streamPieces(result.text, this.options.chunk ?? 14)) {
      await new Promise((resolve) => setTimeout(resolve, this.options.paceMs ?? 90));
      if (options.signal?.aborted === true) throw new ModelAbortedError();
      await options.onDelta(piece);
    }
    return result;
  }

  #result(request: ModelRequest): ModelResult {
    const said = lastSaid(request);
    let text: string;
    if (request.purpose === SCOPE_PURPOSE) {
      text = JSON.stringify({ kind: UNRELATED.test(said) ? 'unrelated' : 'in_scope' });
    } else if (request.purpose === DRAFT_PURPOSE) {
      text = JSON.stringify(BROKEN.test(said) || hasDraft(request) ? draftIssue(said, hasDraft(request)) : { reply: 'Let me look that up.', templateId: null, fields: {}, unknowns: [] });
    } else if (request.purpose === ANSWER_PURPOSE) {
      text = answerFrom(request);
    } else {
      text = JSON.stringify({ mock: true, purpose: request.purpose, note: 'unscripted development stand-in' });
    }
    return { text, stopReason: 'end', usage: { inputTokens: 1, outputTokens: Math.ceil(text.length / 4) } };
  }
}

/** A complete general-issue draft, so the request can reach "ready for review". All synthetic. */
function draftIssue(said: string, existing: boolean) {
  if (existing) return { reply: 'Noted. The request beside this conversation has it.', templateId: 'general-issue', fields: {}, unknowns: [] };
  return {
    reply: 'That sounds like an issue for Tech. I drafted the request beside this conversation. Read it, change anything that is wrong, and submit it when it is right.',
    templateId: 'general-issue',
    fields: {
      title: 'Check-in page shows last week’s services',
      requester_team: 'Sam Sample, Synthetic Care Team',
      first_reported: 'Sam Sample, this morning',
      site_url: 'https://example.test/check-in',
      description: said.slice(0, 2000),
      severity: 'S2: a workaround is available',
    },
    unknowns: [],
  };
}

/** An answer that quotes what the service retrieved, so the sources it names are the ones used. */
function answerFrom(request: ModelRequest): string {
  const articles = request.input.filter((part) => part.role === 'untrusted-record' && part.text.startsWith('Article "'));
  const first = articles[0]?.text ?? '';
  const title = /^Article "([^"]+)"/.exec(first)?.[1] ?? 'the article';
  const passage = first.replace(/^Article "[^"]+" \([^)]+\): /, '').split('\n')[0] ?? '';
  return `From **${title}**: ${passage} That is what the article says today; open it for the steps, and B3 keeps it checked against its sources.`;
}
