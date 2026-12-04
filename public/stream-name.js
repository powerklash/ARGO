// Nome del flusso go2rtc da aprire per una telecamera. Le telecamere che trasmettono in H.265 (Eufy S340…) si vedono
// solo con un browser che lo decodifica: se questo non lo fa, si apre la variante "_h264", che go2rtc/ffmpeg converte
// al volo (solo finché qualcuno guarda quella telecamera).
const HEVC_TYPES = ['video/mp4; codecs="hvc1.1.6.L93.B0"', 'video/mp4; codecs="hev1.1.6.L93.B0"'];

/** Vero se il browser sa decodificare HEVC/H.265 (MSE, oppure riproduzione nativa come su iPhone e Safari). */
export function canDecodeHevc() {
  try {
    if (typeof MediaSource !== 'undefined' && HEVC_TYPES.some((ty) => MediaSource.isTypeSupported(ty))) return true;
    if (typeof ManagedMediaSource !== 'undefined' && HEVC_TYPES.some((ty) => ManagedMediaSource.isTypeSupported(ty))) return true;
    const v = document.createElement('video');
    return HEVC_TYPES.some((ty) => v.canPlayType(ty) !== '');
  } catch {
    return false;
  }
}
let hevcOk = null;

/** `quality`: main | sub | talk. `withAudio`: variante con audio Opus (non per talk). */
export function streamName(cam, quality, withAudio = false) {
  const id = cam.id;
  if (quality !== 'talk' && cam.video === 'hevc' && !(hevcOk ??= canDecodeHevc())) return `${id}_${quality}_h264`; // già con audio Opus
  return quality === 'talk' ? `${id}_talk` : `${id}_${quality}${withAudio ? '_a' : ''}`;
}
