// Testi delle notifiche push, nella lingua scelta dal dispositivo (it, en, fr, de, es). Il server li prepara perché il
// telefono li mostra anche quando la pagina è chiusa.
const IDX = { it: 0, en: 1, fr: 2, de: 3, es: 4 };

const ROWS = {
  test: ['Notifica di prova: funziona!', 'Test notification: it works!', 'Notification d’essai : ça marche !', 'Testbenachrichtigung: Es funktioniert!', 'Notificación de prueba: ¡funciona!'],
  'ev.person': ['Persona rilevata', 'Person detected', 'Personne détectée', 'Person erkannt', 'Persona detectada'],
  'ev.vehicle': ['Veicolo rilevato', 'Vehicle detected', 'Véhicule détecté', 'Fahrzeug erkannt', 'Vehículo detectado'],
  'ev.pet': ['Animale rilevato', 'Pet detected', 'Animal détecté', 'Tier erkannt', 'Mascota detectada'],
  'ev.face': ['Volto rilevato', 'Face detected', 'Visage détecté', 'Gesicht erkannt', 'Rostro detectado'],
  'ev.package': ['Pacco rilevato', 'Package detected', 'Colis détecté', 'Paket erkannt', 'Paquete detectado'],
  'ev.motion': ['Movimento', 'Motion', 'Mouvement', 'Bewegung', 'Movimiento'],
  'ev.visitor': ['Qualcuno ha suonato il campanello', 'Someone rang the doorbell', 'Quelqu’un a sonné', 'Jemand hat geklingelt', 'Alguien ha tocado el timbre'],
  'ev.fire': ['Possibile incendio!', 'Possible fire!', 'Incendie possible !', 'Möglicher Brand!', '¡Posible incendio!'],
  'ev.flood': ['Possibile allagamento!', 'Possible flood!', 'Inondation possible !', 'Mögliche Überschwemmung!', '¡Posible inundación!'],
  'ev.known': ['{what}: {who}', '{what}: {who}', '{what} : {who}', '{what}: {who}', '{what}: {who}'],
  'al.disk-host': ['Spazio insufficiente sul server', 'Low space on the server', 'Espace insuffisant sur le serveur', 'Zu wenig Platz auf dem Server', 'Poco espacio en el servidor'],
  'al.disk-host.body': ['Restano {free} ({pct}%).', '{free} left ({pct}%).', 'Il reste {free} ({pct} %).', 'Noch {free} frei ({pct} %).', 'Quedan {free} ({pct} %).'],
  'al.disk-archive': ['Spazio insufficiente nell’archivio', 'Low space in the archive', 'Espace insuffisant dans l’archive', 'Zu wenig Platz im Archiv', 'Poco espacio en el archivo'],
  'al.cam-offline': ['{cam} è offline', '{cam} is offline', '{cam} est hors ligne', '{cam} ist offline', '{cam} está sin conexión'],
  'al.cam-offline.body': ['La telecamera non risponde.', 'The camera is not responding.', 'La caméra ne répond pas.', 'Die Kamera antwortet nicht.', 'La cámara no responde.'],
  'al.cam-online': ['{cam} è di nuovo online', '{cam} is back online', '{cam} est de nouveau en ligne', '{cam} ist wieder online', '{cam} vuelve a estar en línea'],
  'al.battery-low': ['Batteria scarica: {cam}', 'Low battery: {cam}', 'Batterie faible : {cam}', 'Akku schwach: {cam}', 'Batería baja: {cam}'],
  'al.battery-low.body': ['Rimane il {percent}%.', '{percent}% left.', 'Il reste {percent} %.', 'Noch {percent} %.', 'Queda el {percent} %.'],
  'al.archive-down': ['Archivio non raggiungibile', 'Archive unreachable', 'Archive injoignable', 'Archiv nicht erreichbar', 'Archivo inaccesible'],
  'al.archive-down.body': ['I filmati vecchi non si possono spostare.', 'Old clips cannot be moved.', 'Les anciennes vidéos ne peuvent pas être déplacées.', 'Alte Videos können nicht verschoben werden.', 'Los vídeos antiguos no se pueden mover.'],
  'al.backup.failed': ['Copia di sicurezza non riuscita', 'Backup failed', 'Échec de la sauvegarde', 'Sicherung fehlgeschlagen', 'La copia de seguridad ha fallado'],
  'al.backup.old': ['Nessuna copia di sicurezza recente', 'No recent backup', 'Aucune sauvegarde récente', 'Keine aktuelle Sicherung', 'Sin copia de seguridad reciente'],
  'al.cert': ['Certificato HTTPS in scadenza', 'HTTPS certificate expiring', 'Certificat HTTPS bientôt expiré', 'HTTPS-Zertifikat läuft ab', 'Certificado HTTPS a punto de caducar'],
  'al.cert.body': ['Scade tra {days} giorni.', 'Expires in {days} days.', 'Expire dans {days} jours.', 'Läuft in {days} Tagen ab.', 'Caduca en {days} días.'],
  'al.cert.expired': ['Certificato HTTPS scaduto', 'HTTPS certificate expired', 'Certificat HTTPS expiré', 'HTTPS-Zertifikat abgelaufen', 'Certificado HTTPS caducado'],
  'al.error': ['Errore del programma', 'Program error', 'Erreur du programme', 'Programmfehler', 'Error del programa'],
};

export const LANGS = Object.keys(IDX);
export const langOf = (l) => (l in IDX ? l : 'it');

export function tr(lang, key, vars) {
  const e = ROWS[key];
  let s = e ? e[IDX[langOf(lang)]] ?? e[1] : key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v ?? ''));
  return s;
}

const bytes = (b) => (b >= 1e12 ? `${(b / 1e12).toFixed(2)} TB` : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(0, Math.round(b / 1e6))} MB`);

/**
 * Titolo e testo di una notifica per un evento. `who` = nomi dei soggetti riconosciuti (solo per chi può vederli),
 * `plate` = targa.
 */
export function eventText(lang, ev, { who = [], plate = null } = {}) {
  const what = tr(lang, `ev.${ev.kind}`);
  let body = who.length ? tr(lang, 'ev.known', { what, who: who.join(', ') }) : what;
  if (plate) body += ` · ${plate}`;
  return { title: ev.camName || 'Argo', body };
}

/** Titolo e testo di una notifica per un allarme di sistema. */
export function alertText(lang, a) {
  const m = a.meta || {};
  const cam = a.camName || '';
  switch (a.type) {
    case 'disk-host':
    case 'disk-archive': return { title: tr(lang, `al.${a.type}`), body: tr(lang, 'al.disk-host.body', { free: bytes(m.free ?? 0), pct: m.pct ?? '?' }) };
    case 'cam-offline': return { title: tr(lang, 'al.cam-offline', { cam }), body: tr(lang, 'al.cam-offline.body') };
    case 'cam-online': return { title: tr(lang, 'al.cam-online', { cam }), body: '' };
    case 'battery-low': return { title: tr(lang, 'al.battery-low', { cam }), body: tr(lang, 'al.battery-low.body', { percent: m.percent }) };
    case 'archive-down': return { title: tr(lang, 'al.archive-down'), body: tr(lang, 'al.archive-down.body') };
    case 'backup': return { title: tr(lang, m.reason === 'old' ? 'al.backup.old' : 'al.backup.failed'), body: m.error || '' };
    case 'cert': return m.expired ? { title: tr(lang, 'al.cert.expired'), body: '' } : { title: tr(lang, 'al.cert'), body: tr(lang, 'al.cert.body', { days: m.days }) };
    case 'error': return { title: tr(lang, 'al.error'), body: m.text || '' };
    default: return { title: a.type, body: '' };
  }
}
