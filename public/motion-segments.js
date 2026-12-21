// Tratti di movimento di un filmato (senza DOM, così si prova da sola): dai riquadri seguiti (`tracks`) si ricavano
// gli intervalli in cui qualcosa si muove, da segnare sulla barra del lettore.

/**
 * `frames`: [[tempo in secondi, [riquadro, …]], …] in ordine di tempo; `gap`: oltre questo intervallo senza
 * riquadri il movimento si considera finito; `pad`: margine aggiunto prima e dopo ogni tratto (così un solo
 * fotogramma ha comunque una larghezza); `duration`: durata del filmato (i tratti restano dentro).
 * Restituisce [{ from, to }] in secondi, ordinati e senza sovrapposizioni.
 */
export function motionSegments(frames, { gap = 1, pad = 0.25, duration = Infinity } = {}) {
  const out = [];
  for (const [ts, boxes] of frames || []) {
    if (!Array.isArray(boxes) || !boxes.length || !Number.isFinite(ts)) continue;
    const last = out[out.length - 1];
    if (last && ts - last.to <= gap) last.to = ts;
    else out.push({ from: ts, to: ts });
  }
  const padded = out.map((s) => ({ from: Math.max(0, s.from - pad), to: Math.min(duration, s.to + pad) }));
  const merged = [];
  for (const s of padded) {
    if (s.to <= s.from) continue;
    const last = merged[merged.length - 1];
    if (last && s.from <= last.to) last.to = Math.max(last.to, s.to);
    else merged.push({ ...s });
  }
  return merged;
}
