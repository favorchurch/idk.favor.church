import { useEffect, useState } from 'react';

export type Theme = 'light' | 'dark' | 'system';
export type Colour = 'light' | 'dark';
const choices: Theme[] = ['light', 'dark', 'system'];
export const choice = (value: string | null): Theme => choices.includes(value as Theme) ? value as Theme : 'light';
export const resolveTheme = (value: Theme, dark: boolean): Colour => value === 'system' ? (dark ? 'dark' : 'light') : value;
export const rockOrigin = (host: string): string | null => ({
  'idk-preview.favor.church': 'https://rock-preview.favor.church',
  'b3-preview.favor.church': 'https://rock-preview.favor.church',
  'b3.favor.church': 'https://rock.favor.church',
} as Record<string, string>)[host] ?? null;
export function validThemeMessage(event: MessageEvent, parent: Window, origin: string): event is MessageEvent<{ type: string; version: number; value: Colour }> {
  const data: unknown = event.data;
  if (event.origin !== origin || event.source !== parent || !data || typeof data !== 'object') return false;
  const message = data as Record<string, unknown>;
  return message.type === 'idk:theme' && message.version === 1 && (message.value === 'light' || message.value === 'dark');
}
function read(): Theme {
  try { return choice(localStorage.getItem('theme')); } catch { return 'light'; }
}
function apply(value: Colour) {
  document.documentElement.dataset.theme = value;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', value === 'dark' ? '#22262c' : '#fef1e8');
}

export function listenToRock(parent: Window, origin: string): () => void {
  const receive = (event: MessageEvent) => { if (validThemeMessage(event, parent, origin)) apply(event.data.value); };
  window.addEventListener('message', receive);
  parent.postMessage({ type: 'idk:theme-ready', version: 1 }, origin);
  return () => window.removeEventListener('message', receive);
}

export function useTheme(embed: boolean) {
  const [selected, setSelected] = useState<Theme>(read);
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    if (embed) {
      const origin = rockOrigin(location.hostname);
      if (!origin || window.parent === window) return;
      return listenToRock(window.parent, origin);
    }
    const paint = () => apply(resolveTheme(selected, media.matches));
    const storage = (event: StorageEvent) => { if (event.key === 'theme' || event.key === null) setSelected(read()); };
    paint();
    media.addEventListener('change', paint);
    window.addEventListener('storage', storage);
    return () => { media.removeEventListener('change', paint); window.removeEventListener('storage', storage); };
  }, [embed, selected]);
  function cycle() {
    const next = choices[(choices.indexOf(selected) + 1) % choices.length]!;
    try { localStorage.setItem('theme', next); } catch { /* retain choice for this page */ }
    setSelected(next);
  }
  return { selected, cycle, next: choices[(choices.indexOf(selected) + 1) % choices.length]! };
}
