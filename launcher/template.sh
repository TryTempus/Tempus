#!/usr/bin/env bash
# Tempus launcher: the site, the API and the keeper, in one file.
#
#   bash tempus-launch.sh tempus.xyz     install or update for that domain. The public site shows a placeholder
#                                        until you set the CA (the owner page works the whole time)
#   bash tempus-launch.sh                update again for the domain used last time
#   bash tempus-launch.sh address        the keeper's address (send it a little ETH on Robinhood Chain for gas)
#   bash tempus-launch.sh TP1.xxxxx      connect the deployed contracts (the code comes from the owner page)
#   bash tempus-launch.sh ca 0x…         set TEMPUS's contract address, and show the real site
#   bash tempus-launch.sh x TempusHQ     set the X account linked at the top of the site
#   bash tempus-launch.sh github URL     set the GitHub link
#   bash tempus-launch.sh reveal         show the real site without a CA (hide puts the placeholder back)
#   bash tempus-launch.sh rpc            use your own RPC (asked at a hidden prompt, never shown; "rpc public" goes back)
#   bash tempus-launch.sh owner off      hide the owner page (owner on brings it back)
#   bash tempus-launch.sh withdraw 0x…   send the keeper's leftover ETH back to your wallet
#   bash tempus-launch.sh status         is everything running?
#   bash tempus-launch.sh logs           the server's recent log
#   bash tempus-launch.sh rollback       go back to the previous version
#   Private look before launch, from your own computer: ssh -L 8842:127.0.0.1:8842 root@IP, then http://localhost:8842
#
# Secrets: this script makes one key on the machine, the keeper's, and keeps it in a file only root and the
# server can read. It is never printed. The keeper only ends holds whose deadline has passed (which refunds the
# buyer) and sends collected fees to the stakers; it pays gas and holds nobody's money. Nothing here asks you for a
# key. Safe to run again: each update keeps a backup.
set -euo pipefail

VERSION="__VERSION__"
P="${TEMPUS_PREFIX:-}"   # tests only: install into a folder instead of the real system
DRY="${TEMPUS_DRY:-0}"   # tests only: skip apt, systemd, firewall
ETC="$P/etc/tempus"; APP="$P/opt/tempus"; DATA="$P/var/lib/tempus"; BAK="$P/opt/tempus-backups"
CADDYFILE="$P/etc/caddy/Caddyfile"; UNIT="$P/etc/systemd/system/tempus.service"
PORT=8841; PREVIEW=8842
RPC_PUBLIC="https://rpc.mainnet.chain.robinhood.com"
LEAKED="0xf73df072ac0c1cbab5f76ba0588d47b406d14fa8"

say()  { printf '\033[1;33m▸\033[0m %s\n' "$*"; }
ok()   { printf '\033[1;32m✓\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m✗ %s\033[0m\n' "$*" >&2; exit 1; }
run()  { if [ "$DRY" = 1 ]; then echo "  (dry) $*"; else "$@"; fi; }

[ "$DRY" = 1 ] || [ "$(id -u)" = 0 ] || die "Run this as root (on the droplet: ssh root@IP, then bash tempus-launch.sh …)."
mkdir -p "$ETC"; chmod 755 "$ETC"

ARG="${1:-}"; MODE=install; DOMAIN=""
case "$ARG" in
  TP1.*) MODE=code ;;
  status|rollback|ca|x|github|address|withdraw|owner|reveal|hide|logs|rpc) MODE="$ARG" ;;
  "") [ -f "$ETC/domain" ] || die "Give the domain the first time: bash tempus-launch.sh yourdomain.xyz"; DOMAIN="$(cat "$ETC/domain")" ;;
  *) DOMAIN="$(printf '%s' "$ARG" | tr 'A-Z' 'a-z' | sed -E 's#^https?://##; s#/.*$##; s#^www\.##')"
     [[ "$DOMAIN" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] || die "That doesn't look like a domain or a setup code: $ARG" ;;
esac
if [ "$MODE" != install ]; then [ -f "$ETC/domain" ] || die "Install first: bash tempus-launch.sh yourdomain.xyz"; DOMAIN="$(cat "$ETC/domain")"; fi
need_node() { command -v node >/dev/null 2>&1 || die "Node isn't installed yet. Run the install first: bash tempus-launch.sh $DOMAIN"; }

# settings.json holds everything the server reads (no secrets). rpc.env holds a private RPC if you set one.
setting() { need_node; node -e 'const fs=require("fs"),[f,k,v]=process.argv.slice(1);let j={};try{j=JSON.parse(fs.readFileSync(f,"utf8"))}catch{};if(v==="")delete j[k];else j[k]=v;fs.writeFileSync(f,JSON.stringify(j,null,2)+"\n")' "$ETC/settings.json" "$1" "$2"; }
get() { node -e 'try{const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(String(j[process.argv[2]]??""))}catch{}' "$ETC/settings.json" "$1"; }

write_env() {
  need_node
  node -e '
    const fs=require("fs"),[etc,data,app,port,rpc]=process.argv.slice(1);
    let s={}; try{s=JSON.parse(fs.readFileSync(etc+"/settings.json","utf8"))}catch{}
    const live = !!(s.ca || s.revealed);
    const e = { PORT: port, HOST: "127.0.0.1", DATA_DIR: data, SITE_DIR: app+"/site", KEEPER_KEY_FILE: etc+"/keeper.key", CHAIN_ID: "4663",
      PUBLIC_RPC: rpc, LIVE: live ? "1" : "0", OWNER_PAGE: s.owner === "off" ? "0" : "1", PUBLIC_CA: s.ca||"", PUBLIC_X: s.x ? "https://x.com/"+s.x : "", PUBLIC_GITHUB: s.github||"" };
    if (s.tempus) { e.TEMPUS = s.tempus; e.STAKE = s.stake||""; e.START_BLOCK = String(s.block||0); }
    fs.writeFileSync(etc+"/server.env", Object.entries(e).map(([k,v])=>k+"="+v).join("\n")+"\n");
  ' "$ETC" "$DATA" "$APP" "$PORT" "$RPC_PUBLIC"
  chmod 644 "$ETC/server.env"
}
shown() { [ -n "$(get ca)" ] || [ -n "$(get revealed)" ]; }

write_caddy() {
  local SITES; SITES="$(dirname "$CADDYFILE")/sites"; mkdir -p "$SITES"
  cat > "$SITES/tempus.caddy" <<CADDYEOF
# Written by tempus-launch.sh
$DOMAIN, www.$DOMAIN, api.$DOMAIN {
	@www host www.$DOMAIN
	redir @www https://$DOMAIN{uri} permanent
	encode zstd gzip
	header {
		X-Content-Type-Options nosniff
		Referrer-Policy strict-origin-when-cross-origin
		X-Frame-Options DENY
		Permissions-Policy "camera=(), microphone=(), geolocation=()"
	}
	@stream path /api/stream
	reverse_proxy @stream 127.0.0.1:$PORT {
		flush_interval -1
	}
	reverse_proxy 127.0.0.1:$PORT
}

# Private preview of the real site, on this machine only (reach it through an SSH tunnel). The firewall blocks it too.
http://:$PREVIEW {
	bind 127.0.0.1
	reverse_proxy 127.0.0.1:$((PORT+2))
}
CADDYEOF
  chmod 644 "$SITES/tempus.caddy"
}
reload_caddy() {
  [ "$DRY" = 1 ] && return 0
  caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 || die "The web server settings didn't validate (caddy validate --config /etc/caddy/Caddyfile)."
  systemctl reload caddy || systemctl restart caddy
}
restart() { run systemctl restart tempus tempus-preview; }
health() {
  [ "$DRY" = 1 ] && { echo "  (dry) health check skipped"; return 0; }
  for _ in $(seq 1 30); do if curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then ok "Server is answering on this machine."; return 0; fi; sleep 0.5; done
  say "The server isn't answering yet."; journalctl -u tempus -n 30 --no-pager || true; return 1
}
make_key() {
  [ -s "$ETC/keeper.key" ] && return 0
  need_node; [ -f "$APP/server/app.js" ] || return 0
  ( umask 077; node "$APP/server/app.js" keygen "$ETC/keeper.key" )
  ok "Made the keeper key (kept in $ETC/keeper.key, never printed)"
}
fix_key_perms() { [ "$DRY" = 1 ] || { chown root:tempus "$ETC/keeper.key"; chmod 640 "$ETC/keeper.key"; }; }
show_address() {
  need_node
  local k; k="$(node "$APP/server/app.js" address "$ETC/keeper.key")"
  echo; ok "Keeper: $k"
  if [ "$DRY" != 1 ]; then
    curl -fsS -m 10 -X POST "$RPC_PUBLIC" -H 'content-type: application/json' -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"eth_getBalance\",\"params\":[\"$k\",\"latest\"]}" 2>/dev/null \
      | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log("  Keeper balance: "+(Number(BigInt(JSON.parse(s).result))/1e18).toFixed(5)+" ETH on Robinhood Chain")}catch{}})' || true
  fi
  cat <<ADDR

  Send the keeper about 0.005 ETH on Robinhood Chain for gas (the owner page has a button for it).
  It ends holds whose deadline has passed (the buyer gets their refund) and sends collected fees to the stakers.
  Both are open to anyone; the keeper just does them on time. It holds nobody's money.
ADDR
}

case "$MODE" in
  address) show_address; exit 0 ;;
  code)
    need_node
    node -e '
      const [code,leaked]=process.argv.slice(1);
      let j; try{ j=JSON.parse(Buffer.from(code.slice(4).replace(/-/g,"+").replace(/_/g,"/"),"base64").toString("utf8")) }catch{ console.error("That setup code is damaged. Copy it again from the owner page."); process.exit(1) }
      const ok=(a)=>/^0x[0-9a-fA-F]{40}$/.test(a||"")&&a.toLowerCase()!==leaked;
      if(!ok(j.tempus)||!ok(j.stake)||!Number.isInteger(j.block)||j.chainId!==4663){ console.error("That setup code is missing parts, or is for another network. Copy it again from the owner page."); process.exit(1) }
      process.stdout.write(j.tempus+" "+j.stake+" "+j.block+"\n");
    ' "$ARG" "$LEAKED" > "$ETC/.code" || die "Setup code rejected."
    read -r D S B < "$ETC/.code"; rm -f "$ETC/.code"
    setting tempus "$D"; setting stake "$S"; setting block "$B"; write_env; restart; health || true
    ok "Connected to Tempus at $D (staking at $S). The server follows every listing and the keeper keeps deadlines."
    show_address; exit 0 ;;
  owner)
    case "${2:-}" in
      off) setting owner off; write_env; restart; ok "The owner page is hidden. Bring it back with: bash tempus-launch.sh owner on" ;;
      on) setting owner ""; write_env; restart; ok "The owner page is back at https://$DOMAIN/owner" ;;
      *) die "Say owner off or owner on." ;;
    esac; exit 0 ;;
  withdraw)
    need_node; [[ "${2:-}" =~ ^0x[0-9a-fA-F]{40}$ ]] || die "Give your wallet: bash tempus-launch.sh withdraw 0xYourWallet"
    ( set -a; . "$ETC/server.env"; [ -f "$ETC/rpc.env" ] && . "$ETC/rpc.env"; set +a; node "$APP/server/app.js" withdraw "$ETC/keeper.key" "$2" ); exit 0 ;;
  rpc)
    if [ "${2:-}" = public ]; then rm -f "$ETC/rpc.env"; restart; ok "Back to the public RPC."; exit 0; fi
    printf 'Paste your Robinhood Chain RPC URL (hidden, never shown or logged), then press Enter: '; read -rs U; echo
    [[ "$U" =~ ^https:// ]] || die "That isn't an https URL."
    ( umask 077; printf 'RPC_URL=%s\n' "$U" > "$ETC/rpc.env" ); [ "$DRY" = 1 ] || { chown root:tempus "$ETC/rpc.env"; chmod 640 "$ETC/rpc.env"; }
    restart; health || true; ok "The server uses your RPC now. The site still shows only the public one."; exit 0 ;;
  reveal) setting revealed 1; write_env; restart; ok "The real site is showing at https://$DOMAIN"; exit 0 ;;
  hide) setting revealed ""; setting ca ""; write_env; restart; ok "The placeholder is back and the CA was cleared. The owner page still works."; exit 0 ;;
  logs) run journalctl -u tempus -n 80 --no-pager; exit 0 ;;
  ca)  [[ "${2:-}" =~ ^0x[0-9a-fA-F]{40}$ ]] || die "Give the token's contract address: bash tempus-launch.sh ca 0x…"
       [ "$(printf '%s' "$2" | tr 'A-F' 'a-f')" != "$LEAKED" ] || die "That address is blocked."
       setting ca "$2"; write_env; restart; health || true; ok "The site is showing, with CA $2 at the top."; exit 0 ;;
  x) [[ "${2:-}" =~ ^@?[A-Za-z0-9_]{1,15}$ ]] || die "Give the X handle: bash tempus-launch.sh x YourHandle"; setting x "${2#@}"; write_env; restart; ok "The site now links @${2#@}"; exit 0 ;;
  github) [[ "${2:-}" =~ ^https://github\.com/[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)?/?$ ]] || die "Give the GitHub link: bash tempus-launch.sh github https://github.com/you/tempus"; setting github "$2"; write_env; restart; ok "The site now links $2"; exit 0 ;;
  status)
    echo "Tempus $(cat "$APP/VERSION" 2>/dev/null || echo '?') for $DOMAIN"
    if shown; then echo "Public site: showing"; else echo "Public site: placeholder (it shows once you set the CA)"; fi
    run systemctl --no-pager --lines=0 status tempus caddy || true
    if [ "$DRY" != 1 ]; then
      curl -fsS "http://127.0.0.1:$PORT/api/health" 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const h=JSON.parse(s);if(h.setup)console.log("Server: waiting for the setup code from the owner page");else console.log("Server: following Tempus, block "+h.block+(h.error?" · last error: "+h.error:""));const k=h.keeper;if(k&&k.expired!=null)console.log("Keeper: "+k.expired+" overdue holds ended, "+k.swept+" fee sweeps"+(k.lastError?" · last issue: "+k.lastError:""))}catch{console.log("server not answering yet")}})'
    fi
    exit 0 ;;
  rollback)
    last="$(ls -1t "$BAK"/*.tgz 2>/dev/null | head -n1 || true)"; [ -n "$last" ] || die "No backup to go back to."
    say "Restoring $(basename "$last")"; rm -rf "$APP"; mkdir -p "$P/"; tar xzf "$last" -C "$P/"
    write_env; restart; health || true; ok "Rolled back."; exit 0 ;;
esac

say "Tempus $VERSION for $DOMAIN"
if [ "$DRY" != 1 ]; then
  export DEBIAN_FRONTEND=noninteractive
  say "System packages"
  apt-get update -qq
  apt-get install -y -qq curl ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https ufw tar >/dev/null
  if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
    say "Node 22"; curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null; apt-get install -y -qq nodejs >/dev/null
  fi
  if ! command -v caddy >/dev/null; then
    say "Caddy (web server with automatic HTTPS)"
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
    apt-get update -qq; apt-get install -y -qq caddy >/dev/null
  fi
  id tempus >/dev/null 2>&1 || useradd --system --home-dir /var/lib/tempus --shell /usr/sbin/nologin tempus
fi
ok "Node $(node -v 2>/dev/null || echo '(dry)'), Caddy ready"

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
sed -n '/^__PAYLOAD_BELOW__$/,$p' "$0" | tail -n +2 | base64 -d | tar xz -C "$TMP"
[ -f "$TMP/server/app.js" ] && [ -f "$TMP/site/index.html" ] && [ -f "$TMP/site/owner/index.html" ] || die "This launcher file is incomplete. Download it again."

mkdir -p "$BAK"
if [ -d "$APP" ]; then
  ts="$(date +%Y%m%d-%H%M%S)"; tar czf "$BAK/tempus-$ts.tgz" -C "$P/" "${APP#$P/}" 2>/dev/null || true
  ls -1t "$BAK"/*.tgz 2>/dev/null | tail -n +6 | xargs -r rm -f; ok "Backed up the previous version"
fi
rm -rf "$APP"; mkdir -p "$APP" "$DATA"
cp -r "$TMP/." "$APP/"; echo "$VERSION" > "$APP/VERSION"
if [ "$DRY" = 1 ] && [ -n "${TEMPUS_NODE_MODULES:-}" ]; then ln -s "$TEMPUS_NODE_MODULES" "$APP/node_modules"; fi
if [ "$DRY" != 1 ]; then
  say "Server libraries"
  ( cd "$APP" && npm install --omit=dev --no-audit --no-fund --loglevel=error >/dev/null ) || die "npm install failed. Run the same command again in a minute."
fi
echo "$DOMAIN" > "$ETC/domain"
[ -f "$ETC/settings.json" ] || printf '{}\n' > "$ETC/settings.json"
[ "$DRY" = 1 ] || chown -R tempus:tempus "$DATA"
make_key; fix_key_perms
write_env
ok "Site and server files in place"

mkdir -p "$(dirname "$UNIT")" "$(dirname "$CADDYFILE")"
unit() { # $1 name, $2 what goes before node on the start line
  cat > "$P/etc/systemd/system/$1.service" <<UNITEOF
[Unit]
Description=Tempus: site, API and keeper ($1)
After=network-online.target
Wants=network-online.target

[Service]
User=tempus
Group=tempus
WorkingDirectory=/opt/tempus
EnvironmentFile=/etc/tempus/server.env
EnvironmentFile=-/etc/tempus/rpc.env
ExecStart=$2/usr/bin/node --max-old-space-size=512 /opt/tempus/server/app.js
Restart=always
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=/var/lib/tempus

[Install]
WantedBy=multi-user.target
UNITEOF
}
unit tempus ""
# the private preview: the real site with no keeper, on this machine only
unit tempus-preview "/usr/bin/env PORT=$((PORT+2)) LIVE=1 KEEPER_KEY_FILE=/nonexistent DATA_DIR=/var/lib/tempus/preview "

SITES="$(dirname "$CADDYFILE")/sites"; mkdir -p "$SITES"
grep -qs '^import /etc/caddy/sites/\*.caddy' "$CADDYFILE" || { if [ -f "$CADDYFILE" ] && grep -q 'Written by' "$CADDYFILE"; then cp "$CADDYFILE" "$SITES/legacy.caddy"; fi; printf '# Managed by the launchers: one file per site in /etc/caddy/sites/\nimport /etc/caddy/sites/*.caddy\n' > "$CADDYFILE"; }
write_caddy
chmod 755 "$SITES"; chmod 644 "$SITES"/*.caddy "$CADDYFILE" 2>/dev/null || true
chmod -R a+rX "$APP" 2>/dev/null || true; chmod 644 "$ETC"/settings.json "$ETC"/domain 2>/dev/null || true
if [ "$DRY" != 1 ]; then
  ufw allow OpenSSH >/dev/null; ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; ufw --force enable >/dev/null
  systemctl daemon-reload
  systemctl enable --now tempus tempus-preview >/dev/null 2>&1; systemctl restart tempus tempus-preview
  caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 || die "The web server settings didn't validate (caddy validate --config /etc/caddy/Caddyfile)."
  systemctl enable --now caddy >/dev/null 2>&1; systemctl reload caddy || systemctl restart caddy
fi
health || true

IP="$( [ "$DRY" = 1 ] && echo 0.0.0.0 || curl -fsS -4 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')"
if shown; then PUB="showing"; else PUB="a placeholder until you run: bash tempus-launch.sh ca 0x…"; fi
echo
ok "Tempus $VERSION is installed for $DOMAIN"
cat <<DONE

  Public site: https://$DOMAIN  ($PUB)
  Owner page (not linked anywhere): https://$DOMAIN/owner
  Private preview: ssh -L $PREVIEW:127.0.0.1:$PREVIEW root@$IP, then http://localhost:$PREVIEW
  This droplet's IP: $IP

  DNS at Namecheap (Advanced DNS): A records for @, www and api, all pointing to $IP.
  Delete the default URL Redirect and the parking CNAME. HTTPS turns on by itself once DNS points here.

  Next: bash tempus-launch.sh address
DONE
exit 0
__PAYLOAD_BELOW__
