import { describe, expect, it, vi } from 'vitest';
import { choice, resolveTheme, rockOrigin, validThemeMessage, listenToRock } from '../src/app/theme';

describe('theme rules', () => {
  it('defaults to light, preserves the three choices, and follows the OS only for system', () => {
    expect(choice(null)).toBe('light');
    expect(choice('invalid')).toBe('light');
    for (const value of ['light', 'dark', 'system'] as const) expect(choice(value)).toBe(value);
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('system', true)).toBe('dark');
  });
  it('maps each deployment only to its Rock host and rejects all forged messages', () => {
    const origin = rockOrigin('idk-preview.favor.church')!;
    expect(rockOrigin('b3-preview.favor.church')).toBe('https://rock-preview.favor.church');
    expect(rockOrigin('b3.favor.church')).toBe('https://rock.favor.church');
    expect(rockOrigin('other.favor.church')).toBeNull();
    const parent = window;
    const event = (data: unknown, from = origin, source: MessageEventSource | null = parent) =>
      new MessageEvent('message', { data, origin: from, source });
    const message = { type: 'idk:theme', version: 1, value: 'dark' };
    expect(validThemeMessage(event(message), parent, origin)).toBe(true);
    expect(validThemeMessage(event(message, 'https://rock.favor.church'), parent, origin)).toBe(false);
    expect(validThemeMessage(event(message, origin, null), parent, origin)).toBe(false);
    expect(validThemeMessage(event({ ...message, version: 2 }), parent, origin)).toBe(false);
    expect(validThemeMessage(event({ ...message, type: 'other' }), parent, origin)).toBe(false);
    expect(validThemeMessage(event({ ...message, value: 'system' }), parent, origin)).toBe(false);
  });
  it('asks on each mount, follows the parent, and ignores forged updates', () => {
    const origin = rockOrigin('idk-preview.favor.church')!;
    const send = vi.fn();
    const parent = { postMessage: send } as unknown as Window;
    const deliver = (value: string, from = origin, source: MessageEventSource | null = parent) =>
      window.dispatchEvent(new MessageEvent('message', { origin: from, source, data: { type: 'idk:theme', version: 1, value } }));
    const stop = listenToRock(parent, origin);
    expect(send).toHaveBeenCalledWith({ type: 'idk:theme-ready', version: 1 }, origin);
    deliver('dark'); expect(document.documentElement.dataset.theme).toBe('dark');
    deliver('light', 'https://attacker.invalid'); expect(document.documentElement.dataset.theme).toBe('dark');
    deliver('light'); expect(document.documentElement.dataset.theme).toBe('light');
    stop(); deliver('dark'); expect(document.documentElement.dataset.theme).toBe('light');
    const stopAfterReload = listenToRock(parent, origin);
    expect(send).toHaveBeenCalledTimes(2);
    deliver('dark'); expect(document.documentElement.dataset.theme).toBe('dark');
    stopAfterReload();
  });
});
