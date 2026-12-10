// The host wrapper around Astra's <b3-pet> (public/b3, unmodified at ad0b298).
//
// Two kinds of movement, kept apart on purpose:
//   WORK      comes only from an authorized activity stream (applyActivity).
//   PRESENCE  is local company: the hatch, a wave hello, dozing off when the page has been
//             still, a wave when you come back. It never uses a work pose, and it is never
//             captioned or announced.
import { useEffect, useRef, useSyncExternalStore, type DetailedHTMLProps, type HTMLAttributes } from 'react';
import type { ActivityKind } from '../data/types';
import { CAPTION, current, subscribe, watch, type Snapshot } from '../services/activity';
import { actions, getState, useStore } from '../store/store';

interface PetElement extends HTMLElement {
  readonly state: string;
  play(key: string): boolean;
  react(): void;
  reset(): void;
  applyActivity(snapshot: Snapshot): boolean;
}

declare module 'react' {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      'b3-pet': DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & { paused?: '' | undefined };
    }
  }
}

/** The activity in effect for a context, or null. Idle is null: there is nothing to say about idle. */
export function useActivity(context: string): ActivityKind | null {
  return useSyncExternalStore(watch, () => current(context)?.kind ?? null);
}

export function activityCaption(kind: ActivityKind | null): string {
  return kind ? CAPTION[kind] : '';
}

interface Props {
  /** B3 renders only at whole multiples of its 96 x 94 grid. */
  scale?: 1 | 2 | 3;
  context: string;
  /** Keep company: hatch once, wave hello once a visit, doze when the page is still. */
  company?: boolean;
  /** Hold one pose. For state screens and the behaviour gallery, never for work. */
  pose?: string | null;
  /**
   * The compact width, in CSS pixels. Only ever a value from `compactWidth`, which keeps every
   * sprite pixel a whole number of device pixels. Anything else would blur Astra's art.
   */
  width?: number;
}

const DOZE_AFTER = 120_000;
let greeted = typeof location !== 'undefined' && new URLSearchParams(location.search).has('settled');

export function B3({ scale = 1, context, company = false, pose, width }: Props) {
  const ref = useRef<PetElement>(null);
  const paused = useStore((s) => s.b3.paused);

  useEffect(() => {
    const pet = ref.current;
    if (!pet) return;
    let alive = true;
    let working = false;
    let asleep = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const later = (fn: () => void, ms: number) => timers.push(setTimeout(fn, ms));
    let workTimer: ReturnType<typeof setTimeout> | undefined;
    let doze: ReturnType<typeof setTimeout> | undefined;
    let unsubscribe = () => {};

    const rest = pose ?? 'idle';

    const stir = () => {
      clearTimeout(doze);
      if (asleep && !working) {
        asleep = false;
        pet.play(rest);
        pet.react();
      }
      doze = setTimeout(() => {
        if (working) return;
        asleep = true;
        pet.play('sleep');
      }, DOZE_AFTER);
    };

    const apply = (snapshot: Snapshot) => {
      if (!pet.applyActivity(snapshot)) return;
      const ms = snapshot.expiresAt - Date.now();
      clearTimeout(workTimer);
      working = snapshot.kind !== 'idle' && ms > 0;
      asleep = false;
      // When the work ends, B3 goes back to what the page asked for, not to whatever it was miming.
      if (working) workTimer = setTimeout(() => ((working = false), pet.play(rest)), Math.min(ms, 30000));
      else pet.play(rest);
    };

    customElements.whenDefined('b3-pet').then(() => {
      if (!alive) return;
      pet.reset();
      pet.play(rest);
      if (company && !pose) {
        if (!getState().b3.hatched) {
          pet.play('hatch');
          // Spent the moment it starts, so leaving the page mid-hatch never replays it.
          actions.setB3({ hatched: true });
          greeted = true;
          later(() => {
            if (!working) pet.play('idle');
          }, 2450);
        } else if (!greeted) {
          // One wave when you arrive. Not on every page.
          greeted = true;
          later(() => {
            if (!working) pet.react();
          }, 500);
        }
      }
      unsubscribe = subscribe(context, apply);
      // A snapshot that arrived before this element mounted still applies.
      const snapshot = current(context);
      if (snapshot) apply(snapshot);
      if (company) {
        window.addEventListener('scroll', stir, { passive: true });
        window.addEventListener('pointerdown', stir, { passive: true });
        window.addEventListener('keydown', stir);
        stir();
      }
    });

    return () => {
      alive = false;
      unsubscribe();
      timers.forEach(clearTimeout);
      [workTimer, doze].forEach((t) => clearTimeout(t));
      window.removeEventListener('scroll', stir);
      window.removeEventListener('pointerdown', stir);
      window.removeEventListener('keydown', stir);
      // Navigation and context changes discard the old stream and its watermark.
      if (typeof pet.reset === 'function') pet.reset();
    };
  }, [context, company, pose]);

  return (
    <b3-pet
      ref={ref}
      className={`b3 b3--x${scale}`}
      style={width && width !== 96 ? { width: `${width}px` } : undefined}
      paused={paused ? '' : undefined}
    />
  );
}
