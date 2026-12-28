#!/usr/bin/env bash
#
# One-time privileged setup for the ASUS TUF keyboard-backlight fix.
#
# Installs the udev rule that lets the per-user systemd service reach the
# keyboard controller's hidraw node. Everything else lives in ~/.config.
#
set -euo pipefail

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ $EUID -ne 0 ]]; then
    echo "Run me with sudo:  sudo bash $0" >&2
    exit 1
fi

echo ">> installing udev rule -> /etc/udev/rules.d/99-asus-kbd-hid.rules"
install -m 0644 "$SRC/99-asus-kbd-hid.rules" /etc/udev/rules.d/99-asus-kbd-hid.rules

echo ">> reloading udev rules"
udevadm control --reload-rules
udevadm trigger --subsystem-match=hidraw
sleep 1

echo ">> device permissions now:"
ls -l /dev/hidraw3 2>/dev/null || ls -l /dev/hidraw*

cat <<'EOF'

Done with the privileged part.

Now, as your NORMAL user (NOT root), run:
    systemctl --user daemon-reload
    systemctl --user enable --now asus-kbd-backlight.service
    systemctl --user status asus-kbd-backlight.service
EOF
