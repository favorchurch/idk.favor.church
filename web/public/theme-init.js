// Runs synchronously before the application and styles paint. Keep in sync with app/theme.ts.
(() => {
  let stored = null;
  try { stored = localStorage.getItem('theme'); } catch { /* storage may be blocked */ }
  const embedded = new URLSearchParams(location.search).get('embed') === 'rock';
  const selected = stored === 'light' || stored === 'dark' || stored === 'system'
    ? stored : embedded ? 'system' : 'light';
  const dark = selected === 'dark' || (selected === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#22262c' : '#fef1e8');
})();
