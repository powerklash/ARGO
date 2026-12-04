// Errori del browser e stato dei riquadri video, da allegare al bug report. Va importato per primo da app.js.
const MAX = 60;
const entries = [];
const add = (text) => {
  entries.push(`${new Date().toISOString()} ${String(text).slice(0, 400)}`);
  if (entries.length > MAX) entries.shift();
};

addEventListener('error', (e) => add(`error: ${e.message} (${e.filename?.split('/').pop()}:${e.lineno})`));
addEventListener('unhandledrejection', (e) => add(`rejection: ${e.reason?.stack || e.reason}`));
for (const method of ['warn', 'error']) {
  const original = console[method].bind(console);
  console[method] = (...args) => { original(...args); add(`${method}: ${args.map((a) => a?.message || a).join(' ')}`); };
}

export function clientReport() {
  return {
    browser: navigator.userAgent,
    language: navigator.language,
    window: `${innerWidth}x${innerHeight} @${devicePixelRatio}`,
    secureContext: isSecureContext,
    floatingWindow: !!document.pictureInPictureElement,
    tiles: [...document.querySelectorAll('.tile')].map((tile) => {
      const v = tile.querySelector('video');
      return {
        cam: tile.dataset.id,
        live: tile.classList.contains('live'),
        mode: tile.querySelector('.mode')?.textContent || '',
        quality: tile.dataset.quality,
        paused: !!tile.dataset.paused,
        retries: Number(tile.dataset.fails || 0),
        video: v ? `${v.videoWidth}x${v.videoHeight}, state ${v.readyState}, frames ${v.getVideoPlaybackQuality?.().totalVideoFrames ?? '?'}` : 'none',
      };
    }),
    log: entries,
  };
}
