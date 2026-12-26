// Traduzione dei messaggi d'errore del server (le risposte delle API e gli stati mostrati nell'interfaccia).
//
// Nel codice i messaggi sono scritti in italiano. Prima di uscire verso il browser, `localize(testo, lingua)` li
// cerca in questa tabella e restituisce la versione nella lingua dell'interfaccia (it, en, fr, de, es); un messaggio
// senza voce resta com'è. Le parti variabili dei messaggi si indicano con {1}, {2}… (stesso ordine in ogni lingua).
// `node tools/check-errors.mjs` elenca i messaggi del codice che mancano qui.
//
// Ogni riga: [italiano, inglese, francese, tedesco, spagnolo]
export const ROWS = [
  // --- richieste e accesso ---
  ['Richiesta troppo grande', 'Request too large', 'Requête trop volumineuse', 'Anfrage zu groß', 'Solicitud demasiado grande'],
  ['Indirizzo non valido: {1}', 'Invalid address: {1}', 'Adresse invalide : {1}', 'Ungültige Adresse: {1}', 'Dirección no válida: {1}'],
  ['JSON non valido', 'Invalid JSON', 'JSON invalide', 'Ungültiges JSON', 'JSON no válido'],
  ['Inserisci un nome', 'Enter a name', 'Saisissez un nom', 'Namen eingeben', 'Introduce un nombre'],
  ['Accesso richiesto', 'Sign-in required', 'Connexion requise', 'Anmeldung erforderlich', 'Se requiere iniciar sesión'],
  ['Non trovato', 'Not found', 'Introuvable', 'Nicht gefunden', 'No encontrado'],
  ["Il riavvio dall'app non è attivo su questo sistema", 'Restarting from the app is not enabled on this system', "Le redémarrage depuis l'application n'est pas activé sur ce système", 'Neustart über die App ist auf diesem System nicht aktiviert', 'El reinicio desde la app no está activado en este sistema'],
  ['Una richiesta di copia è già in corso', 'A backup request is already in progress', 'Une demande de copie est déjà en cours', 'Eine Sicherungsanfrage läuft bereits', 'Ya hay una solicitud de copia en curso'],
  // --- cambio dell'indirizzo IP ---
  ['Scheda di rete non valida', 'Invalid network adapter', 'Carte réseau invalide', 'Ungültiger Netzwerkadapter', 'Adaptador de red no válido'],
  ['Modalità di rete non valida', 'Invalid network mode', 'Mode réseau invalide', 'Ungültiger Netzwerkmodus', 'Modo de red no válido'],
  ['Indirizzo IP non valido: usa un indirizzo privato (10.x.x.x, 172.16–31.x.x o 192.168.x.x)', 'Invalid IP address: use a private address (10.x.x.x, 172.16–31.x.x or 192.168.x.x)', 'Adresse IP invalide : utilisez une adresse privée (10.x.x.x, 172.16–31.x.x ou 192.168.x.x)', 'Ungültige IP-Adresse: Verwende eine private Adresse (10.x.x.x, 172.16–31.x.x oder 192.168.x.x)', 'Dirección IP no válida: usa una dirección privada (10.x.x.x, 172.16–31.x.x o 192.168.x.x)'],
  ['Lunghezza della maschera non valida (da 8 a 30)', 'Invalid mask length (8 to 30)', 'Longueur du masque invalide (de 8 à 30)', 'Ungültige Maskenlänge (8 bis 30)', 'Longitud de máscara no válida (de 8 a 30)'],
  ["L'indirizzo coincide con quello di rete o di broadcast", 'The address is the network or broadcast address', "L'adresse correspond à celle du réseau ou de diffusion", 'Die Adresse entspricht der Netz- oder Broadcast-Adresse', 'La dirección coincide con la de red o de difusión'],
  ["Gateway non valido: deve stare nella stessa rete e non coincidere con l'indirizzo", 'Invalid gateway: it must be in the same network and differ from the address', "Passerelle invalide : elle doit être dans le même réseau et différer de l'adresse", 'Ungültiges Gateway: Es muss im selben Netz liegen und von der Adresse abweichen', 'Puerta de enlace no válida: debe estar en la misma red y ser distinta de la dirección'],
  ['Server DNS non validi (al massimo 3 indirizzi IPv4)', 'Invalid DNS servers (at most 3 IPv4 addresses)', 'Serveurs DNS invalides (3 adresses IPv4 au maximum)', 'Ungültige DNS-Server (höchstens 3 IPv4-Adressen)', 'Servidores DNS no válidos (como máximo 3 direcciones IPv4)'],
  ['La modifica della rete non è attiva su questo sistema', 'Changing the network is not enabled on this system', "La modification du réseau n'est pas activée sur ce système", 'Die Netzwerkänderung ist auf diesem System nicht aktiviert', 'El cambio de red no está activado en este sistema'],
  ['Una modifica della rete è già in corso', 'A network change is already in progress', 'Une modification du réseau est déjà en cours', 'Eine Netzwerkänderung läuft bereits', 'Ya hay un cambio de red en curso'],
  ['Nessuna modifica della rete da confermare', 'No network change to confirm', 'Aucune modification du réseau à confirmer', 'Keine Netzwerkänderung zu bestätigen', 'No hay ningún cambio de red que confirmar'],
  ['Nessuna modifica della rete da annullare', 'No network change to cancel', 'Aucune modification du réseau à annuler', 'Keine Netzwerkänderung zum Abbrechen', 'No hay ningún cambio de red que cancelar'],
  ['Apri Argo dal nuovo indirizzo per confermare', 'Open Argo at the new address to confirm', "Ouvrez Argo à la nouvelle adresse pour confirmer", 'Öffne Argo unter der neuen Adresse, um zu bestätigen', 'Abre Argo en la nueva dirección para confirmar'],
  ['La scheda ha una configurazione che Argo non gestisce: cambiala a mano in /etc/network/interfaces', 'The adapter has a configuration Argo does not handle: change it by hand in /etc/network/interfaces', "La carte a une configuration qu'Argo ne gère pas : modifiez-la à la main dans /etc/network/interfaces", 'Der Adapter hat eine Konfiguration, die Argo nicht verwaltet: Ändere sie von Hand in /etc/network/interfaces', 'El adaptador tiene una configuración que Argo no gestiona: cámbiala a mano en /etc/network/interfaces'],
  ["Non ho ottenuto l'indirizzo sulla scheda {1}: tornato alla rete di prima", 'No address was obtained on adapter {1}: the previous network settings were restored', "Aucune adresse obtenue sur la carte {1} : le réseau précédent a été rétabli", 'Auf dem Adapter {1} wurde keine Adresse erhalten: die vorherigen Netzwerkeinstellungen wurden wiederhergestellt', 'No se obtuvo dirección en el adaptador {1}: se restauró la red anterior'],
  ["L'indirizzo ottenuto ({1}) non è privato: serve 10.x, 172.16–31.x o 192.168.x", 'The address obtained ({1}) is not private: 10.x, 172.16–31.x or 192.168.x is required', "L'adresse obtenue ({1}) n'est pas privée : il faut 10.x, 172.16–31.x ou 192.168.x", 'Die erhaltene Adresse ({1}) ist nicht privat: Erforderlich ist 10.x, 172.16–31.x oder 192.168.x', 'La dirección obtenida ({1}) no es privada: se necesita 10.x, 172.16–31.x o 192.168.x'],
  ['Non riesco a programmare il ripristino automatico: la rete non è stata toccata', 'Cannot schedule the automatic rollback: the network was not touched', "Impossible de programmer le retour automatique : le réseau n'a pas été modifié", 'Die automatische Rücknahme lässt sich nicht einplanen: das Netzwerk wurde nicht angetastet', 'No se puede programar la reversión automática: no se ha tocado la red'],
  ['Non sono riuscito a scrivere la configurazione di rete', 'Could not write the network configuration', "Impossible d'écrire la configuration réseau", 'Die Netzwerkkonfiguration konnte nicht geschrieben werden', 'No se pudo escribir la configuración de red'],
  ['richiesta illeggibile', 'unreadable request', 'demande illisible', 'Anfrage nicht lesbar', 'solicitud ilegible'],
  ['richiesta non valida', 'invalid request', 'demande invalide', 'ungültige Anfrage', 'solicitud no válida'],
  ['azione sconosciuta', 'unknown action', 'action inconnue', 'unbekannte Aktion', 'acción desconocida'],
  // --- notifiche push ---
  ['Servizio di notifiche non riconosciuto', 'Notification service not recognised', 'Service de notifications non reconnu', 'Benachrichtigungsdienst nicht erkannt', 'Servicio de notificaciones no reconocido'],
  ['Iscrizione non valida', 'Invalid subscription', 'Abonnement invalide', 'Ungültige Anmeldung', 'Suscripción no válida'],
  ['Troppi dispositivi iscritti: toglierne qualcuno', 'Too many subscribed devices: remove some', "Trop d'appareils abonnés : retirez-en quelques-uns", 'Zu viele angemeldete Geräte: entferne einige', 'Demasiados dispositivos suscritos: quita alguno'],
  ['Dispositivo non iscritto', 'Device not subscribed', 'Appareil non abonné', 'Gerät nicht angemeldet', 'Dispositivo no suscrito'],
  ['Messaggio troppo lungo', 'Message too long', 'Message trop long', 'Nachricht zu lang', 'Mensaje demasiado largo'],
  // --- dischi USB ---
  ['Disco USB non trovato', 'USB drive not found', 'Disque USB introuvable', 'USB-Laufwerk nicht gefunden', 'Disco USB no encontrado'],
  ['Il disco è già montato', 'The drive is already mounted', 'Le disque est déjà monté', 'Das Laufwerk ist bereits eingehängt', 'El disco ya está montado'],
  ['Il disco non è stato montato da Argo', 'The drive was not mounted by Argo', 'Le disque n’a pas été monté par Argo', 'Das Laufwerk wurde nicht von Argo eingehängt', 'El disco no fue montado por Argo'],
  ["L'aggiornamento dall'app non è attivo su questo sistema", 'Updating from the app is not enabled on this system', 'La mise à jour depuis l’application n’est pas activée sur ce système', 'Die Aktualisierung über die App ist auf diesem System nicht aktiviert', 'La actualización desde la app no está activada en este sistema'],
  ['Un aggiornamento è già in corso', 'An update is already in progress', 'Une mise à jour est déjà en cours', 'Eine Aktualisierung läuft bereits', 'Ya hay una actualización en curso'],
  ['La versione da installare non è più quella proposta: ricontrolla', 'The version to install is no longer the one offered: check again', 'La version à installer n’est plus celle proposée : revérifiez', 'Die zu installierende Version ist nicht mehr die angebotene: Bitte erneut prüfen', 'La versión a instalar ya no es la propuesta: vuelve a comprobar'],
  ['La gestione dei dischi USB non è attiva su questo sistema', 'USB drive management is not enabled on this system', 'La gestion des disques USB n’est pas activée sur ce système', 'Die Verwaltung von USB-Laufwerken ist auf diesem System nicht aktiviert', 'La gestión de discos USB no está activada en este sistema'],
  ["Un'operazione sui dischi è già in corso", 'A drive operation is already in progress', 'Une opération sur les disques est déjà en cours', 'Ein Laufwerksvorgang läuft bereits', 'Ya hay una operación de discos en curso'],
  ["Un'altra operazione sui dischi è già in corso", 'Another drive operation is already in progress', 'Une autre opération sur les disques est déjà en cours', 'Ein anderer Laufwerksvorgang läuft bereits', 'Ya hay otra operación de discos en curso'],
  ['Punto di montaggio non disponibile', 'Mount point not available', 'Point de montage indisponible', 'Einhängepunkt nicht verfügbar', 'Punto de montaje no disponible'],
  ['Montaggio non riuscito', 'Mounting failed', 'Échec du montage', 'Einhängen fehlgeschlagen', 'Error al montar'],
  ['Montaggio non riuscito: il disco non si legge (file system danneggiato o non supportato)', 'Mounting failed: the drive cannot be read (damaged or unsupported file system)', 'Échec du montage : le disque est illisible (système de fichiers endommagé ou non pris en charge)', 'Einhängen fehlgeschlagen: Das Laufwerk ist nicht lesbar (beschädigtes oder nicht unterstütztes Dateisystem)', 'Error al montar: el disco no se puede leer (sistema de archivos dañado o no compatible)'],
  ['Il disco è in uso: ferma ciò che lo usa (archivio, copia di sicurezza) e riprova', 'The drive is in use: stop whatever is using it (archive, backup) and try again', 'Le disque est utilisé : arrêtez ce qui l’utilise (archive, copie de sauvegarde) et réessayez', 'Das Laufwerk wird verwendet: Beende, was es nutzt (Archiv, Sicherung), und versuche es erneut', 'El disco está en uso: detén lo que lo usa (archivo, copia de seguridad) y vuelve a intentarlo'],
  ['Smontaggio non riuscito', 'Unmounting failed', 'Échec du démontage', 'Aushängen fehlgeschlagen', 'Error al desmontar'],
  ['Questa funzione non è attiva su questo sistema', 'This feature is not enabled on this system', 'Cette fonction n’est pas activée sur ce système', 'Diese Funktion ist auf diesem System nicht aktiviert', 'Esta función no está activada en este sistema'],
  ['richiesta non trovata', 'request not found', 'demande introuvable', 'Anfrage nicht gefunden', 'solicitud no encontrada'],
  ['Password non valida (da 8 a 200 caratteri)', 'Invalid password (8 to 200 characters)', 'Mot de passe invalide (de 8 à 200 caractères)', 'Ungültiges Passwort (8 bis 200 Zeichen)', 'Contraseña no válida (de 8 a 200 caracteres)'],
  ['Destinazione non valida: scegli una cartella in /mnt, /media o /srv', 'Invalid destination: choose a folder in /mnt, /media or /srv', 'Destination invalide : choisissez un dossier dans /mnt, /media ou /srv', 'Ungültiges Ziel: Wähle einen Ordner in /mnt, /media oder /srv', 'Destino no válido: elige una carpeta en /mnt, /media o /srv'],
  ['Copia non valida', 'Invalid backup', 'Copie invalide', 'Ungültige Sicherung', 'Copia no válida'],
  ['Conferma mancante', 'Confirmation missing', 'Confirmation manquante', 'Bestätigung fehlt', 'Falta la confirmación'],
  ['Utente non trovato', 'User not found', 'Utilisateur introuvable', 'Benutzer nicht gefunden', 'Usuario no encontrado'],
  ['Origine non consentita', 'Origin not allowed', 'Origine non autorisée', 'Herkunft nicht erlaubt', 'Origen no permitido'],
  ['Devi cambiare la password prima di continuare', 'You must change your password before continuing', 'Vous devez changer votre mot de passe avant de continuer', 'Du musst dein Passwort ändern, bevor du fortfährst', 'Debes cambiar la contraseña antes de continuar'],
  ['Riservato agli amministratori', 'Administrators only', 'Réservé aux administrateurs', 'Nur für Administratoren', 'Solo para administradores'],
  ['Telecamera non trovata', 'Camera not found', 'Caméra introuvable', 'Kamera nicht gefunden', 'Cámara no encontrada'],
  ['Non hai il permesso di controllare questa telecamera', 'You are not allowed to control this camera', "Vous n'avez pas l'autorisation de contrôler cette caméra", 'Du darfst diese Kamera nicht steuern', 'No tienes permiso para controlar esta cámara'],
  ['Flusso non consentito', 'Stream not allowed', 'Flux non autorisé', 'Stream nicht erlaubt', 'Flujo no permitido'],
  ['Motore video non raggiungibile', 'Video engine unreachable', 'Moteur vidéo injoignable', 'Video-Engine nicht erreichbar', 'Motor de vídeo inaccesible'],
  ['Ordine non valido', 'Invalid order', 'Ordre invalide', 'Ungültige Reihenfolge', 'Orden no válido'],
  ['Icona non trovata', 'Icon not found', 'Icône introuvable', 'Symbol nicht gefunden', 'Icono no encontrado'],
  // --- persone, soggetti, eventi ---
  ['L\'auto riconoscimento è per le persone con un nome', 'Auto recognition is for named people', 'La reconnaissance auto est réservée aux personnes nommées', 'Die automatische Erkennung gilt nur für benannte Personen', 'El reconocimiento automático es para personas con nombre'],
  ['Servono almeno {1} immagini confermate (ora {2})', 'At least {1} confirmed images are needed (now {2})', 'Au moins {1} images confirmées sont requises (actuellement {2})', 'Mindestens {1} bestätigte Bilder nötig (jetzt {2})', 'Hacen falta al menos {1} imágenes confirmadas (ahora {2})'],
  ['Persona di destinazione non valida', 'Invalid target person', 'Personne de destination invalide', 'Ungültige Zielperson', 'Persona de destino no válida'],
  ['Si possono unire solo persone con persone e animali con animali, veicoli con veicoli', 'Only people with people, pets with pets and vehicles with vehicles can be merged', 'On ne peut fusionner que personnes avec personnes, animaux avec animaux et véhicules avec véhicules', 'Zusammenführen geht nur Personen mit Personen, Tiere mit Tieren, Fahrzeuge mit Fahrzeugen', 'Solo se pueden unir personas con personas, animales con animales y vehículos con vehículos'],
  ['Immagine non trovata', 'Image not found', 'Image introuvable', 'Bild nicht gefunden', 'Imagen no encontrada'],
  ['Soggetto di destinazione non valido', 'Invalid target subject', 'Sujet de destination invalide', 'Ungültiges Zielobjekt', 'Sujeto de destino no válido'],
  ['Elenco di eventi non valido', 'Invalid list of events', "Liste d'événements invalide", 'Ungültige Ereignisliste', 'Lista de eventos no válida'],
  ['Evento non trovato', 'Event not found', 'Événement introuvable', 'Ereignis nicht gefunden', 'Evento no encontrado'],
  ["Soggetto non presente nell'evento", 'Subject not in this event', "Sujet absent de l'événement", 'Objekt nicht in diesem Ereignis', 'El sujeto no está en el evento'],
  ['Soggetto non valido', 'Invalid subject', 'Sujet invalide', 'Ungültiges Objekt', 'Sujeto no válido'],
  ['Azione non valida', 'Invalid action', 'Action invalide', 'Ungültige Aktion', 'Acción no válida'],
  // --- telecamere ---
  ["La telecamera risulta offline per l'hub (batteria scarica o fuori portata)", 'The camera is offline for the hub (battery empty or out of range)', 'La caméra est hors ligne pour le hub (batterie vide ou hors de portée)', 'Die Kamera ist für den Hub offline (Akku leer oder außer Reichweite)', 'La cámara figura sin conexión para el hub (batería agotada o fuera de alcance)'],
  ['Questa telecamera non si può riavviare da qui', 'This camera cannot be restarted from here', 'Cette caméra ne peut pas être redémarrée depuis ici', 'Diese Kamera kann von hier nicht neu gestartet werden', 'Esta cámara no se puede reiniciar desde aquí'],
  ['Modalità privacy disponibile solo per telecamere Reolink', 'Privacy mode is only available for Reolink cameras', 'Le mode confidentialité n’est disponible que pour les caméras Reolink', 'Der Privatmodus ist nur für Reolink-Kameras verfügbar', 'El modo privacidad solo está disponible para cámaras Reolink'],
  ['Disponibile solo per telecamere Eufy', 'Only available for Eufy cameras', 'Disponible uniquement pour les caméras Eufy', 'Nur für Eufy-Kameras verfügbar', 'Solo disponible para cámaras Eufy'],
  ['Disponibile solo per telecamere Reolink', 'Only available for Reolink cameras', 'Disponible uniquement pour les caméras Reolink', 'Nur für Reolink-Kameras verfügbar', 'Solo disponible para cámaras Reolink'],
  ['Questa telecamera non si può riavviare da qui', 'This camera cannot be restarted from here', 'Cette caméra ne peut pas être redémarrée depuis ici', 'Diese Kamera kann von hier nicht neu gestartet werden', 'Esta cámara no se puede reiniciar desde aquí'],
  // --- archivio di rete ---
  ['Tipo di archivio non valido', 'Invalid archive type', "Type d'archive invalide", 'Ungültiger Archivtyp', 'Tipo de archivo no válido'],
  ['Percorso SMB non valido: usa \\\\server\\condivisione (senza cartelle: la cartella si indica a parte)', 'Invalid SMB path: use \\\\server\\share (no folders: the folder is set separately)', 'Chemin SMB invalide : utilisez \\\\serveur\\partage (sans dossiers : le dossier est indiqué à part)', 'Ungültiger SMB-Pfad: \\\\server\\freigabe verwenden (ohne Ordner: der Ordner wird separat angegeben)', 'Ruta SMB no válida: usa \\\\servidor\\recurso (sin carpetas: la carpeta se indica aparte)'],
  ['Indirizzo WebDAV non valido (es. https://nas.local/webdav)', 'Invalid WebDAV address (e.g. https://nas.local/webdav)', 'Adresse WebDAV invalide (ex. https://nas.local/webdav)', 'Ungültige WebDAV-Adresse (z. B. https://nas.local/webdav)', 'Dirección WebDAV no válida (p. ej. https://nas.local/webdav)'],
  ['Indica un percorso assoluto (es. /mnt/archivio)', 'Enter an absolute path (e.g. /mnt/archive)', 'Indiquez un chemin absolu (ex. /mnt/archive)', 'Absoluten Pfad angeben (z. B. /mnt/archiv)', 'Indica una ruta absoluta (p. ej. /mnt/archivo)'],
  ["L'archivio non può stare dentro i dati dell'app", 'The archive cannot be inside the app data', "L'archive ne peut pas être dans les données de l'application", 'Das Archiv darf nicht in den App-Daten liegen', 'El archivo no puede estar dentro de los datos de la app'],
  ['Cartella non valida: solo lettere, numeri, spazi, punto, trattino e /', 'Invalid folder: only letters, numbers, spaces, dot, dash and /', 'Dossier invalide : uniquement lettres, chiffres, espaces, point, tiret et /', 'Ungültiger Ordner: nur Buchstaben, Ziffern, Leerzeichen, Punkt, Bindestrich und /', 'Carpeta no válida: solo letras, números, espacios, punto, guion y /'],
  ['Indica una cartella di destinazione (es. cam-app)', 'Enter a destination folder (e.g. cam-app)', 'Indiquez un dossier de destination (ex. cam-app)', 'Zielordner angeben (z. B. cam-app)', 'Indica una carpeta de destino (p. ej. cam-app)'],
  ['File non valido', 'Invalid file', 'Fichier invalide', 'Ungültige Datei', 'Archivo no válido'],
  ['Percorso non verificato o condivisione non collegata (usa "Verifica collegamento")', 'Path not verified or share not connected (use "Test connection")', 'Chemin non vérifié ou partage non connecté (utilisez « Tester la connexion »)', 'Pfad nicht geprüft oder Freigabe nicht verbunden („Verbindung prüfen“ verwenden)', 'Ruta no verificada o recurso no conectado (usa «Probar conexión»)'],
  ['Copia incompleta', 'Incomplete copy', 'Copie incomplète', 'Unvollständige Kopie', 'Copia incompleta'],
  ['La cartella non esiste (o non è collegata)', 'The folder does not exist (or is not connected)', "Le dossier n'existe pas (ou n'est pas connecté)", 'Der Ordner existiert nicht (oder ist nicht verbunden)', 'La carpeta no existe (o no está conectada)'],
  ['Lettura non coerente', 'Inconsistent read', 'Lecture incohérente', 'Inkonsistentes Lesen', 'Lectura incoherente'],
  ['SMB: {1}', 'SMB: {1}', 'SMB : {1}', 'SMB: {1}', 'SMB: {1}'],
  ['copia non riuscita', 'copy failed', 'copie échouée', 'Kopieren fehlgeschlagen', 'copia fallida'],
  ['SMB: dimensione diversa dopo la copia', 'SMB: size differs after the copy', 'SMB : taille différente après la copie', 'SMB: Größe nach dem Kopieren abweichend', 'SMB: tamaño distinto tras la copia'],
  ['WebDAV: dimensione diversa dopo la copia', 'WebDAV: size differs after the copy', 'WebDAV : taille différente après la copie', 'WebDAV: Größe nach dem Kopieren abweichend', 'WebDAV: tamaño distinto tras la copia'],
  ['lettura non riuscita', 'read failed', 'lecture échouée', 'Lesen fehlgeschlagen', 'lectura fallida'],
  ['SMB: scrittura non riuscita ({1})', 'SMB: write failed ({1})', 'SMB : écriture échouée ({1})', 'SMB: Schreiben fehlgeschlagen ({1})', 'SMB: escritura fallida ({1})'],
  ['errore', 'error', 'erreur', 'Fehler', 'error'],
  ['tempo scaduto', 'timed out', 'délai dépassé', 'Zeitüberschreitung', 'tiempo agotado'],
  ['WebDAV: utente o password non accettati', 'WebDAV: username or password not accepted', "WebDAV : nom d'utilisateur ou mot de passe refusé", 'WebDAV: Benutzername oder Passwort nicht akzeptiert', 'WebDAV: usuario o contraseña no aceptados'],
  ['WebDAV: cartella non creata (HTTP {1})', 'WebDAV: folder not created (HTTP {1})', 'WebDAV : dossier non créé (HTTP {1})', 'WebDAV: Ordner nicht erstellt (HTTP {1})', 'WebDAV: carpeta no creada (HTTP {1})'],
  ['WebDAV: copia non riuscita (HTTP {1})', 'WebDAV: copy failed (HTTP {1})', 'WebDAV : copie échouée (HTTP {1})', 'WebDAV: Kopieren fehlgeschlagen (HTTP {1})', 'WebDAV: copia fallida (HTTP {1})'],
  ['WebDAV: file non trovato dopo la copia', 'WebDAV: file not found after the copy', 'WebDAV : fichier introuvable après la copie', 'WebDAV: Datei nach dem Kopieren nicht gefunden', 'WebDAV: archivo no encontrado tras la copia'],
  ['WebDAV: lettura non riuscita (HTTP {1})', 'WebDAV: read failed (HTTP {1})', 'WebDAV : lecture échouée (HTTP {1})', 'WebDAV: Lesen fehlgeschlagen (HTTP {1})', 'WebDAV: lectura fallida (HTTP {1})'],
  ['Utente o password non accettati', 'Username or password not accepted', "Nom d'utilisateur ou mot de passe refusé", 'Benutzername oder Passwort nicht akzeptiert', 'Usuario o contraseña no aceptados'],
  ['Il server non risponde come WebDAV (HTTP {1})', 'The server does not answer as WebDAV (HTTP {1})', 'Le serveur ne répond pas comme WebDAV (HTTP {1})', 'Der Server antwortet nicht wie WebDAV (HTTP {1})', 'El servidor no responde como WebDAV (HTTP {1})'],
  ['Scrittura non riuscita (HTTP {1})', 'Write failed (HTTP {1})', 'Écriture échouée (HTTP {1})', 'Schreiben fehlgeschlagen (HTTP {1})', 'Escritura fallida (HTTP {1})'],
  ['Archivio non configurato', 'Archive not configured', 'Archive non configurée', 'Archiv nicht eingerichtet', 'Archivo no configurado'],
  ["Filmato non trovato nell'archivio", 'Clip not found in the archive', "Vidéo introuvable dans l'archive", 'Video im Archiv nicht gefunden', 'Vídeo no encontrado en el archivo'],
  ['smbclient non installato nel CT (apt install smbclient)', 'smbclient is not installed in the container (apt install smbclient)', "smbclient n'est pas installé dans le conteneur (apt install smbclient)", 'smbclient ist im Container nicht installiert (apt install smbclient)', 'smbclient no está instalado en el contenedor (apt install smbclient)'],
  // --- utenti e password ---
  ['La password deve avere almeno 8 caratteri', 'The password must have at least 8 characters', 'Le mot de passe doit contenir au moins 8 caractères', 'Das Passwort muss mindestens 8 Zeichen haben', 'La contraseña debe tener al menos 8 caracteres'],
  ['Password troppo lunga', 'Password too long', 'Mot de passe trop long', 'Passwort zu lang', 'Contraseña demasiado larga'],
  ['Troppi tentativi: riprova tra {1} minuti', 'Too many attempts: try again in {1} minutes', 'Trop de tentatives : réessayez dans {1} minutes', 'Zu viele Versuche: in {1} Minuten erneut versuchen', 'Demasiados intentos: vuelve a intentarlo en {1} minutos'],
  ['Utente o password non corretti', 'Wrong username or password', "Nom d'utilisateur ou mot de passe incorrect", 'Benutzername oder Passwort falsch', 'Usuario o contraseña incorrectos'],
  ['Nome utente: da 3 a 32 caratteri tra lettere, numeri, punto, trattino e trattino basso', 'Username: 3 to 32 characters from letters, numbers, dot, dash and underscore', "Nom d'utilisateur : de 3 à 32 caractères parmi lettres, chiffres, point, tiret et tiret bas", 'Benutzername: 3 bis 32 Zeichen aus Buchstaben, Ziffern, Punkt, Bindestrich und Unterstrich', 'Nombre de usuario: de 3 a 32 caracteres entre letras, números, punto, guion y guion bajo'],
  ['Ruolo non valido', 'Invalid role', 'Rôle invalide', 'Ungültige Rolle', 'Rol no válido'],
  ['Esiste già un utente con questo nome', 'A user with this name already exists', 'Un utilisateur portant ce nom existe déjà', 'Ein Benutzer mit diesem Namen existiert bereits', 'Ya existe un usuario con este nombre'],
  ['Deve restare almeno un amministratore attivo', 'At least one active administrator must remain', 'Il doit rester au moins un administrateur actif', 'Mindestens ein aktiver Administrator muss bleiben', 'Debe quedar al menos un administrador activo'],
  ['Non puoi disabilitare il tuo stesso utente', 'You cannot disable your own user', 'Vous ne pouvez pas désactiver votre propre utilisateur', 'Du kannst deinen eigenen Benutzer nicht deaktivieren', 'No puedes desactivar tu propio usuario'],
  ['La password attuale non è corretta', 'The current password is not correct', "Le mot de passe actuel n'est pas correct", 'Das aktuelle Passwort ist nicht korrekt', 'La contraseña actual no es correcta'],
  ['La nuova password deve essere diversa da quella attuale', 'The new password must be different from the current one', "Le nouveau mot de passe doit être différent de l'actuel", 'Das neue Passwort muss sich vom aktuellen unterscheiden', 'La nueva contraseña debe ser distinta de la actual'],
  ['Non puoi eliminare il tuo stesso utente', 'You cannot delete your own user', 'Vous ne pouvez pas supprimer votre propre utilisateur', 'Du kannst deinen eigenen Benutzer nicht löschen', 'No puedes eliminar tu propio usuario'],
  ['Servono 3 domande con le relative risposte', '3 questions with their answers are required', 'Il faut 3 questions avec leurs réponses', '3 Fragen mit den zugehörigen Antworten sind erforderlich', 'Se necesitan 3 preguntas con sus respuestas'],
  ['Ogni domanda: da 5 a 120 caratteri; ogni risposta: da 3 a 100', 'Each question: 5 to 120 characters; each answer: 3 to 100', 'Chaque question : de 5 à 120 caractères ; chaque réponse : de 3 à 100', 'Jede Frage: 5 bis 120 Zeichen; jede Antwort: 3 bis 100', 'Cada pregunta: de 5 a 120 caracteres; cada respuesta: de 3 a 100'],
  ['Le tre domande e le tre risposte devono essere diverse', 'The three questions and the three answers must be different', 'Les trois questions et les trois réponses doivent être différentes', 'Die drei Fragen und die drei Antworten müssen verschieden sein', 'Las tres preguntas y las tres respuestas deben ser distintas'],
  ['Risposte non corrette o recupero non disponibile', 'Wrong answers or recovery not available', 'Réponses incorrectes ou récupération indisponible', 'Falsche Antworten oder Wiederherstellung nicht verfügbar', 'Respuestas incorrectas o recuperación no disponible'],
  ['Password non corretta', 'Wrong password', 'Mot de passe incorrect', 'Falsches Passwort', 'Contraseña incorrecta'],
  // --- Reolink / Baichuan ---
  ['Baichuan: porta 9000 non raggiungibile', 'Baichuan: port 9000 unreachable', 'Baichuan : port 9000 injoignable', 'Baichuan: Port 9000 nicht erreichbar', 'Baichuan: puerto 9000 inaccesible'],
  ['Baichuan: nessuna risposta', 'Baichuan: no answer', 'Baichuan : aucune réponse', 'Baichuan: keine Antwort', 'Baichuan: sin respuesta'],
  ['Baichuan: connessione chiusa', 'Baichuan: connection closed', 'Baichuan : connexion fermée', 'Baichuan: Verbindung geschlossen', 'Baichuan: conexión cerrada'],
  ['Baichuan: nonce non ricevuto', 'Baichuan: nonce not received', 'Baichuan : nonce non reçu', 'Baichuan: Nonce nicht empfangen', 'Baichuan: nonce no recibido'],
  ['Accesso Baichuan rifiutato ({1})', 'Baichuan login refused ({1})', 'Connexion Baichuan refusée ({1})', 'Baichuan-Anmeldung abgelehnt ({1})', 'Acceso Baichuan rechazado ({1})'],
  ['Accesso Baichuan sospeso ({1})', 'Baichuan login suspended ({1})', 'Connexion Baichuan suspendue ({1})', 'Baichuan-Anmeldung ausgesetzt ({1})', 'Acceso Baichuan suspendido ({1})'],
  ['La telecamera ha rifiutato il comando ({1})', 'The camera refused the command ({1})', 'La caméra a refusé la commande ({1})', 'Die Kamera hat den Befehl abgelehnt ({1})', 'La cámara rechazó el comando ({1})'],
  ['Risposta non valida (HTTP {1})', 'Invalid response (HTTP {1})', 'Réponse invalide (HTTP {1})', 'Ungültige Antwort (HTTP {1})', 'Respuesta no válida (HTTP {1})'],
  ['Accesso rifiutato dalla telecamera ({1}). Nuovo tentativo possibile tra {2} s.', 'Login refused by the camera ({1}). You can try again in {2} s.', 'Connexion refusée par la caméra ({1}). Nouvel essai possible dans {2} s.', 'Anmeldung von der Kamera abgelehnt ({1}). Erneuter Versuch in {2} s möglich.', 'Acceso rechazado por la cámara ({1}). Se puede reintentar en {2} s.'],
  ['Accesso rifiutato dalla telecamera ({1}).', 'Login refused by the camera ({1}).', 'Connexion refusée par la caméra ({1}).', 'Anmeldung von der Kamera abgelehnt ({1}).', 'Acceso rechazado por la cámara ({1}).'],
  ['API Reolink non raggiungibile su {1}: {2}', 'Reolink API unreachable on {1}: {2}', 'API Reolink injoignable sur {1} : {2}', 'Reolink-API auf {1} nicht erreichbar: {2}', 'API de Reolink inaccesible en {1}: {2}'],
  ['Gruppo non modificabile', 'Group cannot be changed', 'Groupe non modifiable', 'Gruppe nicht änderbar', 'Grupo no modificable'],
  ['Impostazione non supportata da questa telecamera', 'Setting not supported by this camera', 'Réglage non pris en charge par cette caméra', 'Einstellung von dieser Kamera nicht unterstützt', 'Ajuste no compatible con esta cámara'],
  ['Campo non modificabile: {1}', 'Field cannot be changed: {1}', 'Champ non modifiable : {1}', 'Feld nicht änderbar: {1}', 'Campo no modificable: {1}'],
  ['Valore non valido: {1}', 'Invalid value: {1}', 'Valeur invalide : {1}', 'Ungültiger Wert: {1}', 'Valor no válido: {1}'],
  ['La telecamera ha rifiutato la modifica ({1})', 'The camera refused the change ({1})', 'La caméra a refusé la modification ({1})', 'Die Kamera hat die Änderung abgelehnt ({1})', 'La cámara rechazó el cambio ({1})'],
  ['Comando rifiutato ({1})', 'Command refused ({1})', 'Commande refusée ({1})', 'Befehl abgelehnt ({1})', 'Comando rechazado ({1})'],
  ['Operazione PTZ non valida', 'Invalid PTZ operation', 'Opération PTZ invalide', 'Ungültige PTZ-Aktion', 'Operación PTZ no válida'],
  ['Istantanea non valida', 'Invalid snapshot', 'Instantané invalide', 'Ungültiger Schnappschuss', 'Instantánea no válida'],
  ['La telecamera ha rifiutato il riavvio ({1})', 'The camera refused to restart ({1})', 'La caméra a refusé le redémarrage ({1})', 'Die Kamera hat den Neustart abgelehnt ({1})', 'La cámara rechazó el reinicio ({1})'],
  // --- marche e campi ---
  ['Marca non supportata', 'Brand not supported', 'Marque non prise en charge', 'Marke nicht unterstützt', 'Marca no compatible'],
  ['Campo obbligatorio: {1}', 'Required field: {1}', 'Champ obligatoire : {1}', 'Pflichtfeld: {1}', 'Campo obligatorio: {1}'],
  ['Indirizzo non valido (solo IP o nome host)', 'Invalid address (IP or host name only)', "Adresse invalide (IP ou nom d'hôte uniquement)", 'Ungültige Adresse (nur IP oder Hostname)', 'Dirección no válida (solo IP o nombre de host)'],
  ['{1}: deve iniziare con rtsp://, http://, rtmp:// o onvif://', '{1}: must start with rtsp://, http://, rtmp:// or onvif://', '{1} : doit commencer par rtsp://, http://, rtmp:// ou onvif://', '{1}: muss mit rtsp://, http://, rtmp:// oder onvif:// beginnen', '{1}: debe empezar por rtsp://, http://, rtmp:// u onvif://'],
  ['Indica utente e password dell\'hub per elencare i canali', 'Enter the hub username and password to list its channels', 'Indiquez l\'utilisateur et le mot de passe du hub pour lister ses canaux', 'Benutzer und Passwort des Hubs angeben, um die Kanäle aufzulisten', 'Indica el usuario y la contraseña del hub para listar sus canales'],
  // --- Eufy ---
  ['Sessione chiusa', 'Session closed', 'Session fermée', 'Sitzung geschlossen', 'Sesión cerrada'],
  ['La telecamera non ha risposto', 'The camera did not answer', "La caméra n'a pas répondu", 'Die Kamera hat nicht geantwortet', 'La cámara no respondió'],
  ['Impostazione non supportata da questo modello', 'Setting not supported by this model', 'Réglage non pris en charge par ce modèle', 'Einstellung von diesem Modell nicht unterstützt', 'Ajuste no compatible con este modelo'],
  ['Valore non valido', 'Invalid value', 'Valeur invalide', 'Ungültiger Wert', 'Valor no válido'],
  ['La telecamera ha rifiutato la modifica (codice {1})', 'The camera refused the change (code {1})', 'La caméra a refusé la modification (code {1})', 'Die Kamera hat die Änderung abgelehnt (Code {1})', 'La cámara rechazó el cambio (código {1})'],
  ['nessuna risposta', 'no answer', 'aucune réponse', 'keine Antwort', 'sin respuesta'],
  ['Telecamera non trovata in rete (a riposo?)', 'Camera not found on the network (asleep?)', 'Caméra introuvable sur le réseau (en veille ?)', 'Kamera im Netzwerk nicht gefunden (im Ruhezustand?)', 'Cámara no encontrada en la red (¿dormida?)'],
  ['Accesso Eufy non configurato (tools/eufy-login)', 'Eufy login not set up (tools/eufy-login)', 'Connexion Eufy non configurée (tools/eufy-login)', 'Eufy-Anmeldung nicht eingerichtet (tools/eufy-login)', 'Acceso Eufy sin configurar (tools/eufy-login)'],
  ['La telecamera non si è svegliata', 'The camera did not wake up', "La caméra ne s'est pas réveillée", 'Die Kamera ist nicht aufgewacht', 'La cámara no se despertó'],
  // --- Home Assistant ---
  ['Indirizzo di Home Assistant non valido (es. http://192.168.1.10:8123)', 'Invalid Home Assistant address (e.g. http://192.168.1.10:8123)', 'Adresse Home Assistant invalide (ex. http://192.168.1.10:8123)', 'Ungültige Home-Assistant-Adresse (z. B. http://192.168.1.10:8123)', 'Dirección de Home Assistant no válida (p. ej. http://192.168.1.10:8123)'],
  ['Inserisci il token di accesso a lungo termine', 'Enter the long-lived access token', 'Saisissez le jeton d’accès longue durée', 'Langzeit-Zugriffstoken eingeben', 'Introduce el token de acceso de larga duración'],
  ['Token non valido', 'Invalid token', 'Jeton invalide', 'Ungültiges Token', 'Token no válido'],
  ['Home Assistant non configurato', 'Home Assistant not configured', 'Home Assistant non configuré', 'Home Assistant nicht eingerichtet', 'Home Assistant sin configurar'],
  ['Home Assistant ha rifiutato il token', 'Home Assistant rejected the token', 'Home Assistant a refusé le jeton', 'Home Assistant hat das Token abgelehnt', 'Home Assistant rechazó el token'],
  ['Home Assistant: errore {1}', 'Home Assistant: error {1}', 'Home Assistant : erreur {1}', 'Home Assistant: Fehler {1}', 'Home Assistant: error {1}'],
  ['Questa entità non si può comandare', 'This entity cannot be controlled', "Cette entité ne peut pas être commandée", 'Diese Entität kann nicht gesteuert werden', 'Esta entidad no se puede controlar'],
  ['Al massimo {1} icone per telecamera', 'At most {1} icons per camera', 'Au maximum {1} icônes par caméra', 'Höchstens {1} Symbole pro Kamera', 'Como máximo {1} iconos por cámara'],
  ['Entità non valida: {1}', 'Invalid entity: {1}', 'Entité invalide : {1}', 'Ungültige Entität: {1}', 'Entidad no válida: {1}'],
  ['Entità ripetuta: {1}', 'Duplicate entity: {1}', 'Entité en double : {1}', 'Doppelte Entität: {1}', 'Entidad repetida: {1}'],
  // --- importazione di video da disco esterno ---
  ['Cartella non valida', 'Invalid folder', 'Dossier invalide', 'Ungültiger Ordner', 'Carpeta no válida'],
  ['Cartella non trovata', 'Folder not found', 'Dossier introuvable', 'Ordner nicht gefunden', 'Carpeta no encontrada'],
  ['Cartella non consentita: scegli una cartella in /mnt, /media o /srv', 'Folder not allowed: pick a folder in /mnt, /media or /srv', 'Dossier non autorisé : choisissez un dossier dans /mnt, /media ou /srv', 'Ordner nicht erlaubt: Wähle einen Ordner in /mnt, /media oder /srv', 'Carpeta no permitida: elige una carpeta en /mnt, /media o /srv'],
  ['Questa è la cartella dell\'archivio di Argo: i suoi video sono già in Argo', 'This is the Argo archive folder: its videos are already in Argo', 'Ceci est le dossier d\'archive d\'Argo : ses vidéos sont déjà dans Argo', 'Dies ist der Archivordner von Argo: Seine Videos sind bereits in Argo', 'Esta es la carpeta del archivo de Argo: sus vídeos ya están en Argo'],
  ['Video non convertibile in MP4', 'Video cannot be converted to MP4', 'Vidéo non convertible en MP4', 'Video lässt sich nicht in MP4 umwandeln', 'El vídeo no se puede convertir a MP4'],
  ["Un'importazione è già in corso", 'An import is already running', 'Une importation est déjà en cours', 'Ein Import läuft bereits', 'Ya hay una importación en curso'],
  ['Riconoscimento disattivato: attivalo nelle Impostazioni', 'Recognition is off: turn it on in Settings', 'Reconnaissance désactivée : activez-la dans les Paramètres', 'Erkennung ist aus: In den Einstellungen aktivieren', 'Reconocimiento desactivado: actívalo en Ajustes'],
  ['Nome o tipo di file non valido', 'Invalid file name or type', 'Nom ou type de fichier invalide', 'Ungültiger Dateiname oder -typ', 'Nombre o tipo de archivo no válido'],
  ['Estrazione già in corso', 'An extraction is already in progress', 'Une extraction est déjà en cours', 'Eine Extraktion läuft bereits', 'Ya hay una extracción en curso'],
  ['Giorno non valido', 'Invalid day', 'Jour invalide', 'Ungültiger Tag', 'Día no válido'],
  ['Nessun video in questo giorno', 'No video on this day', 'Aucune vidéo ce jour-là', 'Kein Video an diesem Tag', 'Ningún vídeo en este día'],
  ['Nessun video da scaricare', 'No video to download', 'Aucune vidéo à télécharger', 'Kein Video zum Herunterladen', 'Ningún vídeo para descargar'],
  ['Video vuoto o troppo grande', 'Video is empty or too large', 'Vidéo vide ou trop volumineuse', 'Video ist leer oder zu groß', 'El vídeo está vacío o es demasiado grande'],
  ['Un caricamento è già in corso', 'An upload is already running', 'Un envoi est déjà en cours', 'Ein Upload läuft bereits', 'Ya hay una carga en curso'],
  ['Spazio su disco insufficiente', 'Not enough disk space', 'Espace disque insuffisant', 'Nicht genug Speicherplatz', 'Espacio en disco insuficiente'],
  ['Caricamento incompleto', 'Upload incomplete', 'Envoi incomplet', 'Upload unvollständig', 'Carga incompleta'],
  ['Video non leggibile', 'Video unreadable', 'Vidéo illisible', 'Video nicht lesbar', 'Vídeo ilegible'],
  // --- riconoscimento e varie ---
  ['modello mancante: {1}', 'missing model: {1}', 'modèle manquant : {1}', 'Modell fehlt: {1}', 'falta el modelo: {1}'],
  ['JPEG non valido', 'Invalid JPEG', 'JPEG invalide', 'Ungültiges JPEG', 'JPEG no válido'],
  ['ffprobe: video non leggibile', 'ffprobe: video unreadable', 'ffprobe : vidéo illisible', 'ffprobe: Video nicht lesbar', 'ffprobe: vídeo ilegible'],
  ['Immagine nell\'archivio: non si può rianalizzare', 'Image is in the archive: it cannot be re-analysed', 'Image dans l’archive : elle ne peut pas être réanalysée', 'Bild im Archiv: es kann nicht erneut analysiert werden', 'Imagen en el archivo: no se puede volver a analizar'],
  ['Evento senza filmato', 'Event without a video', 'Événement sans vidéo', 'Ereignis ohne Video', 'Evento sin vídeo'],
  ['Modello per la ricerca dei costumi mancante', 'Swimwear search model missing', 'Modèle de recherche des maillots manquant', 'Modell für die Badekleidungssuche fehlt', 'Falta el modelo de búsqueda de bañadores'],
  ['Modello di trascrizione mancante', 'Transcription model missing', 'Modèle de transcription manquant', 'Transkriptionsmodell fehlt', 'Falta el modelo de transcripción'],
  ['Evento senza immagine da analizzare', 'Event without an image to analyse', 'Événement sans image à analyser', 'Ereignis ohne Bild zur Analyse', 'Evento sin imagen que analizar'],
  ['Nessuna registrazione dell’hub per questo evento', 'No hub recording for this event', 'Aucun enregistrement du hub pour cet événement', 'Keine Hub-Aufnahme für dieses Ereignis', 'Ninguna grabación del hub para este evento'],
  ['Scaricamento rifiutato (HTTP {1})', 'Download refused (HTTP {1})', 'Téléchargement refusé (HTTP {1})', 'Download abgelehnt (HTTP {1})', 'Descarga rechazada (HTTP {1})'],
  ['La telecamera non ha restituito il filmato', 'The camera did not return the video', 'La caméra n’a pas renvoyé la vidéo', 'Die Kamera hat das Video nicht geliefert', 'La cámara no devolvió el vídeo'],
  ['Filmato troppo grande', 'Video too large', 'Vidéo trop volumineuse', 'Video zu groß', 'Vídeo demasiado grande'],
  ['thread di riconoscimento terminato ({1})', 'recognition thread stopped ({1})', 'fil de reconnaissance arrêté ({1})', 'Erkennungs-Thread beendet ({1})', 'hilo de reconocimiento detenido ({1})'],
  ['Errore interno: i dettagli sono nel log del server', 'Internal error: details are in the server log', 'Erreur interne : les détails sont dans le journal du serveur', 'Interner Fehler: Details stehen im Serverprotokoll', 'Error interno: los detalles están en el registro del servidor'],
  ['Il dispositivo o il servizio non risponde ({1})', 'The device or service is not responding ({1})', 'L’appareil ou le service ne répond pas ({1})', 'Das Gerät oder der Dienst antwortet nicht ({1})', 'El dispositivo o el servicio no responde ({1})'],
  ['Immagine non valida', 'Invalid image', 'Image non valide', 'Ungültiges Bild', 'Imagen no válida'],
  ['Esegui prima il controllo degli animali', 'Run the pet check first', 'Lancez d’abord le contrôle des animaux', 'Führe zuerst die Tierprüfung aus', 'Ejecuta primero la comprobación de animales'],
  ['Esegui prima il controllo dei veicoli', 'Run the vehicle check first', 'Lancez d’abord le contrôle des véhicules', 'Führe zuerst die Fahrzeugprüfung aus', 'Ejecuta primero la comprobación de vehículos'],
  ['Esegui prima il controllo dei volti', 'Run the face check first', 'Lancez d’abord le contrôle des visages', 'Führe zuerst die Gesichtsprüfung aus', 'Ejecuta primero la comprobación de rostros'],
  ['Modelli o runtime non installati', 'Models or runtime not installed', 'Modèles ou runtime non installés', 'Modelle oder Laufzeit nicht installiert', 'Modelos o runtime sin instalar'],
  ['Archivio occupato: riprova tra poco', 'Archive busy: try again shortly', 'Archive occupée : réessayez dans un instant', 'Archiv ausgelastet: gleich erneut versuchen', 'Archivo ocupado: inténtalo de nuevo en breve'],
  ['Server occupato: riprova tra qualche secondo', 'Server busy: try again in a few seconds', 'Serveur occupé : réessayez dans quelques secondes', 'Server ausgelastet: in ein paar Sekunden erneut versuchen', 'Servidor ocupado: inténtalo de nuevo en unos segundos'],
];

const LANG_INDEX = { it: 0, en: 1, fr: 2, de: 3, es: 4 };
const esc = (s) => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&');

// Voci esatte (senza variabili) in una mappa; quelle con {1}… in un elenco di espressioni regolari.
const exact = new Map();
const patterns = [];
for (const row of ROWS) {
  if (/\{\d\}/.test(row[0])) {
    const re = new RegExp(`^${esc(row[0]).replace(/\\?\{(\d)\\?\}/g, '(?<g$1>.+?)').replace(/\{/g, '\\{')}$`, 's');
    patterns.push([re, row]);
  } else if (!exact.has(row[0])) {
    exact.set(row[0], row);
  }
}
// Le voci più specifiche (più testo fisso) vanno provate per prime: "SMB: scrittura non riuscita ({1})" prima di "SMB: {1}".
patterns.sort((a, b) => b[1][0].replace(/\{\d\}/g, '').length - a[1][0].replace(/\{\d\}/g, '').length);

/** Le lingue supportate: `it` (predefinita), `en`, `fr`, `de`, `es`. Legge X-Lang, poi Accept-Language. */
export function langOf(req) {
  const pick = (v) => { const l = String(v || '').slice(0, 2).toLowerCase(); return l in LANG_INDEX ? l : null; };
  const x = pick(req.headers['x-lang']);
  if (x) return x;
  for (const part of String(req.headers['accept-language'] || '').split(',')) { const l = pick(part.trim()); if (l) return l; }
  return 'it';
}

// ---- Testi che arrivano dalle telecamere o dalla rete (non scritti da noi) ----
// Il testo dopo i due punti di un errore ("API Reolink non raggiungibile su …: connect ECONNREFUSED …", "Accesso rifiutato
// dalla telecamera (login failed)") lo decide la telecamera o il sistema, quasi sempre in inglese. Qui sotto i casi più
// frequenti, riconosciuti con espressioni regolari: se uno coincide, l'interfaccia mostra la frase tradotta seguita dal
// testo originale tra «», che resta utile a chi cerca la causa. Un testo sconosciuto resta com'è: il limite si restringe
// ma non è mai zero. Ogni riga: [espressione, [italiano, inglese, francese, tedesco, spagnolo]].
const DEVICE_ROWS = [
  [/ECONNREFUSED|connection refused/i, ['connessione rifiutata: la telecamera non accetta collegamenti su quella porta', 'connection refused: the camera does not accept connections on that port', 'connexion refusée : la caméra n’accepte pas de connexions sur ce port', 'Verbindung abgelehnt: Die Kamera nimmt auf diesem Port keine Verbindungen an', 'conexión rechazada: la cámara no acepta conexiones en ese puerto']],
  [/ETIMEDOUT|ESOCKETTIMEDOUT|timed? ?out|timeout|aborted due to timeout|deadline exceeded/i, ['nessuna risposta in tempo (timeout)', 'no response in time (timeout)', 'pas de réponse dans le délai (timeout)', 'keine rechtzeitige Antwort (Timeout)', 'sin respuesta a tiempo (timeout)']],
  [/EHOSTUNREACH|ENETUNREACH|no route to host|network is unreachable/i, ['indirizzo non raggiungibile dalla rete', 'address not reachable on the network', 'adresse inaccessible sur le réseau', 'Adresse im Netzwerk nicht erreichbar', 'dirección no accesible en la red']],
  [/ENOTFOUND|EAI_AGAIN|getaddrinfo/i, ['nome o indirizzo sconosciuto', 'unknown name or address', 'nom ou adresse inconnu', 'unbekannter Name oder unbekannte Adresse', 'nombre o dirección desconocidos']],
  [/ECONNRESET|EPIPE|socket hang up|other side closed|connection (?:was )?(?:reset|closed|lost)|terminated/i, ['connessione interrotta dalla telecamera', 'connection dropped by the camera', 'connexion interrompue par la caméra', 'Verbindung von der Kamera getrennt', 'conexión interrumpida por la cámara']],
  [/SELF_SIGNED|self[- ]signed|CERT_|certificate|UNABLE_TO_VERIFY/i, ['certificato della telecamera non riconosciuto', 'camera certificate not recognised', 'certificat de la caméra non reconnu', 'Zertifikat der Kamera nicht anerkannt', 'certificado de la cámara no reconocido']],
  [/login too frequent|too many (?:login|attempt|failed)|account (?:is )?locked|locked out|temporarily (?:locked|blocked)/i, ['troppi tentativi di accesso: la telecamera li blocca per un po’', 'too many sign-in attempts: the camera blocks them for a while', 'trop de tentatives de connexion : la caméra les bloque un moment', 'zu viele Anmeldeversuche: Die Kamera sperrt sie eine Weile', 'demasiados intentos de acceso: la cámara los bloquea un rato']],
  [/login failed|wrong (?:user|pass)|invalid (?:user|pass|credential)|incorrect (?:user|pass)|bad (?:user|pass|credential)|password (?:error|incorrect|wrong)|unauthori[sz]ed|not ?authori[sz]ed|authentication (?:failed|required)|\b401\b|auth(?:entication)? (?:error|fail)/i, ['utente o password non accettati', 'user name or password not accepted', 'nom d’utilisateur ou mot de passe refusé', 'Benutzername oder Passwort nicht akzeptiert', 'usuario o contraseña no aceptados']],
  [/please login first|login required|session (?:expired|invalid)|token (?:expired|invalid)/i, ['sessione scaduta: serve un nuovo accesso', 'session expired: a new sign-in is needed', 'session expirée : une nouvelle connexion est nécessaire', 'Sitzung abgelaufen: neue Anmeldung nötig', 'sesión caducada: hace falta un nuevo acceso']],
  [/forbidden|permission denied|not permitted|access denied|\b403\b/i, ['operazione non consentita dalla telecamera', 'operation not allowed by the camera', 'opération non autorisée par la caméra', 'Vorgang von der Kamera nicht erlaubt', 'operación no permitida por la cámara']],
  [/not found|no such (?:file|stream|channel)|\b404\b/i, ['percorso o canale non trovato (modello non supportato?)', 'path or channel not found (unsupported model?)', 'chemin ou canal introuvable (modèle non pris en charge ?)', 'Pfad oder Kanal nicht gefunden (Modell nicht unterstützt?)', 'ruta o canal no encontrados (¿modelo no compatible?)']],
  [/\b50[0-4]\b|service unavailable|server busy|device busy|too many (?:connections|sessions|requests)|resource busy/i, ['telecamera occupata o troppi collegamenti: riprova tra poco', 'camera busy or too many connections: try again shortly', 'caméra occupée ou trop de connexions : réessayez dans un instant', 'Kamera ausgelastet oder zu viele Verbindungen: gleich erneut versuchen', 'cámara ocupada o demasiadas conexiones: inténtalo de nuevo en breve']],
  [/fetch failed|network error|request failed|EAI_|ENETDOWN/i, ['connessione non riuscita', 'connection failed', 'connexion échouée', 'Verbindung fehlgeschlagen', 'conexión fallida']],
];

const deviceText = (message, i) => {
  for (const [re, row] of DEVICE_ROWS) {
    if (!re.test(message)) continue;
    const orig = message.trim().replace(/\s+/g, ' ').slice(0, 120);
    return orig.toLowerCase() === row[i].toLowerCase() ? row[i] : `${row[i]} · «${orig}»`;
  }
  return null;
};

/** Traduce un messaggio d'errore italiano nella lingua `lang`; se non lo conosce lo restituisce com'è. I testi delle telecamere (anche in italiano) vedi sopra. */
export function localize(message, lang) {
  if (typeof message !== 'string' || !message || !(lang in LANG_INDEX)) return message;
  const i = LANG_INDEX[lang];
  const hit = exact.get(message);
  if (hit) return hit[i];
  for (const [re, row] of patterns) {
    const m = re.exec(message);
    if (!m) continue;
    // Le parti variabili possono essere a loro volta messaggi noti (es. "SMB: copia non riuscita") o testi delle telecamere.
    return row[i].replace(/\{(\d)\}/g, (_, n) => localize(m.groups[`g${n}`] ?? '', lang));
  }
  return deviceText(message, i) ?? message;
}

/** Vero se il messaggio (con le variabili scritte come {1}, {2}…) ha una voce nella tabella. */
export const isKnown = (message) => exact.has(message) || patterns.some(([re]) => re.test(message));
