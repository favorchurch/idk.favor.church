import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { render } from './helpers';

type Availability = { reason: 'budget' | 'provider' | 'paused' | null; resetsAt: string };
const pending: { availability: Array<{ resolve: (a: Availability) => void; reject: (e: unknown) => void }> } = { availability: [] };

vi.mock('../src/api/client', () => ({
  usage: () => Promise.resolve({ percent: 10, resetsAt: new Date(Date.now() + 86_400_000).toISOString(), updatedAt: new Date().toISOString() }),
  usageAvailability: () => new Promise<Availability>((resolve, reject) => { pending.availability.push({ resolve, reject }); }),
}));

const { useUsage } = await import('../src/services/usage');

let seen: Availability | null | undefined;
function Probe({ on }: { on: boolean }) {
  seen = useUsage(on).availability;
  return null;
}

afterEach(() => { pending.availability = []; seen = undefined; });

describe('usage polling', () => {
  it('keeps the newest read when an older one answers last', async () => {
    const { unmount } = await render(<Probe on />);
    await act(async () => { window.dispatchEvent(new Event('idk:usage-changed')); });
    const [first, second] = pending.availability;
    const later = new Date(Date.now() + 86_400_000).toISOString();
    await act(async () => { second!.resolve({ reason: 'budget', resetsAt: later }); });
    await act(async () => { first!.resolve({ reason: null, resetsAt: later }); });
    expect(seen?.reason).toBe('budget');
    await unmount();
  });

  it('lets nothing land after usage is turned off', async () => {
    const { root, unmount } = await render(<Probe on />);
    await act(async () => { root.render(<Probe on={false} />); });
    await act(async () => { pending.availability[0]!.resolve({ reason: 'budget', resetsAt: new Date().toISOString() }); });
    expect(seen).toBeNull();
    await unmount();
  });

  it('drops a stop whose reset has passed when the next read fails', async () => {
    const { unmount } = await render(<Probe on />);
    await act(async () => { pending.availability[0]!.resolve({ reason: 'budget', resetsAt: new Date(Date.now() - 1000).toISOString() }); });
    expect(seen?.reason).toBe('budget');
    await act(async () => { window.dispatchEvent(new Event('idk:usage-changed')); });
    await act(async () => { pending.availability[1]!.reject(new Error('unavailable')); });
    expect(seen).toBeNull();
    await unmount();
  });
});
