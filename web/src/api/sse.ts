// Server-sent events over fetch. EventSource cannot POST, so a turn is read from the response body
// as it arrives. Chunks are split wherever the network splits them: mid-line, mid-field, between
// "\r" and "\n", even inside a UTF-8 character. The parser holds what it has until a line ends.
//
// The format is the WHATWG event-stream one: `event:` names the event (default "message"), each
// `data:` line adds a line to the data, a blank line dispatches, a line starting ":" is a comment.

export interface SseEvent {
  event: string;
  data: string;
  id?: string;
}

export class SseParser {
  private buffer = '';
  private event = '';
  private data: string[] = [];
  private id: string | undefined;
  private sawCR = false;

  /** Feeds decoded text. Returns every event completed by it. */
  push(text: string): SseEvent[] {
    const out: SseEvent[] = [];
    for (const ch of text) {
      if (this.sawCR) {
        this.sawCR = false;
        if (ch === '\n') continue;
      }
      if (ch === '\r' || ch === '\n') {
        if (ch === '\r') this.sawCR = true;
        this.line(this.buffer, out);
        this.buffer = '';
      } else {
        this.buffer += ch;
      }
    }
    return out;
  }

  /** The stream ended. An event without its closing blank line is not dispatched (as in the spec). */
  end(): SseEvent[] {
    this.buffer = '';
    this.data = [];
    this.event = '';
    return [];
  }

  private line(line: string, out: SseEvent[]) {
    if (line === '') {
      if (this.data.length) out.push({ event: this.event || 'message', data: this.data.join('\n'), ...(this.id !== undefined ? { id: this.id } : {}) });
      this.data = [];
      this.event = '';
      return;
    }
    if (line.startsWith(':')) return;
    const colon = line.indexOf(':');
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') this.event = value;
    else if (field === 'data') this.data.push(value);
    else if (field === 'id' && !value.includes('\0')) this.id = value;
  }
}

/** Reads a streamed response body to the end, calling `onEvent` for each event, in order. */
export async function readSse(body: ReadableStream<Uint8Array>, onEvent: (e: SseEvent) => void): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      for (const e of parser.push(decoder.decode(value, { stream: true }))) onEvent(e);
    }
    for (const e of parser.push(decoder.decode())) onEvent(e);
    parser.end();
  } finally {
    reader.releaseLock();
  }
}
