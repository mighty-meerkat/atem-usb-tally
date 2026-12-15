#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
SOURCE="$PWD"
if [[ $EUID != 0 ]]; then echo 'Run with sudo bash install.sh'; exit 1; fi
if systemctl cat tally.service >/dev/null 2>&1 || [[ -e /opt/atem-usb-tally ]]; then echo 'Existing installation detected; refusing to overwrite.'; exit 1; fi
command -v npm >/dev/null
[[ -x /usr/bin/node ]] || { echo 'Install Node.js at /usr/bin/node first'; exit 1; }
getent group tallyrelay >/dev/null || groupadd --system tallyrelay
id tallyrelay >/dev/null 2>&1 || useradd --system --gid tallyrelay --no-create-home --shell /usr/sbin/nologin tallyrelay
# Lets the web UI's Download log button read the service's journal
usermod -aG systemd-journal tallyrelay
install -d -o tallyrelay -g tallyrelay /opt/atem-usb-tally
install -o tallyrelay -g tallyrelay -m 644 tally.js package.json package-lock.json /opt/atem-usb-tally/
cd /opt/atem-usb-tally
runuser -u tallyrelay -- npm ci --omit=dev --cache /opt/atem-usb-tally/.npm
install -m 644 "$SOURCE/99-relays.rules" /etc/udev/rules.d/99-atem-usb-tally.rules
install -m 644 "$SOURCE/tally.service" /etc/systemd/system/tally.service
udevadm control --reload-rules
udevadm trigger --subsystem-match=hidraw
systemctl daemon-reload
systemctl enable --now tally.service
echo 'Open http://<Pi-IP>:3000 and set the ATEM IP.'
