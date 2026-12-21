// Filtro dei rumori fissi (sibili, fruscio, rumore bianco, ronzio) dell'audio dei filmati, scelto per telecamera
// (cam.audioFilter: 'off' | 'light' | 'strong'). Si applica quando il filmato viene registrato; la voce resta in primo piano.
export const AUDIO_FILTER_LEVELS = ['off', 'light', 'strong'];

// afftdn stima il rumore costante dal segnale stesso (tn=1), quindi non serve un campione di "silenzio".
const CHAINS = {
  light: 'highpass=f=100,afftdn=nr=10:nf=-45:tn=1',
  strong: 'highpass=f=150,lowpass=f=7000,afftdn=nr=22:nf=-35:tn=1',
};

export const cleanAudioFilter = (v) => (AUDIO_FILTER_LEVELS.includes(v) ? v : 'off');

/** Il filtro come testo per ffmpeg (-af), o '' se spento. */
export const audioFilterChain = (cam) => CHAINS[cleanAudioFilter(cam?.audioFilter)] || '';

/** Parametro go2rtc (`#raw=-af …`) da accodare ai flussi ffmpeg con audio, o '' se il filtro è spento. */
export const go2rtcAudioFilter = (cam) => { const c = audioFilterChain(cam); return c ? `#raw=-af ${c}` : ''; };

/** Argomenti ffmpeg del filtro audio per una telecamera (vuoti se il filtro è spento). */
export function audioFilterArgs(cam) {
  const chain = CHAINS[cleanAudioFilter(cam?.audioFilter)];
  return chain ? ['-af', chain] : [];
}
