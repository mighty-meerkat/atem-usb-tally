#!/usr/bin/env bash
# ATEM USB Tally installer (new installations only)
#
#   curl -fsSL https://raw.githubusercontent.com/mighty-meerkat/atem-usb-tally/main/install.sh | sudo bash
#
# Or from a downloaded copy of the repository:  sudo bash install.sh
# To install a specific release:  ... | sudo bash -s -- vX.Y.Z
set -euo pipefail

REPO="mighty-meerkat/atem-usb-tally"
GITHUB="${TALLY_GITHUB:-https://github.com}"
GITHUB_API="${TALLY_GITHUB_API:-https://api.github.com}"
DEST=/opt/atem-usb-tally
WANT="${1:-}"

say() { echo "==> $*"; }
die() { echo "ERROR: $*" >&2; exit 1; }

[[ $EUID == 0 ]] || die "Run with sudo:  curl -fsSL .../install.sh | sudo bash"
if systemctl cat tally.service >/dev/null 2>&1 || [[ -e "$DEST" ]]; then
    die "Existing installation detected; refusing to overwrite. To update it, run:
  curl -fsSL https://raw.githubusercontent.com/$REPO/main/update.sh | sudo bash"
fi

# ---- Prerequisites ------------------------------------------------------------------
NEED=()
command -v curl >/dev/null || NEED+=(curl)
[[ -x /usr/bin/node ]]     || NEED+=(nodejs)
command -v npm >/dev/null  || NEED+=(npm)
if (( ${#NEED[@]} )); then
    say "Installing ${NEED[*]}"
    apt-get update -q
    apt-get install -y -q "${NEED[@]}"
fi
[[ -x /usr/bin/node ]] || die "Node.js is not at /usr/bin/node"
NODE_MAJOR=$(/usr/bin/node -p 'process.versions.node.split(".")[0]')
(( NODE_MAJOR >= 18 )) || die "Node.js 18 or newer is required (found $(/usr/bin/node -v))"

# ---- Source files: this folder, or the latest release from GitHub -------------------
HERE=""
[[ -n "${BASH_SOURCE[0]:-}" && -f "${BASH_SOURCE[0]}" ]] && HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ -n "$HERE" && -f "$HERE/tally.js" && -z "$WANT" ]]; then
    SOURCE="$HERE"
    say "Installing from $SOURCE"
else
    if [[ -z "$WANT" ]]; then
        WANT=$(curl -fsSL "$GITHUB_API/repos/$REPO/tags?per_page=100" | /usr/bin/node -e '
            let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
                const v = JSON.parse(s).map(t => t.name).filter(n => /^v\d+\.\d+\.\d+$/.test(n))
                const key = n => n.slice(1).split(".").map(Number)
                v.sort((a, b) => { const x = key(a), y = key(b); return x[0]-y[0] || x[1]-y[1] || x[2]-y[2] })
                if (!v.length) process.exit(1)
                console.log(v[v.length - 1])
            })') || die "Could not get the release list from GitHub (network?)"
    fi
    TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
    say "Downloading $WANT"
    curl -fsSL "$GITHUB/$REPO/archive/refs/tags/$WANT.tar.gz" | tar -xz -C "$TMP" || die "Download of $WANT failed"
    SOURCE=$(find "$TMP" -mindepth 1 -maxdepth 1 -type d | head -1)
fi
for f in tally.js package.json package-lock.json 99-relays.rules tally.service; do
    [[ -f "$SOURCE/$f" ]] || die "$f missing from the release"
done

# ---- Service user -------------------------------------------------------------------
getent group tallyrelay >/dev/null || groupadd --system tallyrelay
id tallyrelay >/dev/null 2>&1 || useradd --system --gid tallyrelay --no-create-home --shell /usr/sbin/nologin tallyrelay
# Lets the web UI's Download log button read the service's journal
usermod -aG systemd-journal tallyrelay

# ---- Application --------------------------------------------------------------------
say "Installing to $DEST"
install -d -o tallyrelay -g tallyrelay "$DEST"
install -o tallyrelay -g tallyrelay -m 644 "$SOURCE/tally.js" "$SOURCE/package.json" "$SOURCE/package-lock.json" "$DEST/"
[[ -f "$SOURCE/config.example.json" ]] && install -o tallyrelay -g tallyrelay -m 644 "$SOURCE/config.example.json" "$DEST/"
say "Installing libraries (this can take a few minutes on a Pi)"
( cd "$DEST" && runuser -u tallyrelay -- npm ci --omit=dev --no-audit --no-fund --no-update-notifier --loglevel=error --cache "$DEST/.npm" )
rm -rf "$DEST/.npm"

# ---- Relay board rules, service, persistent logs -----------------------------------
install -D -m 644 "$SOURCE/99-relays.rules" /etc/udev/rules.d/99-atem-usb-tally.rules
install -D -m 644 "$SOURCE/tally.service" /etc/systemd/system/tally.service
udevadm control --reload-rules
udevadm trigger --subsystem-match=hidraw

# Keep logs across reboots (Raspberry Pi OS keeps them in RAM by default), capped at 200 MB
if [[ ! -e /etc/systemd/journald.conf.d/90-tally-persistent.conf ]]; then
    mkdir -p /etc/systemd/journald.conf.d
    printf "[Journal]\nStorage=persistent\nSystemMaxUse=200M\n" > /etc/systemd/journald.conf.d/90-tally-persistent.conf
    systemctl restart systemd-journald
fi

systemctl daemon-reload
systemctl enable --now tally.service

# ---- Report relay boards found ------------------------------------------------------
echo
say "Relay boards (USB 16c0:05df) found:"
FOUND=0
for h in /sys/class/hidraw/hidraw*; do
    [[ -e "$h" ]] || continue
    dev=$(readlink -f "$h/device")
    [[ "$(basename "$dev")" == *16C0:05DF* ]] || continue
    port=$(basename "$(dirname "$dev")"); port=${port%%:*}
    case "$port" in
        1-1.2) name="relay_board_1 (cameras 1-4)" ;;
        1-1.1) name="relay_board_2 (cameras 5-8)" ;;
        *)     name="NOT MAPPED: edit /etc/udev/rules.d/99-atem-usb-tally.rules" ;;
    esac
    echo "    USB port $port -> $name"
    FOUND=$((FOUND + 1))
done
(( FOUND )) || echo "    none connected right now"

IP=$(hostname -I 2>/dev/null | awk '{print $1}')
echo
say "Done. Open http://${IP:-<Pi-IP>}:3000 and set the ATEM IP."
echo "    Update later with:"
echo "    curl -fsSL https://raw.githubusercontent.com/$REPO/main/update.sh | sudo bash"
