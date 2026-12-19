// A file taken off, or tried again, leaves no copy on the service that nobody will send.
import { describe, expect, it } from 'vitest';
import { setFetch } from '../src/api/http';
import { again, fromFile, play } from '../src/services/attachments';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const tick = () => new Promise((r) => setTimeout(r, 5));

function service() {
  const calls: { method: string; path: string }[] = [];
  let release: (() => void) | null = null;
  let hold = false;
  setFetch(async (input, init) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    calls.push({ method, path: input });
    if (method === 'POST' && input.endsWith('/v1/attachments')) {
      if (hold) await new Promise<void>((done) => (release = done));
      return json(201, { id: 'srv-1', uploadUrl: '/v1/attachments/srv-1/content', keptUntil: '2027-01-30' });
    }
    if (method === 'PUT') return json(503, { error: 'unavailable' });
    if (method === 'DELETE') return json(200, {});
    return json(404, { error: 'not_found' });
  });
  return { calls, holdReserve: () => (hold = true), release: () => release?.() };
}

describe('a file taken off while its reservation is on its way', () => {
  it('deletes the reservation once it arrives', async () => {
    const svc = service();
    svc.holdReserve();
    const a = fromFile(new File(['hello'], 'notes.txt', { type: 'text/plain' }));
    const cancel = play(a, () => {}, async () => 'conv-1');
    await tick();
    cancel();
    svc.release();
    await tick();
    expect(svc.calls.filter((c) => c.method === 'PUT')).toHaveLength(0);
    expect(svc.calls.filter((c) => c.method === 'DELETE').map((c) => c.path)).toEqual(['/v1/attachments/srv-1']);
  });
});

describe('a failed upload tried again', () => {
  it('deletes the first try’s copy before starting over', async () => {
    const svc = service();
    const a = fromFile(new File(['hello'], 'notes.txt', { type: 'text/plain' }));
    play(a, () => {}, async () => 'conv-1');
    await tick();
    await tick();
    again(a);
    await tick();
    expect(svc.calls.filter((c) => c.method === 'DELETE').map((c) => c.path)).toEqual(['/v1/attachments/srv-1']);
  });
});
