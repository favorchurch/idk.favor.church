// What jsdom lacks that the client uses. Nothing here reaches a network: tests install the
// in-memory fake API with setFetch, and fetch itself is made to fail loudly if anything tries.
import { afterEach, vi } from 'vitest';

globalThis.fetch = (() => Promise.reject(new Error('Tests never reach a network.'))) as typeof fetch;

if (typeof window !== 'undefined') installDom();

function installDom() {
if (!window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}
class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as Record<string, unknown>).ResizeObserver ??= Observer;
(globalThis as Record<string, unknown>).IntersectionObserver ??= Observer;
window.scrollTo = (() => {}) as typeof window.scrollTo;
Element.prototype.scrollIntoView ??= function () {};
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.setAttribute('open', '');
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.removeAttribute('open');
  this.dispatchEvent(new Event('close'));
};
globalThis.requestAnimationFrame ??= ((fn: FrameRequestCallback) => setTimeout(() => fn(performance.now()), 0) as unknown as number);
globalThis.cancelAnimationFrame ??= ((id: number) => clearTimeout(id)) as typeof cancelAnimationFrame;
let blobs = 0;
URL.createObjectURL ??= () => `blob:test/${++blobs}`;
URL.revokeObjectURL ??= () => {};
}

afterEach(() => {
  vi.restoreAllMocks();
});
