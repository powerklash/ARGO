![Argo - local-first cameras, open source](docs/banner.jpg)

# Argo

*[Read in English](README.md)*

Visualizzatore **multi-telecamera locale** per PC e telefono. Reolink, Eufy (P2P locale, video senza cloud), ONVIF e RTSP in un'unica schermata, con eventi, allarmi, ricerca intelligente e riconoscimento di persone, animali e veicoli. Tutto resta nella tua rete.

## Funzioni

- **Video dal vivo** di molte telecamere (WebRTC tramite [go2rtc](https://github.com/AlexxIT/go2rtc)), interfaccia per telefono e PC, installabile nella schermata Home, 5 lingue (it, en, fr, de, es).
- **Ricerca automatica delle telecamere** nella finestra *Nuova telecamera*: con una barra di avanzamento Argo cerca nella rete locale (ricerca ONVIF, broadcast Eufy, scansione delle porte con riconoscimento di Reolink/Hikvision/Dahua/RTSP) e mostra solo le telecamere non ancora aggiunte, pronte per compilare il modulo. Le telecamere collegate a un **Home Hub / NVR Reolink** non hanno un indirizzo proprio: la ricerca chiede all'hub anche l'elenco dei canali (con le credenziali di una telecamera già aggiunta su quell'hub, o quelle scritte nel modulo per un hub nuovo) e mostra i canali non ancora aggiunti; la password non arriva mai al browser. Scansiona la rete privata del server (fino a una /22).
- **Marche**: Reolink (dirette o con Home Hub, anche a batteria), Eufy in P2P locale (senza RTSP; le batterie si possono svegliare a richiesta dove il modello lo consente), ONVIF, RTSP/HTTP generico.
- **Eventi** (movimento, persona, veicolo, animale, pacco, campanello, incendio, allagamento) con immagine, filmato e anteprima H.264 leggera per la riproduzione; l'originale resta alla massima qualità per il download.
- **Ricerca intelligente** in linguaggio naturale («auto bianche passate martedì sera»).
- **Trascrizione audio** (niente cloud): il parlato nel video di ogni evento viene trascritto su questo computer con Whisper, nella lingua scelta in Impostazioni (italiano di default) o riconosciuta in automatico; spenta di default: si accende in Impostazioni per tutti gli eventi, oppure si trascrive un singolo evento dai suoi dettagli.
- **Riconoscimento locale** (niente cloud): volti, singoli animali e singoli veicoli hanno una scheda dove dare un nome; un soggetto nuovo che somiglia a uno noto viene **suggerito** per l'unione. Un video può mostrare più persone, animali o veicoli insieme: ognuno viene riconosciuto e mostrato nell'evento, e l'amministratore può cambiare, togliere o aggiungere soggetti (e spostare o togliere le immagini imparate) quando un abbinamento è sbagliato.
- **Riquadro rosso** in sovraimpressione che segue la figura nei filmati (non inciso nel video, si può togliere).
- **Allerta incendio e allagamento** (controlli euristici sul video, per telecamera, con sirena e banner). Sono approssimativi: **non sostituiscono** un rivelatore di fumo o di allagamento.
- **Eventi Eufy dal cloud**: le notifiche push che Eufy manda all'app (persona, movimento, animale, veicolo, campanello) diventano eventi di Argo con l'anteprima, anche per le telecamere a batteria. Servono l'accesso Eufy e lo strumento di supporto (`install.sh --with-eufy-login`).
- **Registrazioni dell'hub Reolink** nell'elenco eventi (copia leggera scaricata dall'hub o dalla scheda, originale scaricabile), con un tag di provenienza (interno, archivio, hub Reolink, cloud Eufy).
- **Tag sugli eventi e falsi allarmi**: filtro con più tag insieme; si può togliere un tag; un evento incendio/allagamento segnato come falso allarme insegna alla telecamera a ignorare quella zona.
- **Controlli del live**: ferma/avvia ogni telecamera, finestra fluttuante (picture-in-picture) per quella scelta, telecamera offline con l'ultima immagine in verde e un pulsante per aprirne gli eventi.
- **Registro**: un banner flottante e richiudibile a sinistra della griglia che elenca, a righe di testo, tutto ciò che accade, dal più recente e raggruppato per giorno: "Persona rilevata in Giardino", "Campanello suonato in Ingresso", "Garage è offline", "Spazio insufficiente sul server"… Ha i filtri (eventi, movimento, allarmi) e un contatore dei non letti; una riga che appartiene a un evento apre quell'evento. Una casella di ricerca capisce frasi come «cancello persona ieri», «auto bianca dopo le 18» o «batteria», tutto in locale.
- **Allarmi di sistema** (amministratore): poco spazio libero sul disco del server e su quello dell'archivio, telecamera offline (e di nuovo online; le telecamere a batteria che dormono non contano mai come offline), batteria scarica, archivio non raggiungibile, copia di sicurezza fallita o vecchia, certificato HTTPS in scadenza ed errori generici del programma. Soglie e allarmi attivi sono in Impostazioni → Allarmi di sistema; l'allarme si apre quando il problema comincia e si segna come risolto quando finisce (con un margine, per non aprirsi e chiudersi di continuo vicino alla soglia).
- **Notifiche su telefono e PC** (Web Push, senza app e senza account): ogni dispositivo sceglie di cosa essere avvisato (persona, veicolo, animale, volto, pacco, movimento, campanello, incendio, allagamento), quali telecamere escludere, quali allarmi di sistema ricevere e, per l'amministratore, **quali persone, animali e veicoli riconosciuti ignorare per nome** (un evento con soli soggetti silenziati non avvisa; se c'è anche qualcuno di sconosciuto o non silenziato, l'avviso parte). Il tocco sulla notifica apre l'evento. Si attivano da Impostazioni → Notifiche su telefono e PC. Servono HTTPS (il telefono deve fidarsi del certificato) e, su iPhone/iPad, Argo aggiunto alla schermata Home (iOS 16.4 o successivo). Nel servizio di notifiche del browser (Google, Mozilla, Apple o Microsoft) passa solo un breve testo cifrato (nome della telecamera e cosa è stato visto); mai video né immagini.
- **Zoom con la rotella del mouse** su una telecamera in diretta: ingrandisce l'immagine dentro la sua finestra fino a 8× attorno al puntatore (zoom digitale, non PTZ), si trascina per spostarla, Esc o il pulsante "N×" per tornare a 1×. Con le viste a scorrimento la rotella ingrandisce solo la telecamera selezionata o ingrandita, così può ancora scorrere la griglia.
- **Timeline**: i filmati disposti come in un programma di montaggio, una traccia per telecamera (le sovrapposizioni su righe distinte), riprodotti in ordine di orario nell'arco di tempo scelto. Zoom con la rotella, barra rossa trascinabile, le telecamere attive nello stesso momento accanto al video principale, rallentatore e velocità aumentata.
- **Esclusioni dalle registrazioni**: per ogni telecamera si scelgono i tipi di evento da non registrare (incendio e allagamento si registrano sempre).
- **Cursori di visibilità** per il riconoscimento di volti, animali e veicoli; i soggetti con nome sono colorati per tipo.
- **CPU e memoria** del contenitore di Argo nella barra in alto (solo amministratore).
- **Archivio di rete**: sposta i filmati vecchi su SMB, WebDAV o cartella montata, restando ricercabili e riproducibili.
- **Utenti e permessi**: amministratore e livelli *Guarda* / *Controlla* per telecamera, password scrypt, blocco dopo tentativi falliti, protezione CSRF.
- Popup del campanello con audio bidirezionale, icone e stato Home Assistant (token solo sul server; icone monocromatiche di Home Assistant con ricerca in più lingue, oltre alle emoji), icone batteria, pagina per scaricare il certificato sul telefono.

## Telecamere provate

Telecamere con cui Argo è stato provato su un'installazione reale. Gli altri modelli delle stesse marche di solito funzionano; se ne provi uno non in elenco, segnalalo in una issue.

| Marca | Modello | Collegamento | Note |
|---|---|---|---|
| Reolink | Telecamere dietro un Reolink Home Hub (cablate e a batteria) | Canali del hub, tramite il hub | Eventi, modalità privacy e registrazioni del hub funzionano; le telecamere a batteria si possono svegliare |
| Reolink | RLC-510A | Diretta o tramite il Home Hub | Eventi, modalità privacy |
| Reolink | RLC-520A | Diretta o tramite il Home Hub | Eventi, modalità privacy |
| Reolink | E1 | Diretta o tramite il Home Hub | Eventi, modalità privacy |
| Reolink | E1 Pro | Diretta o tramite il Home Hub | Eventi, modalità privacy |
| Reolink | E1 Zoom | Diretta o tramite il Home Hub | Eventi, modalità privacy |
| Reolink | Doorbell PoE | Diretta o tramite il Home Hub | Eventi del campanello e audio bidirezionale |
| Reolink | Argus Solar | Diretta o tramite il Home Hub | A batteria; si può svegliare |
| Reolink | Argus 4 Pro | Diretta o tramite il Home Hub | A batteria; si può svegliare |
| Eufy | S340 (SoloCam, a batteria) | P2P locale | H.265: i browser che non lo decodificano ricevono una conversione H.264 |
| Eufy | S40 (SoloCam, a batteria) | P2P locale | Svegliata subito a un evento push; serve l'account proprietario della telecamera |
| Eufy | T84A1 (telecamere cablate all'ingresso) | P2P locale | Serve l'account proprietario della telecamera |
| Tapo | C210 | ONVIF (porta 2020) / RTSP | Trovata dalla ricerca telecamere; prima crea l'account della telecamera nell'app Tapo |

## Immagini

> Solo dati di esempio: telecamere, persone, animali e veicoli qui sotto sono fittizi (illustrazioni, interfaccia in inglese).

**Vista live** di tutte le telecamere in un'unica schermata:

![Vista live](docs/screenshots/grid.png)

**Eventi** con ricerca e il sottile riquadro rosso che segue il soggetto nel filmato (si può disattivare):

![Eventi e riquadro rosso](docs/screenshots/event-tracking.png)

**Persone, animali e veicoli** hanno ciascuno la propria scheda dove dare un nome. Quando uno nuovo somiglia a uno già noto, Argo suggerisce di unirli:

![Persone con suggerimento di unione](docs/screenshots/people.png)

![Veicoli con suggerimento di unione](docs/screenshots/vehicles.png)

![Animali](docs/screenshots/pets.png)

**Registro**: eventi e allarmi di sistema a righe di testo, dal più recente. Una riga che ha un evento lo apre:

![Registro](docs/screenshots/journal.png)

**Allerta incendio e allagamento**: compaiono sirena e banner quando una telecamera vede fiamme o acqua sul pavimento.

![Banner allerta incendio](docs/screenshots/alarm.png)

Si sceglie per ogni telecamera cosa sorvegliare (controlli approssimativi, non sostituiscono un rilevatore di fumo o di allagamento):

![Impostazioni incendio e allagamento](docs/screenshots/settings-alerts.png)

## Avvio rapido (Windows o Linux, per prove)

Servono Node.js 22+, ffmpeg nel `PATH` e il programma [go2rtc](https://github.com/AlexxIT/go2rtc/releases) in `bin/` (`go2rtc.exe` / `go2rtc`).

```bash
npm install
node tools/get-models.mjs   # facoltativo: modelli di riconoscimento (~100 MB)
node tools/get-models.mjs --transcribe   # facoltativo: modello per trascrivere l'audio degli eventi (~80 MB)
node tools/get-models.mjs --attire   # facoltativo: ricerca di costumi e nudo, per trovare ed eliminare quegli eventi (~89 MB)
node server.js              # http://localhost:8780
```

Al **primo avvio** viene creato l'utente `admin` con una password casuale, stampata nel log e scritta in `data/first-run-admin.txt` (si cancella dopo il cambio). In alternativa imposta `ADMIN_USERNAME` e `ADMIN_PASSWORD` prima del primo avvio. Su Windows `start.bat` avvia tutto.

## Installazione su Proxmox (consigliata)

Serve un host Proxmox VE sulla stessa rete di livello 2 delle telecamere (per il rilevamento Eufy) e internet.

1. Sul PC crea il pacchetto: `powershell -File deploy\pack.ps1` → `dist\cam-app.tar.gz`.
2. Copia pacchetto e cartella `deploy` sull'host Proxmox (`scp`).
3. Sull'host, come root:

   ```bash
   bash deploy/proxmox/create-ct.sh --tarball cam-app.tar.gz --ip dhcp
   # IP fisso:  --ip 192.168.1.90/24 --gw 192.168.1.1     VLAN: --vlan 20
   # altre opzioni: --ctid, --cores, --memory, --disk, --storage, --bridge, --pubkey FILE, --with-models, --with-eufy-login
   ```

   Crea un CT Debian non privilegiato (2 core, 2 GB, 32 GB), installa Node 22, ffmpeg, go2rtc, un certificato HTTPS autofirmato e il servizio `cam-app`, poi stampa l'indirizzo.
4. Apri `https://IP-DEL-CT:8780` (conferma il certificato autofirmato una volta; la pagina *Certificato* aiuta sul telefono).

**Porte**: `8780/tcp` (interfaccia) e `8555/tcp+udp` (WebRTC). Se i client sono in un'altra rete la 8555 deve essere raggiungibile, altrimenti il video ripiega su HTTP, più pesante. `WEBRTC_CANDIDATES` in `/etc/cam-app.env` deve contenere l'indirizzo del CT.

**Aggiornare**: crea un nuovo pacchetto, copia nel CT il pacchetto e `deploy/install.sh`, ed esegui `bash /root/install.sh --update --tarball /root/cam-app.tar.gz`. Aggiorna anche Node.js (ultima 22.x), i pacchetti di sistema e il servizio; i dati in `/var/lib/cam-app` e `/etc/cam-app.env` non si toccano. Non aggiornare copiando i file a mano: le modifiche al servizio e ai certificati non arriverebbero. Prima fai uno snapshot da Proxmox.

**Dati e backup**: tutto sta in `/var/lib/cam-app` (`cameras.json` con le credenziali, `cam-app.db`, `settings.json`, `eufy-account.json`, `events/`, `models/`). Questi file non vanno condivisi.

**Backup e ripristino** (`argo-backup`, `argo-restore`, installati da `install.sh`): copia cifrata di telecamere e credenziali, impostazioni, database (utenti, eventi, soggetti), impostazioni Eufy/Home Assistant/archivio, volti riconosciuti, chiave in `/etc/cam-app.env` e certificati in `/etc/cam-app`, scritta su un dispositivo esterno (chiavetta USB, cartella NAS) già montato. Modelli, ultime immagini e cache dell'archivio non ci sono; filmati e istantanee degli eventi solo con `--with-events`.
```
argo-backup --setup --dest /mnt/backup --require-mount   # una volta: salva le scelte, crea la password di cifratura
                                                         # (mostrata UNA volta: conservala altrove) e attiva il timer giornaliero
argo-backup                                              # esegue subito una copia
argo-restore --latest /mnt/backup                        # su un computer nuovo, dopo install.sh
```
In Impostazioni → Copia di sicurezza un amministratore vede l'esito dell'ultima copia, sceglie la destinazione tra i dispositivi montati, la programmazione e quante copie tenere, ne esegue una subito e ripristina una copia (con la sua password; il servizio si riavvia e ciò che c'era resta da parte). Serve `install.sh --update`. Per sostituire un computer guasto: installa Argo con `install.sh`, collega il dispositivo, esegui `argo-restore`. Tornano dati, chiave e certificati (i telefoni continuano a fidarsi della stessa autorità locale); ciò che c'era prima resta da parte come `*.prima-del-ripristino-<data>`. Non tenere acceso insieme il vecchio e il nuovo computer con le stesse telecamere. La copia contiene segreti: è sempre cifrata (AES-256, PBKDF2) e senza la password non si apre; la password non è salvata nella copia.

**Cambio dell'indirizzo IP** (Impostazioni → Rete, amministratore; oppure `argo-netconfig`): porta la scheda di rete cablata da indirizzo automatico (DHCP) a fisso (indirizzo, maschera, gateway, DNS) e viceversa, per esempio dopo l'installazione da ISO su un hardware proprio. Si accettano solo indirizzi privati (10.x, 172.16–31.x, 192.168.x): l'autorità locale che firma il certificato non può emetterne per altri. Argo riscrive la configurazione della scheda (`ifupdown`, `/etc/network/interfaces`, oppure `systemd-networkd`), aggiorna `WEBRTC_CANDIDATES` in `/etc/cam-app.env` e si riavvia, il che rinnova il certificato HTTPS per il nuovo indirizzo; sui telefoni non serve reinstallare l'autorità. Siccome un indirizzo sbagliato renderebbe Argo irraggiungibile, la modifica resta **in attesa**: apri Argo dal nuovo indirizzo (si accede di nuovo) e premi «Conferma» entro pochi minuti, altrimenti — o se il computer si riavvia prima — tornano da sole le impostazioni di prima. Una scheda con ponti, VLAN, bond, Wi-Fi o comandi `up`/`down` viene rifiutata invece di essere riscritta, e nei contenitori (Proxmox/LXC: la rete si cambia dall'host) o con NetworkManager la funzione non c'è. Serve `install.sh --update` su un computer o una VM; non provato su ogni hardware.
```
argo-netconfig                                            # rete attuale ed eventuale modifica in attesa
argo-netconfig --static 192.168.1.50/24 --gateway 192.168.1.1 --dns 192.168.1.1,1.1.1.1
argo-netconfig --dhcp                                     # torna all'indirizzo automatico
argo-netconfig --confirm                                  # oppure --revert; --no-rollback salta il timer di sicurezza
```

**Dischi USB** (Impostazioni → Dischi USB, amministratore; oppure `argo-usb`): elenca le chiavette e i dischi esterni collegati al computer su cui gira Argo (solo partizioni di dischi USB o rimovibili con file system ext4, XFS, Btrfs, exFAT, NTFS o FAT, mai il disco di sistema) e permette di **Montare** un disco con un clic e di **Smontarlo** prima di scollegarlo. Nulla si monta da solo e dopo un riavvio i dischi vanno montati di nuovo. Il disco si monta in `/mnt/usb-<etichetta>` con `nosuid,nodev,noexec`; su ext4/XFS/Btrfs Argo crea nella radice una cartella `Argo`, dell'utente dell'app, che è quella usata dall'archivio (Impostazioni → Archivio di rete → Cartella la propone, con lo spazio libero); su exFAT/NTFS/FAT l'intero disco appartiene all'utente dell'app. Per la copia di sicurezza si sceglie, tra le destinazioni, il punto di mount del disco (`/mnt/usb-<etichetta>`). L'app non monta nulla da sola: lascia una richiesta che un servizio di root riconvalida contro i dischi che il sistema vede in quel momento (la partizione si sceglie da quell'elenco, mai da un percorso scritto nella richiesta; si smonta solo ciò che è stato montato in `/mnt/usb-…`). Non è disponibile nei contenitori (Proxmox/LXC: il disco si collega all'host e si passa al contenitore come punto di mount). Serve `install.sh --update` su un computer o una VM; non provato su ogni hardware. Monta solo dischi di cui ti fidi: il kernel interpreta il file system di qualunque cosa venga collegata.
```
argo-usb                       # dischi USB visti dal sistema e dove sono montati
argo-usb --mount sdb1          # monta (il nome è quello dell'elenco)
argo-usb --umount sdb1         # smonta, poi scollega
```

## Telecamere Eufy

Video e impostazioni si leggono in locale via P2P. **Accedi a Eufy con l'account che possiede le telecamere** (l'amministratore): se Argo è collegato con un account a cui la telecamera è solo *condivisa*, la telecamera rifiuta l'avvio del video ("account non valido") e il log lo segnala. Serve un **accesso una tantum al cloud** per leggere l'ID account e le chiavi dei dispositivi:

```bash
cd tools/eufy-login && npm install
EUFY_CIPHERS="<seriale>=<cipherId>,..." DATA_DIR=/var/lib/cam-app node login.mjs
```

Le credenziali le digiti nel terminale e non vengono salvate. `node tools/eufy-discover.js` trova le telecamere e i cipherID in rete. Le SoloCam a batteria dormono: l'app invia pacchetti di ricerca finché rispondono e si collega subito; alcuni modelli (ad esempio la S340) non rispondono ai pacchetti locali finché dormono, quindi l'app può anche **svegliarli tramite i server P2P di Eufy, come fa l'app ufficiale** (dal cloud passa solo la richiesta di sveglia; il video resta locale). Il modo più semplice è **Impostazioni → Telecamere Eufy → Collega account** nell'app (solo amministratore): inserisci email e password Eufy (e captcha/codice se li chiede). Vanno solo ai server Eufy e non vengono salvate; le telecamere dell'account compaiono poi in elenco con il pulsante **Aggiungi**. Serve lo strumento di accesso installato sul server (`install.sh --with-eufy-login`). Lo stesso si può fare da terminale:

```bash
cd tools/eufy-login && DATA_DIR=/var/lib/cam-app node login.mjs --wake-only
```

Salva `eufy-cloud.json` (server P2P e una chiave di sveglia temporanea di circa 30 minuti) ed `eufy-session.json` (il **token di accesso Eufy, non la password**, valido circa 30 giorni), entrambi con permessi ristretti. L'app rinnova da sola la chiave con il token; quando il token scade (lo dice il log) si rilancia il comando. Con `--no-session` il token non viene salvato (la sveglia funziona solo per 30 minuti dopo ogni accesso); cancellando `eufy-session.json` si toglie l'accesso.

## Variabili d'ambiente

| Variabile | Significato |
|---|---|
| `DATA_DIR` | cartella dei dati (predefinita `./data`) |
| `HOST`, `PORT` | indirizzo e porta (predefiniti `127.0.0.1`, `8780`; `0.0.0.0` nel CT) |
| `TLS_CERT`, `TLS_KEY` | certificato e chiave per HTTPS |
| `TRUST_PROXY` | IP del reverse proxy (più indirizzi separati da virgole): solo da lì si leggono le intestazioni `X-Forwarded-*` (il proxy deve inoltrare anche i WebSocket). `1` = da qualunque mittente, sconsigliato |
| `WEBRTC_CANDIDATES` | `IP:8555` con cui i client raggiungono il video |
| `GO2RTC_BIN` | percorso di go2rtc |
| `INTERNAL_PORT` | porta solo-loopback del flusso Eufy (predefinita `PORT+1`) |
| `GO2RTC_HARDWARE` | `1` prova l'accelerazione hardware per la conversione in H.264 offerta ai browser senza H.265 (serve `/dev/dri`) |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | amministratore del primo avvio |
| `PUSH_ALLOWED_HOSTS` | altri servizi di notifica (nomi di host separati da virgole) ammessi per le notifiche push, oltre a quelli di Chrome/Edge, Firefox, Safari e Windows; per esempio un server UnifiedPush/ntfy proprio |
| `PUSH_SUBJECT` | indirizzo di contatto (`https://…` o `mailto:`) mandato ai servizi di notifica con la firma del server (predefinito: la pagina del progetto) |
| `CAMAPP_SECRET_KEY` | chiave che cifra a riposo le credenziali delle telecamere e i token (la genera l'installazione in `/etc/cam-app.env`; fanne una copia). `CAMAPP_KEY_FILE` indica invece un file di chiave; `CAMAPP_SECRETS=off` lascia i file in chiaro |

Microfono (parlare al campanello) e notifiche del browser richiedono HTTPS.

## Limiti noti

- I messaggi d'errore che arrivano dalle telecamere stesse (il testo dopo i due punti, ad esempio il motivo di un accesso rifiutato) sono tradotti quando corrispondono a un caso noto (connessione rifiutata o scaduta, password errata, troppi tentativi, percorso non trovato…), con il testo originale accanto alla traduzione; un messaggio sconosciuto si vede come lo manda il dispositivo. Anche quelli di Argo sono tradotti (it, en, fr, de, es — vedi `lib/errors-i18n.js`, controllo con `node tools/check-errors.mjs`).
- Le credenziali sono cifrate a riposo, ma un programma che parla con una telecamera le ha in chiaro in memoria (Argo, go2rtc): tieni telecamere e server in una rete dedicata e considera amministratore chiunque abbia accesso al contenitore (vedi [SECURITY.md](SECURITY.md)). Argo non le mette nelle righe di comando e tiene la chiave dei segreti lontana da go2rtc, ffmpeg e smbclient.
- Video Eufy in H.265 (S340): i browser che decodificano H.265 ricevono il flusso diretto, gli altri una conversione in H.264 fatta da ffmpeg finché qualcuno guarda, che usa CPU nel contenitore (`GO2RTC_HARDWARE=1` prova l'accelerazione hardware se c'è `/dev/dri`).
- Incendio/allagamento sono controlli euristici; la precisione del riconoscimento dipende dalla qualità delle telecamere e dalle soglie (regolabili nelle Impostazioni).

Vedi [SECURITY.md](SECURITY.md) e [THIRD_PARTY.md](THIRD_PARTY.md). Licenza [MIT](LICENSE).

## Segnalare un problema

Nell'app, **Impostazioni → Segnala un problema → BUG REPORT** (solo amministratore) crea un testo con lo stato dell'installazione e gli ultimi log, con indirizzi, password e nomi oscurati. Rileggilo, poi allegalo a una [segnalazione su GitHub](https://github.com/powerklash/ARGO/issues) indicando marca e modello della telecamera e cosa stavi facendo.

## Sostieni il progetto

[GitHub Sponsors](https://github.com/sponsors/powerklash) · [Ko-fi](https://ko-fi.com/powerklash) · [Buy Me a Coffee](https://buymeacoffee.com/powerklash)
