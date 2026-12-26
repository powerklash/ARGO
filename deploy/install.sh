#!/usr/bin/env bash
# Argo — installazione (o aggiornamento) su Debian/Ubuntu. Pensata per un CT Proxmox,
# va lanciata come root DENTRO il contenitore.
#
#   bash install.sh --env-only                       solo l'ambiente (Node, ffmpeg, go2rtc, utente, servizio)
#   bash install.sh --tarball cam-app.tar.gz         ambiente + app (prima installazione)
#   bash install.sh --update --tarball cam-app.tar.gz
#                                                    aggiornamento: app, Node.js (ultima versione della stessa linea),
#                                                    pacchetti di sistema, servizio systemd. I dati e /etc/cam-app.env
#                                                    restano; HTTPS e strumento Eufy come nell'installazione esistente.
#   opzioni:  --with-models        scarica i modelli del riconoscimento volti/mezzi, trascrizione audio e ricerca costumi/nudo (~240 MB;
#                                  quest'ultimo arriva comunque con ogni --update)
#             --with-eufy-login    installa lo strumento di accesso Eufy (tools/eufy-login)
#             --no-tls             non crea il certificato HTTPS autofirmato (es. dietro un reverse proxy)
#             --renew-ca           crea una nuova autorità locale (con i vincoli sui nomi): va REINSTALLATA su tutti i
#                                  dispositivi (pagina /cert.html), e la vecchia va rimossa da ciascuno
#
# Aggiornare sempre con questo script, non copiando i file a mano: così arrivano anche le modifiche al servizio, ai
# certificati e a Node.js.
#
# Variabili: APP_DIR (/opt/cam-app), DATA_DIR (/var/lib/cam-app), NODE_MAJOR (22), GO2RTC_VERSION (1.9.15),
#            GO2RTC_SHA256 (impronta del binario, obbligatoria se cambi versione e GitHub non la pubblica)
set -euo pipefail

# Dentro un CT, "pct exec" parte con un PATH ridotto e senza lingua: si impostano a mano.
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:${PATH:-}"
export LC_ALL=C.UTF-8 LANG=C.UTF-8

APP_DIR="${APP_DIR:-/opt/cam-app}"
DATA_DIR="${DATA_DIR:-/var/lib/cam-app}"
CONF_DIR=/etc/cam-app
ENV_FILE=/etc/cam-app.env
SVC_USER=camapp
NODE_MAJOR="${NODE_MAJOR:-22}"
GO2RTC_VERSION="${GO2RTC_VERSION:-1.9.15}"

TARBALL=""
ENV_ONLY=0
WITH_MODELS=0
WITH_EUFY=0
TLS=1
UPDATE=0
RENEW_CA=0

log() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m!!\033[0m %s\n' "$*" >&2; }
die() { printf '\033[1;31mErrore:\033[0m %s\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --tarball) TARBALL="${2:?manca il file}"; shift 2 ;;
    --env-only) ENV_ONLY=1; shift ;;
    --with-models) WITH_MODELS=1; shift ;;
    --with-eufy-login) WITH_EUFY=1; shift ;;
    --no-tls) TLS=0; shift ;;
    --update) UPDATE=1; shift ;;
    --renew-ca) RENEW_CA=1; shift ;;
    -h|--help) sed -n '2,24p' "$0"; exit 0 ;;
    *) die "opzione sconosciuta: $1" ;;
  esac
done

[ "$(id -u)" -eq 0 ] || die "va eseguito come root"
command -v apt-get >/dev/null || die "serve un sistema Debian/Ubuntu (apt)"
[ -z "$TARBALL" ] || [ -f "$TARBALL" ] || die "file non trovato: $TARBALL"
[ -n "$TARBALL" ] || ENV_ONLY=1

# Lo strumento Eufy già installato resta installato (l'app viene sostituita insieme alla cartella tools/).
if [ -d "$APP_DIR/tools/eufy-login/node_modules" ]; then WITH_EUFY=1; fi
if [ "$UPDATE" -eq 1 ]; then
  [ -n "$TARBALL" ] || die "--update richiede --tarball <pacchetto>"
  [ -f "$APP_DIR/server.js" ] || die "nessuna installazione da aggiornare in $APP_DIR (per la prima installazione: --tarball senza --update)"
  # HTTPS come nell'installazione esistente: un'installazione dietro reverse proxy (--no-tls) resta senza certificati
  # e senza la porta 80.
  if [ -f "$ENV_FILE" ] && ! grep -q '^TLS_CERT=' "$ENV_FILE"; then TLS=0; fi
  log "Aggiornamento di $APP_DIR (HTTPS: $([ "$TLS" -eq 1 ] && echo sì || echo no), strumento Eufy: $([ "$WITH_EUFY" -eq 1 ] && echo sì || echo no))"
fi

case "$(uname -m)" in
  x86_64) NODE_ARCH=x64; GO_ARCH=amd64 ;;
  aarch64) NODE_ARCH=arm64; GO_ARCH=arm64 ;;
  *) die "architettura non supportata: $(uname -m)" ;;
esac

# ---------- 1. pacchetti ----------
log "Pacchetti di sistema (ffmpeg, openssl, curl…)"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends ca-certificates curl xz-utils ffmpeg openssl tar procps iproute2 smbclient gpgv >/dev/null

# ---------- 2. Node.js (serve la versione con node:sqlite senza opzioni: >= 22.13) ----------
# Si installa da nodejs.org e, a ogni esecuzione, si porta all'ultima versione della linea NODE_MAJOR (aggiornamenti
# di sicurezza). L'elenco delle impronte SHA-256 è firmato dal team di Node.js: la firma si verifica con le loro chiavi
# pubbliche prese da un'altra fonte (nodejs/release-keys su GitHub), così un solo sito compromesso non basta.
node_ok() {
  command -v node >/dev/null || return 1
  node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=13)?0:1)' 2>/dev/null
}
node_cur="$(command -v node >/dev/null && node -p 'process.versions.node' 2>/dev/null || true)"
nbase="https://nodejs.org/dist/latest-v${NODE_MAJOR}.x"
ntmp="$(mktemp -d)"
node_latest=""
node_file=""
if curl -fsSL -o "$ntmp/SHASUMS256.txt" "$nbase/SHASUMS256.txt" \
  && curl -fsSL -o "$ntmp/SHASUMS256.txt.sig" "$nbase/SHASUMS256.txt.sig" \
  && curl -fsSL -o "$ntmp/release-keys.kbx" "https://github.com/nodejs/release-keys/raw/HEAD/gpg/pubring.kbx"; then
  gpgv --keyring "$ntmp/release-keys.kbx" "$ntmp/SHASUMS256.txt.sig" "$ntmp/SHASUMS256.txt" >/dev/null 2>&1 \
    || { rm -rf "$ntmp"; die "firma dell'elenco delle impronte di Node.js non valida: non installo nulla"; }
  node_file="$(grep -oE "node-v[0-9.]+-linux-${NODE_ARCH}\.tar\.xz$" "$ntmp/SHASUMS256.txt" | head -n1 || true)"
  node_latest="$(printf '%s' "$node_file" | sed -E 's/^node-v([0-9.]+)-.*/\1/')"
fi
newest() { printf '%s\n%s\n' "$1" "$2" | sort -V | tail -n1; }
if node_ok && [ -n "$node_latest" ] && [ "$(newest "$node_cur" "$node_latest")" = "$node_cur" ]; then
  log "Node.js $node_cur: già aggiornato"
elif node_ok && [ "$(command -v node)" != /usr/local/bin/node ]; then
  warn "Node.js $node_cur non è stato installato da questo script ($(command -v node)): aggiornalo con il suo gestore${node_latest:+ (ultima ${NODE_MAJOR}.x: $node_latest)}"
elif [ -z "$node_latest" ]; then
  if node_ok; then warn "impossibile controllare gli aggiornamenti di Node.js: resta la $node_cur"; else rm -rf "$ntmp"; die "Node.js ${NODE_MAJOR}.x non scaricabile da $nbase"; fi
else
  log "Installo Node.js $node_latest${node_cur:+ (era $node_cur)} da nodejs.org (firma e SHA-256 verificati)"
  curl -fsSL -o "$ntmp/$node_file" "$nbase/$node_file"
  (cd "$ntmp" && grep -E "  $node_file\$" SHASUMS256.txt | sha256sum -c - >/dev/null) || { rm -rf "$ntmp"; die "SHA-256 di Node.js non corrisponde"; }
  tar -xJf "$ntmp/$node_file" -C /usr/local --strip-components=1 --no-same-owner --exclude='*.md' --exclude='LICENSE'
  node_ok || { rm -rf "$ntmp"; die "installazione di Node.js non riuscita"; }
  log "Node.js installato: $(node -v)"
fi
rm -rf "$ntmp"

# ---------- 3. utente di servizio e cartelle ----------
if ! id "$SVC_USER" >/dev/null 2>&1; then
  log "Creo l'utente di servizio '$SVC_USER'"
  useradd --system --home-dir "$DATA_DIR" --shell /usr/sbin/nologin "$SVC_USER"
fi
mkdir -p "$APP_DIR/bin" "$DATA_DIR" "$CONF_DIR"
chown "$SVC_USER":"$SVC_USER" "$DATA_DIR"
chmod 750 "$DATA_DIR"

# ---------- 4. go2rtc ----------
go2rtc_version() { "$APP_DIR/bin/go2rtc" -version 2>/dev/null | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -n1 || true; }
if [ -x "$APP_DIR/bin/go2rtc" ] && [ "$(go2rtc_version)" = "$GO2RTC_VERSION" ]; then
  log "go2rtc ${GO2RTC_VERSION} già presente"
else
  log "Scarico go2rtc ${GO2RTC_VERSION} da GitHub"
  url="https://github.com/AlexxIT/go2rtc/releases/download/v${GO2RTC_VERSION}/go2rtc_linux_${GO_ARCH}"
  tmp="$(mktemp)"
  curl -fsSL -o "$tmp" "$url"
  # Impronta attesa: scritta qui per la versione prevista (non dipende da ciò che risponde la rete), oppure passata con
  # GO2RTC_SHA256, oppure per altre versioni quella pubblicata da GitHub. Senza un'impronta da confrontare non si installa.
  want="${GO2RTC_SHA256:-}"
  if [ -z "$want" ] && [ "$GO2RTC_VERSION" = "1.9.15" ]; then
    case "$GO_ARCH" in
      amd64) want=20b46c6910734cb05ecefb234066f36868ff19b42ba1418a7a32e13a3e035712 ;;
      arm64) want=af416f22b21a24ab83b8d78642190b4932ae695b4e386853f11d1b0319781763 ;;
    esac
  fi
  if [ -z "$want" ]; then
    want="$(curl -fsSL "https://api.github.com/repos/AlexxIT/go2rtc/releases/tags/v${GO2RTC_VERSION}" 2>/dev/null \
      | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const a=JSON.parse(s).assets.find(x=>x.name===process.argv[1]);console.log((a&&a.digest||"").replace("sha256:",""))}catch{console.log("")}})' "go2rtc_linux_${GO_ARCH}" || true)"
  fi
  got="$(sha256sum "$tmp" | cut -d' ' -f1)"
  if [ -z "$want" ]; then rm -f "$tmp"; die "impronta di go2rtc ${GO2RTC_VERSION} non disponibile: indicala con GO2RTC_SHA256=<sha256> (scaricato: $got)"; fi
  if [ "$want" != "$got" ]; then rm -f "$tmp"; die "SHA-256 di go2rtc non corrisponde (atteso $want, scaricato $got)"; fi
  install -m 0755 "$tmp" "$APP_DIR/bin/go2rtc"
  rm -f "$tmp"
  log "go2rtc installato (sha256 $got)"
fi

# ---------- 5. app ----------
if [ "$ENV_ONLY" -eq 0 ]; then
  log "Installo l'app da $TARBALL"
  systemctl stop cam-app 2>/dev/null || true
  for item in lib public tools deploy server.js package.json package-lock.json; do rm -rf "${APP_DIR:?}/$item"; done
  tar -xzf "$TARBALL" -C "$APP_DIR"
  (cd "$APP_DIR" && npm ci --omit=dev --no-audit --no-fund --loglevel=error)
  if [ "$WITH_EUFY" -eq 1 ] && [ -f "$APP_DIR/tools/eufy-login/package.json" ]; then
    log "Installo lo strumento di accesso Eufy"
    # Versioni esatte del lockfile e nessuno script d'installazione dei pacchetti: questo strumento tratta le
    # credenziali Eufy e riceve la chiave dei segreti, quindi niente aggiornamenti silenziosi delle sue dipendenze.
    (cd "$APP_DIR/tools/eufy-login" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error)
  fi
  # Il codice è di root e l'utente del servizio non può modificarlo: cartelle 755, file 644 (i pacchetti preparati
  # su Windows arrivano con permessi larghi, ad esempio lib 777 e server.js 666), eseguibili solo dove servono.
  # L'unico posto dove il servizio scrive è $DATA_DIR.
  chown -R root:root "$APP_DIR"
  find "$APP_DIR" -type d -exec chmod 755 {} +
  find "$APP_DIR" -type f ! -path '*/node_modules/*' -exec chmod 644 {} +
  find "$APP_DIR" -type f -path '*/node_modules/*' -exec chmod u+rw,go+r,go-w {} +
  for f in "$APP_DIR"/deploy/* "$APP_DIR"/deploy/proxmox/*; do
    if [ -f "$f" ] && [ "$(head -c2 "$f")" = "#!" ]; then chmod 755 "$f"; fi
  done
  chmod 755 "$APP_DIR/bin/go2rtc"
  # Dati di installazioni precedenti: solo il proprietario li legge (database, credenziali delle telecamere).
  find "$DATA_DIR" -maxdepth 1 -type f -exec chmod 600 {} + 2>/dev/null || true
  if [ "$WITH_MODELS" -eq 1 ]; then
    log "Scarico i modelli di riconoscimento e di trascrizione audio (~150 MB, SHA-256 verificato)"
    runuser -u "$SVC_USER" -- env DATA_DIR="$DATA_DIR" node "$APP_DIR/tools/get-models.mjs" --transcribe
  fi
fi

# ---------- 6. indirizzo del contenitore e HTTPS ----------
IP="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src"){print $(i+1); exit}}')"
[ -n "$IP" ] || IP="$(hostname -I | awk '{print $1}')"

if [ "$TLS" -eq 1 ]; then
  # Autorità locale (10 anni, da installare una volta sui dispositivi) + certificato del server (800 giorni, con
  # serverAuth e SAN: è ciò che iPhone/iPad e Chrome richiedono). Lo script gira anche a ogni avvio del servizio e
  # rinnova il certificato del server se sta per scadere o se l'indirizzo IP è cambiato.
  cat > /usr/local/bin/cam-app-certs <<'CERTS'
#!/bin/bash
set -e
CONF=/etc/cam-app
SVC=camapp
mkdir -p "$CONF"; cd "$CONF"
if [ ! -f ca.crt ] || [ ! -f ca.key ]; then
  # Vincoli sui nomi: l'autorità, installata come attendibile sui telefoni, può firmare SOLO per indirizzi privati e
  # nomi locali. Senza, chi ottenesse questa chiave potrebbe intercettare il traffico di quei telefoni verso qualsiasi
  # sito (banca, posta…).
  nc="critical,permitted;IP:192.168.0.0/255.255.0.0,permitted;IP:10.0.0.0/255.0.0.0,permitted;IP:172.16.0.0/255.240.0.0"
  nc="$nc,permitted;IP:127.0.0.0/255.0.0.0,permitted;DNS:localhost,permitted;DNS:cam-app,permitted;DNS:lan"
  nc="$nc,permitted;DNS:local,permitted;DNS:home.arpa,permitted;DNS:internal"
  case "$(hostname)" in localhost|cam-app) ;; *) nc="$nc,permitted;DNS:$(hostname)" ;; esac
  openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj "/CN=Argo local CA" -sha256 \
    -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -addext "nameConstraints=$nc" \
    -keyout ca.key -out ca.crt 2>/dev/null
  chmod 600 ca.key
fi
ips="$(hostname -I | tr ' ' '\n' | grep -E '^[0-9]+\.' || true)"
san="DNS:$(hostname),DNS:cam-app,DNS:localhost,IP:127.0.0.1"
for a in $ips; do san="$san,IP:$a"; done
need=0
[ -f tls.crt ] && [ -f tls.key ] || need=1
if [ $need -eq 0 ]; then
  openssl x509 -checkend $((30*86400)) -noout -in tls.crt >/dev/null || need=1
  openssl verify -CAfile ca.crt tls.crt >/dev/null 2>&1 || need=1
  for a in $ips; do openssl x509 -in tls.crt -noout -ext subjectAltName 2>/dev/null | grep -q "$a" || need=1; done
fi
if [ $need -eq 1 ]; then
  openssl req -newkey rsa:2048 -nodes -subj "/CN=cam-app" -keyout tls.key -out tls.csr 2>/dev/null
  printf 'subjectAltName=%s\nextendedKeyUsage=serverAuth\nkeyUsage=critical,digitalSignature,keyEncipherment\nbasicConstraints=CA:FALSE\n' "$san" > ext.cnf
  openssl x509 -req -in tls.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 800 -sha256 -extfile ext.cnf -out tls.crt 2>/dev/null
  rm -f tls.csr ext.cnf ca.srl
fi
chown root:"$SVC" tls.key tls.crt ca.crt
chmod 640 tls.key; chmod 644 tls.crt ca.crt
CERTS
  chmod 755 /usr/local/bin/cam-app-certs
  if [ "$RENEW_CA" -eq 1 ] && [ -f "$CONF_DIR/ca.crt" ]; then
    old="old-$(date +%Y%m%d-%H%M%S)"
    mv "$CONF_DIR/ca.crt" "$CONF_DIR/ca.crt.$old"
    mv "$CONF_DIR/ca.key" "$CONF_DIR/ca.key.$old"
    warn "creo una nuova autorità locale: reinstallala su ogni dispositivo (pagina /cert.html) e rimuovi la vecchia"
  fi
  log "Preparo i certificati HTTPS (autorità locale + server)"
  /usr/local/bin/cam-app-certs
  if ! openssl x509 -in "$CONF_DIR/ca.crt" -noout -ext nameConstraints 2>/dev/null | grep -q Permitted; then
    warn "l'autorità locale non ha vincoli sui nomi (creata da una versione precedente): con --renew-ca se ne crea una"
    warn "che può firmare solo per indirizzi e nomi locali (poi va reinstallata sui dispositivi)"
  fi
fi

# ---------- 7. configurazione ----------
if [ ! -f "$ENV_FILE" ]; then
  log "Scrivo $ENV_FILE"
  {
    echo "NODE_ENV=production"
    echo "HOST=0.0.0.0"
    echo "PORT=8780"
    echo "DATA_DIR=$DATA_DIR"
    echo "GO2RTC_BIN=$APP_DIR/bin/go2rtc"
    echo "# Indirizzo con cui i client raggiungono il video WebRTC (UDP/TCP 8555). Cambialo se l'IP cambia."
    echo "WEBRTC_CANDIDATES=$IP:8555"
    if [ -f "$CONF_DIR/tls.crt" ]; then
      echo "TLS_CERT=$CONF_DIR/tls.crt"
      echo "TLS_KEY=$CONF_DIR/tls.key"
    fi
    echo "# Dietro un reverse proxy che inoltra X-Forwarded-*: TRUST_PROXY=<IP del proxy> (più indirizzi separati da virgole)"
    echo "#TRUST_PROXY=192.168.1.20"
  } > "$ENV_FILE"
  chmod 600 "$ENV_FILE"; chown root:root "$ENV_FILE"
fi

# Chiave con cui l'app cifra i segreti a riposo (credenziali delle telecamere, token): sta qui, fuori dalla cartella dei
# dati, così una copia dei dati da sola non basta per leggerli. Non perderla: senza, le telecamere vanno reinserite.
if ! grep -q '^CAMAPP_SECRET_KEY=' "$ENV_FILE"; then
  log "Genero la chiave per cifrare i segreti in $ENV_FILE"
  echo "CAMAPP_SECRET_KEY=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')" >> "$ENV_FILE"
fi

# Con HTTPS: certificato da scaricare = autorità locale; la porta 80 reindirizza a https (chi scrive solo l'indirizzo).
if [ -f "$CONF_DIR/tls.crt" ]; then
  grep -q '^CERT_DOWNLOAD=' "$ENV_FILE" || echo "CERT_DOWNLOAD=$CONF_DIR/ca.crt" >> "$ENV_FILE"
  grep -q '^HTTP_REDIRECT_PORT=' "$ENV_FILE" || echo "HTTP_REDIRECT_PORT=80" >> "$ENV_FILE"
fi

# La legge solo root: systemd la passa al servizio (EnvironmentFile), l'app non ha bisogno di aprirla. Prima era leggibile
# anche dall'utente del servizio, quindi qualunque processo avviato dall'app (go2rtc, ffmpeg…) poteva leggerne la chiave dei
# segreti. Vale anche per le installazioni esistenti (--update).
chown root:root "$ENV_FILE"
chmod 600 "$ENV_FILE"

# Riavvio del sistema richiesto dall'app (solo amministratore): l'app, che non ha privilegi, crea un file; questa unità,
# che gira come root, lo vede, lo cancella e riavvia il contenitore.
grep -q '^REBOOT_HELPER=' "$ENV_FILE" || echo "REBOOT_HELPER=1" >> "$ENV_FILE"
cat > /etc/systemd/system/cam-app-reboot.path <<EOF
[Unit]
Description=Richiesta di riavvio del sistema da Argo

[Path]
PathExists=$DATA_DIR/reboot-request

[Install]
WantedBy=multi-user.target
EOF
cat > /etc/systemd/system/cam-app-reboot.service <<EOF
[Unit]
Description=Riavvio del sistema richiesto da Argo

[Service]
Type=oneshot
ExecStart=/bin/sh -c 'rm -f $DATA_DIR/reboot-request; sleep 2; exec /usr/bin/systemctl reboot'
EOF

# Copia di sicurezza su dispositivo esterno: argo-backup / argo-restore (vedi README). Il timer giornaliero resta spento
# finché non si esegue  argo-backup --setup --dest <cartella>  (che crea anche la password di cifratura).
if [ -f "$APP_DIR/deploy/argo-backup" ] && [ -f "$APP_DIR/deploy/argo-restore" ]; then
  install -m 0755 "$APP_DIR/deploy/argo-backup" /usr/local/bin/argo-backup
  install -m 0755 "$APP_DIR/deploy/argo-restore" /usr/local/bin/argo-restore
  cat > /etc/systemd/system/argo-backup.service <<EOF
[Unit]
Description=Copia di sicurezza cifrata di Argo su dispositivo esterno

[Service]
Type=oneshot
ExecStart=/usr/local/bin/argo-backup
Nice=10
IOSchedulingClass=idle
EOF
  # Richiesta dal pulsante nelle Impostazioni: l'app (senza privilegi) crea $DATA_DIR/backup-request, questa unità
  # (root) lo vede e avvia argo-backup.service, che cancella la richiesta e scrive il risultato in backup-status.json.
  grep -q '^BACKUP_HELPER=' "$ENV_FILE" || echo "BACKUP_HELPER=1" >> "$ENV_FILE"
  # Le richieste dell'app (copia subito, nuove scelte, ripristino) passano da qui: argo-backup --request le convalida.
  cat > /etc/systemd/system/argo-backup-request.service <<EOF
[Unit]
Description=Richiesta di copia o ripristino da Argo (convalidata)

[Service]
Type=oneshot
ExecStart=/usr/local/bin/argo-backup --request
EOF
  mkdir -p /var/lib/argo-backup && chmod 755 /var/lib/argo-backup
  cat > /etc/systemd/system/argo-backup.path <<EOF
[Unit]
Description=Richiesta di copia di sicurezza da Argo

[Path]
PathExists=$DATA_DIR/backup-request
Unit=argo-backup-request.service

[Install]
WantedBy=multi-user.target
EOF
  cat > /etc/systemd/system/argo-backup.timer <<EOF
[Unit]
Description=Copia di sicurezza giornaliera di Argo

[Timer]
OnCalendar=*-*-* 03:30:00
RandomizedDelaySec=15min
Persistent=true

[Install]
WantedBy=timers.target
EOF
fi

# Cambio dell'indirizzo IP (Impostazioni → Rete e comando argo-netconfig). Si attiva solo dove funziona: un computer o una VM
# con rete cablata gestita da ifupdown o systemd-networkd. Nei contenitori (Proxmox, LXC) la rete la decide l'host.
NETCONFIG_ON=0; NETCONFIG_TRIED=0
if [ -f "$APP_DIR/deploy/argo-netconfig" ] && [ -f "$APP_DIR/deploy/argo-netconfig-helper.mjs" ]; then
  NETCONFIG_TRIED=1
  install -m 0755 "$APP_DIR/deploy/argo-netconfig" /usr/local/bin/argo-netconfig
  mkdir -p /var/lib/argo-netconfig && chmod 755 /var/lib/argo-netconfig
  if APP_DIR="$APP_DIR" ARGO_ENV_FILE="$ENV_FILE" /usr/local/bin/argo-netconfig --probe >/dev/null 2>&1; then NETCONFIG_ON=1; fi
fi
if [ "$NETCONFIG_ON" -eq 1 ]; then
  log "Cambio dell'indirizzo IP dalle Impostazioni: disponibile"
  grep -q '^NETCONFIG_HELPER=' "$ENV_FILE" || echo "NETCONFIG_HELPER=1" >> "$ENV_FILE"
  # L'app (senza privilegi) lascia $DATA_DIR/netconfig-request; questa unità (root) lo vede e avvia argo-netconfig --request,
  # che lo riconvalida, applica la modifica e la rimette com'era se non viene confermata.
  cat > /etc/systemd/system/argo-netconfig-request.service <<EOF
[Unit]
Description=Richiesta di cambio indirizzo IP da Argo (convalidata)

[Service]
Type=oneshot
Environment=APP_DIR=$APP_DIR
Environment=ARGO_ENV_FILE=$ENV_FILE
ExecStart=/usr/local/bin/argo-netconfig --request
TimeoutStartSec=300
# dhclient (avviato da ifup) deve restare in vita dopo la fine di questa unità
KillMode=process
EOF
  cat > /etc/systemd/system/argo-netconfig.path <<EOF
[Unit]
Description=Richiesta di cambio indirizzo IP da Argo

[Path]
PathExists=$DATA_DIR/netconfig-request
Unit=argo-netconfig-request.service

[Install]
WantedBy=multi-user.target
EOF
  # Riavvio prima della conferma: la rete riparte con la configurazione di prima (prima che parta la rete).
  cat > /etc/systemd/system/argo-netconfig-boot.service <<EOF
[Unit]
Description=Ripristino della rete se una modifica da Argo non è stata confermata
DefaultDependencies=no
After=local-fs.target
Before=network-pre.target shutdown.target
Wants=network-pre.target
Conflicts=shutdown.target
ConditionPathExists=/var/lib/argo-netconfig/state/pending

[Service]
Type=oneshot
Environment=APP_DIR=$APP_DIR
Environment=ARGO_ENV_FILE=$ENV_FILE
ExecStart=/usr/local/bin/argo-netconfig --boot-check

[Install]
WantedBy=sysinit.target
EOF
  cat > /etc/systemd/system/argo-netconfig-status.service <<EOF
[Unit]
Description=Stato della rete mostrato da Argo
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
Environment=APP_DIR=$APP_DIR
Environment=ARGO_ENV_FILE=$ENV_FILE
ExecStart=-/usr/local/bin/argo-netconfig --probe

[Install]
WantedBy=multi-user.target
EOF
elif [ "$NETCONFIG_TRIED" -eq 1 ]; then
  sed -i '/^NETCONFIG_HELPER=/d' "$ENV_FILE"
  if [ -f /etc/systemd/system/argo-netconfig.path ]; then
    systemctl disable --now argo-netconfig.path argo-netconfig-boot.service argo-netconfig-status.service >/dev/null 2>&1 || true
    rm -f /etc/systemd/system/argo-netconfig.path /etc/systemd/system/argo-netconfig-request.service \
      /etc/systemd/system/argo-netconfig-boot.service /etc/systemd/system/argo-netconfig-status.service
  fi
fi

# Dischi USB (Impostazioni → Dischi USB e comando argo-usb): montare e smontare chiavette e dischi esterni collegati al computer.
# Si attiva solo dove ha senso: un computer o una VM con lsblk e mount. Nei contenitori (Proxmox, LXC) i dischi li collega l'host.
# Nulla si monta da solo: ogni montaggio parte da un clic nelle Impostazioni o dal comando.
USB_ON=0; USB_TRIED=0
if [ -f "$APP_DIR/deploy/argo-usb" ] && [ -f "$APP_DIR/deploy/argo-usb-helper.mjs" ]; then
  USB_TRIED=1
  install -m 0755 "$APP_DIR/deploy/argo-usb" /usr/local/bin/argo-usb
  if APP_DIR="$APP_DIR" ARGO_ENV_FILE="$ENV_FILE" /usr/local/bin/argo-usb --probe >/dev/null 2>&1; then USB_ON=1; fi
fi
if [ "$USB_ON" -eq 1 ]; then
  log "Dischi USB dalle Impostazioni: disponibile"
  mkdir -p /var/lib/argo-usb && chmod 755 /var/lib/argo-usb
  grep -q '^USB_HELPER=' "$ENV_FILE" || echo "USB_HELPER=1" >> "$ENV_FILE"
  # L'app (senza privilegi) lascia $DATA_DIR/usb-request; questa unità (root) lo vede e avvia argo-usb --request, che lo
  # riconvalida contro i dischi che il sistema vede in quel momento. Nessuna protezione di sistema (ProtectSystem…): il
  # montaggio deve avvenire nello spazio dei mount dell'host, non in uno privato dell'unità.
  cat > /etc/systemd/system/argo-usb-request.service <<EOF
[Unit]
Description=Richiesta di montaggio o smontaggio di un disco USB da Argo (convalidata)

[Service]
Type=oneshot
Environment=APP_DIR=$APP_DIR
Environment=ARGO_ENV_FILE=$ENV_FILE
Environment=ARGO_USB_OWNER=$SVC_USER
ExecStart=/usr/local/bin/argo-usb --request
TimeoutStartSec=180
EOF
  cat > /etc/systemd/system/argo-usb.path <<EOF
[Unit]
Description=Richiesta di montaggio o smontaggio di un disco USB da Argo

[Path]
PathExists=$DATA_DIR/usb-request
Unit=argo-usb-request.service

[Install]
WantedBy=multi-user.target
EOF
elif [ "$USB_TRIED" -eq 1 ]; then
  sed -i '/^USB_HELPER=/d' "$ENV_FILE"
  if [ -f /etc/systemd/system/argo-usb.path ]; then
    systemctl disable --now argo-usb.path >/dev/null 2>&1 || true
    rm -f /etc/systemd/system/argo-usb.path /etc/systemd/system/argo-usb-request.service
  fi
fi

# Aggiornamento di Argo da GitHub (Impostazioni e avviso nella barra in alto, comando argo-update). L'app controlla ogni sera se c'è
# una versione nuova e, solo se l'amministratore conferma, lascia $DATA_DIR/update-request con il tag; questa unità (root) lo vede e
# avvia argo-update --request, che riconvalida il tag, scarica il pacchetto da github.com, fa la copia di sicurezza, applica
# install.sh --update e, se il servizio non riparte, ripristina la copia. Nessuna protezione di sistema: deve poter riavviare servizi.
if [ -f "$APP_DIR/deploy/argo-update" ]; then
  log "Aggiornamento da GitHub dall'app: disponibile"
  install -m 0755 "$APP_DIR/deploy/argo-update" /usr/local/bin/argo-update
  mkdir -p /var/lib/argo-update && chmod 755 /var/lib/argo-update
  grep -q '^UPDATE_HELPER=' "$ENV_FILE" || echo "UPDATE_HELPER=1" >> "$ENV_FILE"
  cat > /etc/systemd/system/argo-update-request.service <<EOF
[Unit]
Description=Aggiornamento di Argo da GitHub richiesto dall'app (convalidato)
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
Environment=APP_DIR=$APP_DIR
Environment=DATA_DIR=$DATA_DIR
ExecStart=/usr/local/bin/argo-update --request
TimeoutStartSec=3600
EOF
  cat > /etc/systemd/system/argo-update.path <<EOF
[Unit]
Description=Richiesta di aggiornamento di Argo dall'app

[Path]
PathExists=$DATA_DIR/update-request
Unit=argo-update-request.service

[Install]
WantedBy=multi-user.target
EOF
fi

PRE_LINES=""
[ -x /usr/local/bin/cam-app-certs ] && PRE_LINES="ExecStartPre=+/usr/local/bin/cam-app-certs"
cat > /etc/systemd/system/cam-app.service <<EOF
[Unit]
Description=Argo (telecamere, eventi, accessi)
After=network-online.target
Wants=network-online.target

[Service]
User=$SVC_USER
Group=$SVC_USER
WorkingDirectory=$APP_DIR
EnvironmentFile=$ENV_FILE
# Cartella di lavoro in memoria (/run/cam-app): ci va la configurazione di go2rtc, con le credenziali, solo per l'avvio.
RuntimeDirectory=cam-app
RuntimeDirectoryMode=0700
$PRE_LINES
AmbientCapabilities=CAP_NET_BIND_SERVICE
ExecStart=/usr/local/bin/node --disable-warning=ExperimentalWarning server.js
Restart=on-failure
RestartSec=5
KillMode=control-group
NoNewPrivileges=yes
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
EOF
# Protezioni del servizio, in un file a parte (drop-in): se il sistema non le supporta (contenitore senza nesting…) e il
# servizio non parte, più sotto il file viene tolto e il servizio riparte come prima.
HARDEN=/etc/systemd/system/cam-app.service.d/10-hardening.conf
mkdir -p "$(dirname "$HARDEN")"
cat > "$HARDEN" <<EOF
[Service]
# Nessun core dump (conterrebbe la memoria del servizio, credenziali comprese).
LimitCORE=0
# Gli altri utenti del sistema non vedono i processi del servizio (righe di comando, ambiente).
ProtectProc=invisible
# /usr, /boot e /etc in sola lettura per il servizio; i dati sono in $DATA_DIR e /run/cam-app.
ProtectSystem=full
ProtectHome=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectKernelLogs=yes
ProtectControlGroups=yes
ProtectClock=yes
RestrictSUIDSGID=yes
LockPersonality=yes
SystemCallArchitectures=native
EOF
systemctl daemon-reload
systemctl enable cam-app >/dev/null 2>&1
systemctl enable --now cam-app-reboot.path >/dev/null 2>&1
[ ! -f /etc/systemd/system/argo-backup.path ] || systemctl enable --now argo-backup.path >/dev/null 2>&1
[ "$NETCONFIG_ON" -ne 1 ] || systemctl enable --now argo-netconfig.path argo-netconfig-boot.service argo-netconfig-status.service >/dev/null 2>&1
[ "$USB_ON" -ne 1 ] || systemctl enable --now argo-usb.path >/dev/null 2>&1
[ ! -f /etc/systemd/system/argo-update.path ] || systemctl enable --now argo-update.path >/dev/null 2>&1

if [ -f "$APP_DIR/server.js" ]; then
  log "Avvio il servizio"
  systemctl restart cam-app
  sleep 3
  if systemctl is-active --quiet cam-app; then
    log "Servizio attivo (con le protezioni systemd)"
  else
    warn "il servizio non parte con le protezioni systemd: le tolgo e riprovo (journalctl -u cam-app -n 50 mostra il motivo)"
    rm -f "$HARDEN"
    systemctl daemon-reload
    systemctl restart cam-app
    sleep 3
    systemctl is-active --quiet cam-app && warn "servizio attivo SENZA le protezioni: segnalalo (Settings → Report a problem)" \
      || warn "il servizio non è partito: journalctl -u cam-app -n 50"
  fi
else
  log "Ambiente pronto. Il servizio partirà dopo l'installazione dell'app (--tarball)."
fi

# Modello della ricerca «costume / nudo»: arriva da solo con ogni aggiornamento (e con --with-models). Si scarica a servizio
# già riavviato, così non allunga il fermo; se non riesce, installazione e aggiornamento restano validi.
if [ "$ENV_ONLY" -eq 0 ] && { [ "$UPDATE" -eq 1 ] || [ "$WITH_MODELS" -eq 1 ]; } && systemctl is-active --quiet cam-app; then
  log "Modello per la ricerca di costumi e nudo (~89 MB, SHA-256 verificato)"
  timeout 900 runuser -u "$SVC_USER" -- env DATA_DIR="$DATA_DIR" node "$APP_DIR/tools/get-models.mjs" --only-attire \
    || warn "modello non scaricato; si riprova al prossimo aggiornamento, oppure: runuser -u $SVC_USER -- env DATA_DIR=$DATA_DIR node $APP_DIR/tools/get-models.mjs --only-attire"
fi

scheme=http; [ -f "$CONF_DIR/tls.crt" ] && grep -q '^TLS_CERT=' "$ENV_FILE" && scheme=https
echo
echo "================ Argo ================"
if [ -f "$APP_DIR/package.json" ]; then
  echo " Versione:         $(node -p "require('$APP_DIR/package.json').version" 2>/dev/null || echo '?')   (Node.js $(node -v))"
fi
echo " Indirizzo:        $scheme://$IP:8780"
echo " Dati:             $DATA_DIR   (cameras.json, cam-app.db, eventi, modelli)"
echo " Configurazione:   $ENV_FILE"
echo " Log:              journalctl -u cam-app -f"
if [ "$ENV_ONLY" -eq 0 ] && [ "$UPDATE" -eq 0 ]; then
  echo " Primo accesso:    utente 'admin'; la password iniziale è in $DATA_DIR/first-run-admin.txt"
  echo "                   (viene chiesto di cambiarla al primo ingresso)"
fi
echo " Porte da aprire:  8780/tcp (interfaccia) e 8555/tcp+udp (video WebRTC)"
echo "========================================="
