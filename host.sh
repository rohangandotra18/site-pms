#!/bin/bash
# Put Site PMS on the internet from this laptop through a Cloudflare quick tunnel.
#
#   ./host.sh          start (or restart) the app + tunnel and print the public address
#   ./host.sh stop     stop both
#
# The app itself only listens on 127.0.0.1:3000; Cloudflare's tunnel is the only way in from outside,
# and it carries HTTPS. A quick tunnel gets a new random *.trycloudflare.com address every time it
# starts, so send people the new link after each restart. Logs: logs/server.log, logs/tunnel.log.
set -u
cd "$(dirname "$0")"
PORT=3000
mkdir -p logs

stop() {
  pkill -f "cloudflared tunnel --no-autoupdate --url http://127.0.0.1:$PORT" 2>/dev/null
  PID=$(lsof -ti tcp:$PORT -sTCP:LISTEN 2>/dev/null)
  [ -n "$PID" ] && kill $PID
  sleep 1
}

stop
[ "${1:-}" = "stop" ] && { echo "Stopped."; exit 0; }

: > logs/tunnel.log
nohup cloudflared tunnel --no-autoupdate --url "http://127.0.0.1:$PORT" >> logs/tunnel.log 2>&1 &
URL=""
for _ in $(seq 1 40); do
  URL=$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' logs/tunnel.log | head -1)
  [ -n "$URL" ] && break
  sleep 1
done
[ -z "$URL" ] && { echo "The tunnel didn't start — see logs/tunnel.log"; exit 1; }

PUBLIC_URL="$URL" TRUST_PROXY=1 PORT=$PORT nohup node server.js >> logs/server.log 2>&1 &
sleep 2
echo "$URL" > logs/public-url.txt
echo "Site PMS is live at: $URL"
echo "(Use that address, not localhost — sign-in cookies are HTTPS-only while hosted.)"
