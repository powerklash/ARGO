// Traduzioni del Registro (banner a sinistra), degli allarmi di sistema e dello zoom con la rotella.
import { add } from './i18n.js';

add({
  // zoom
  'zoom.reset': ['Torna a 1× (Esc)', 'Back to 1× (Esc)', 'Revenir à 1× (Échap)', 'Zurück auf 1× (Esc)', 'Volver a 1× (Esc)'],

  // Registro
  'j.title': ['Registro', 'Activity log', 'Journal', 'Protokoll', 'Registro'],
  'j.open': ['Apri il registro di eventi e allarmi', 'Open the log of events and alerts', 'Ouvrir le journal des événements et alertes', 'Protokoll der Ereignisse und Warnungen öffnen', 'Abrir el registro de eventos y alarmas'],
  'j.close': ['Chiudi il registro', 'Close the log', 'Fermer le journal', 'Protokoll schließen', 'Cerrar el registro'],
  'j.empty': ['Ancora niente da mostrare.', 'Nothing to show yet.', 'Rien à afficher pour le moment.', 'Noch nichts anzuzeigen.', 'Todavía no hay nada que mostrar.'],
  'j.f.events': ['Eventi', 'Events', 'Événements', 'Ereignisse', 'Eventos'],
  'j.f.motion': ['Movimento', 'Motion', 'Mouvement', 'Bewegung', 'Movimiento'],
  'j.f.alerts': ['Allarmi', 'Alerts', 'Alertes', 'Warnungen', 'Alarmas'],
  'j.search': ['Cerca: «cancello persona ieri», «batteria», «dopo le 18»', 'Search: “gate person yesterday”, “battery”, “after 6pm”', 'Chercher : « portail personne hier », « batterie »', 'Suchen: „Tor Person gestern“, „Akku“', 'Buscar: «puerta persona ayer», «batería»'],
  'j.search.label': ['Cerca nel registro', 'Search the log', 'Chercher dans le journal', 'Im Protokoll suchen', 'Buscar en el registro'],
  'j.search.understood': ['Ho capito:', 'Understood:', 'Compris :', 'Verstanden:', 'Entendido:'],
  'j.search.none': ['Non ho capito cosa cercare. Prova con una telecamera, un tipo (persona, auto, allarme), un giorno o un’ora.', 'I could not tell what to look for. Try a camera, a kind (person, car, alert), a day or a time.', 'Je n’ai pas compris. Essayez une caméra, un type (personne, voiture, alerte), un jour ou une heure.', 'Ich habe nicht verstanden, was gesucht wird. Versuchen Sie eine Kamera, eine Art (Person, Auto, Warnung), einen Tag oder eine Uhrzeit.', 'No he entendido qué buscar. Prueba con una cámara, un tipo (persona, coche, alarma), un día o una hora.'],
  'j.search.nothing': ['Nessun risultato.', 'No results.', 'Aucun résultat.', 'Keine Ergebnisse.', 'Sin resultados.'],
  'j.more': ['Mostra i precedenti', 'Show earlier', 'Afficher les précédents', 'Frühere anzeigen', 'Mostrar anteriores'],
  'j.today': ['Oggi', 'Today', 'Aujourd’hui', 'Heute', 'Hoy'],
  'j.yesterday': ['Ieri', 'Yesterday', 'Hier', 'Gestern', 'Ayer'],
  'j.resolved': ['risolto alle {t}', 'resolved at {t}', 'résolu à {t}', 'behoben um {t}', 'resuelto a las {t}'],
  'j.openEvent': ['Apri l’evento', 'Open the event', 'Ouvrir l’événement', 'Ereignis öffnen', 'Abrir el evento'],

  // righe degli eventi
  'j.ev.person': ['Persona rilevata in {cam}', 'Person detected at {cam}', 'Personne détectée : {cam}', 'Person erkannt: {cam}', 'Persona detectada en {cam}'],
  'j.ev.vehicle': ['Veicolo rilevato in {cam}', 'Vehicle detected at {cam}', 'Véhicule détecté : {cam}', 'Fahrzeug erkannt: {cam}', 'Vehículo detectado en {cam}'],
  'j.ev.pet': ['Animale rilevato in {cam}', 'Pet detected at {cam}', 'Animal détecté : {cam}', 'Tier erkannt: {cam}', 'Mascota detectada en {cam}'],
  'j.ev.face': ['Volto rilevato in {cam}', 'Face detected at {cam}', 'Visage détecté : {cam}', 'Gesicht erkannt: {cam}', 'Rostro detectado en {cam}'],
  'j.ev.package': ['Pacco rilevato in {cam}', 'Package detected at {cam}', 'Colis détecté : {cam}', 'Paket erkannt: {cam}', 'Paquete detectado en {cam}'],
  'j.ev.motion': ['Movimento in {cam}', 'Motion at {cam}', 'Mouvement : {cam}', 'Bewegung: {cam}', 'Movimiento en {cam}'],
  'j.ev.visitor': ['Campanello suonato in {cam}', 'Doorbell rang at {cam}', 'Sonnette actionnée : {cam}', 'Klingel betätigt: {cam}', 'Timbre pulsado en {cam}'],
  'j.ev.fire': ['Possibile incendio in {cam}', 'Possible fire at {cam}', 'Incendie possible : {cam}', 'Möglicher Brand: {cam}', 'Posible incendio en {cam}'],
  'j.ev.flood': ['Possibile allagamento in {cam}', 'Possible flood at {cam}', 'Inondation possible : {cam}', 'Mögliche Überschwemmung: {cam}', 'Posible inundación en {cam}'],
  'j.ev.known': ['Riconosciuto {who} in {cam}', 'Recognised {who} at {cam}', '{who} reconnu : {cam}', '{who} erkannt: {cam}', 'Reconocido {who} en {cam}'],

  // righe degli allarmi di sistema
  'j.al.disk-host': ['Spazio insufficiente sul server: restano {free} ({pct}%)', 'Low disk space on the server: {free} left ({pct}%)', 'Espace disque insuffisant sur le serveur : {free} restants ({pct} %)', 'Zu wenig Speicherplatz auf dem Server: {free} frei ({pct} %)', 'Poco espacio en el servidor: quedan {free} ({pct} %)'],
  'j.al.disk-archive': ['Spazio insufficiente nell’archivio: restano {free} ({pct}%)', 'Low space in the archive: {free} left ({pct}%)', 'Espace insuffisant dans l’archive : {free} restants ({pct} %)', 'Zu wenig Platz im Archiv: {free} frei ({pct} %)', 'Poco espacio en el archivo: quedan {free} ({pct} %)'],
  'j.al.cam-offline': ['{cam} è offline', '{cam} is offline', '{cam} est hors ligne', '{cam} ist offline', '{cam} está sin conexión'],
  'j.al.cam-online': ['{cam} è di nuovo online', '{cam} is back online', '{cam} est de nouveau en ligne', '{cam} ist wieder online', '{cam} vuelve a estar en línea'],
  'j.al.battery-low': ['Batteria scarica in {cam}: {percent}%', 'Low battery on {cam}: {percent}%', 'Batterie faible sur {cam} : {percent} %', 'Akku schwach bei {cam}: {percent} %', 'Batería baja en {cam}: {percent} %'],
  'j.al.archive-down': ['Archivio non raggiungibile', 'Archive unreachable', 'Archive injoignable', 'Archiv nicht erreichbar', 'Archivo inaccesible'],
  'j.al.backup.failed': ['Copia di sicurezza non riuscita', 'Backup failed', 'Échec de la sauvegarde', 'Sicherung fehlgeschlagen', 'La copia de seguridad ha fallado'],
  'j.al.backup.old': ['Nessuna copia di sicurezza recente', 'No recent backup', 'Aucune sauvegarde récente', 'Keine aktuelle Sicherung', 'Sin copia de seguridad reciente'],
  'j.al.cert': ['Certificato HTTPS in scadenza (tra {days} giorni)', 'HTTPS certificate expiring (in {days} days)', 'Certificat HTTPS bientôt expiré (dans {days} jours)', 'HTTPS-Zertifikat läuft bald ab (in {days} Tagen)', 'Certificado HTTPS a punto de caducar (en {days} días)'],
  'j.al.cert.expired': ['Certificato HTTPS scaduto', 'HTTPS certificate expired', 'Certificat HTTPS expiré', 'HTTPS-Zertifikat abgelaufen', 'Certificado HTTPS caducado'],
  'j.al.error': ['Errore: {text}', 'Error: {text}', 'Erreur : {text}', 'Fehler: {text}', 'Error: {text}'],

  // impostazioni
  'set.sysAlerts': ['Allarmi di sistema', 'System alerts', 'Alertes système', 'Systemwarnungen', 'Alarmas del sistema'],
  'set.sysAlertsHint': ['Segnalano i problemi del sistema (spazio, telecamere offline, errori…) nel Registro a sinistra della griglia.', 'Report system problems (space, offline cameras, errors…) in the log on the left of the grid.', 'Signalent les problèmes du système (espace, caméras hors ligne, erreurs…) dans le journal à gauche de la grille.', 'Melden Systemprobleme (Platz, Kameras offline, Fehler …) im Protokoll links vom Raster.', 'Avisan de los problemas del sistema (espacio, cámaras sin conexión, errores…) en el registro a la izquierda de la cuadrícula.'],
  'set.sysAlertsOn': ['Attiva gli allarmi di sistema', 'Enable system alerts', 'Activer les alertes système', 'Systemwarnungen aktivieren', 'Activar las alarmas del sistema'],
  'al.disk-host': ['Spazio insufficiente sul server', 'Low space on the server', 'Espace insuffisant sur le serveur', 'Zu wenig Platz auf dem Server', 'Poco espacio en el servidor'],
  'al.disk-archive': ['Spazio insufficiente nell’archivio', 'Low space in the archive', 'Espace insuffisant dans l’archive', 'Zu wenig Platz im Archiv', 'Poco espacio en el archivo'],
  'al.cam-offline': ['Telecamera offline', 'Camera offline', 'Caméra hors ligne', 'Kamera offline', 'Cámara sin conexión'],
  'al.cam-online': ['Telecamera di nuovo online', 'Camera back online', 'Caméra de nouveau en ligne', 'Kamera wieder online', 'Cámara de nuevo en línea'],
  'al.battery-low': ['Batteria scarica', 'Low battery', 'Batterie faible', 'Akku schwach', 'Batería baja'],
  'al.archive-down': ['Archivio non raggiungibile', 'Archive unreachable', 'Archive injoignable', 'Archiv nicht erreichbar', 'Archivo inaccesible'],
  'al.backup': ['Copia di sicurezza fallita o vecchia', 'Backup failed or outdated', 'Sauvegarde échouée ou ancienne', 'Sicherung fehlgeschlagen oder veraltet', 'Copia de seguridad fallida o antigua'],
  'al.cert': ['Certificato HTTPS in scadenza', 'HTTPS certificate expiring', 'Certificat HTTPS bientôt expiré', 'HTTPS-Zertifikat läuft ab', 'Certificado HTTPS a punto de caducar'],
  'al.error': ['Errori generici del programma', 'General program errors', 'Erreurs générales du programme', 'Allgemeine Programmfehler', 'Errores generales del programa'],
  'set.alDiskGb': ['Spazio libero minimo (GB)', 'Minimum free space (GB)', 'Espace libre minimal (Go)', 'Minimaler freier Platz (GB)', 'Espacio libre mínimo (GB)'],
  'set.alDiskPct': ['Spazio libero minimo (%)', 'Minimum free space (%)', 'Espace libre minimal (%)', 'Minimaler freier Platz (%)', 'Espacio libre mínimo (%)'],
  'set.alOffline': ['Telecamera offline dopo (secondi)', 'Camera offline after (seconds)', 'Caméra hors ligne après (secondes)', 'Kamera offline nach (Sekunden)', 'Cámara sin conexión tras (segundos)'],
  'set.alBattery': ['Batteria scarica sotto (%)', 'Low battery below (%)', 'Batterie faible sous (%)', 'Akku schwach unter (%)', 'Batería baja por debajo de (%)'],
});
