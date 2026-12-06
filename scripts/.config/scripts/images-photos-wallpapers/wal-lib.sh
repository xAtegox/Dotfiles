#!/usr/bin/env bash
# wal-lib.sh — shared pywal apply/refresh helpers (atego)
#
# NOTE: everything pywal-related that gif-test does is kept here so that
# gif-test and loadouts stay in sync. This is the source of truth for:
#   - wallpaper / theme application (wal backends)
#   - dwm / xrdb / kitty refresh
#   - asusctl keyboard backlight sync
# (zed-theme + zennotes sync were removed from the apply path)
# Edit here; both pick it up.
# ─────────────────────────────────────────────
# Constants (defaults, override before sourcing)
# ─────────────────────────────────────────────
: "${WAL_LAST:=$HOME/.cache/wal/wal_last.txt}"
: "${FAVORITES_FILE:=$HOME/.config/wal/favorites.txt}"
: "${SETTINGS_FILE:=$HOME/.cache/wal/wallpaper_settings.tsv}"
: "${PREVIEW_CACHE:=$HOME/.cache/wal_preview_thumbs}"
: "${ZEN_THEME_DIR:=$HOME/.config/zennotes/themes/wal-theme}"
mkdir -p "$PREVIEW_CACHE" 2>/dev/null || true
mkdir -p "$(dirname "$FAVORITES_FILE")" 2>/dev/null || true
mkdir -p "$(dirname "$SETTINGS_FILE")" 2>/dev/null || true
touch "$FAVORITES_FILE" 2>/dev/null || true
touch "$SETTINGS_FILE" 2>/dev/null || true
# ─────────────────────────────────────────────
# Backends
# ─────────────────────────────────────────────
mapfile -t BACKENDS < <(
  wal --backend 2>/dev/null |
    tail -n +2 |
    sed 's/^ - //' |
    grep -v '^wal$'
)
BACKENDS=(wal "${BACKENDS[@]}")
BACKEND_IDX=0
# ─────────────────────────────────────────────
# Favorites
# ─────────────────────────────────────────────
is_favorite() {
  grep -Fxq -- "$1" "$FAVORITES_FILE"
}
toggle_favorite() {
  local file="$1"
  local tmp
  [ -n "$file" ] || exit 0
  if is_favorite "$file"; then
    tmp="$(mktemp)"
    grep -Fxv -- "$file" "$FAVORITES_FILE" >"$tmp"
    mv "$tmp" "$FAVORITES_FILE"
    notify-send \
      "Wallpaper" \
      "Removed ★ $(basename "$file")" \
      -t 1200
  else
    printf '%s\n' "$file" >>"$FAVORITES_FILE"
    notify-send \
      "Wallpaper" \
      "Added ★ $(basename "$file")" \
      -t 1200
  fi
}
# ─────────────────────────────────────────────
# Per-wallpaper backend/mode memory
#
# get_saved_settings sets SAVED_BACKEND / SAVED_MODE
# and returns 0 if a row exists for the file, 1 if not.
# save_wallpaper_settings upserts a row.
# ─────────────────────────────────────────────
get_saved_settings() {
  local file="$1" line
  line="$(grep -F -- "$(printf '%s\t' "$file")" "$SETTINGS_FILE" 2>/dev/null | tail -1)"
  [ -n "$line" ] || return 1
  SAVED_BACKEND="$(cut -f2 <<<"$line")"
  SAVED_MODE="$(cut -f3 <<<"$line")"
  [ -n "$SAVED_BACKEND" ] && [ -n "$SAVED_MODE" ] || return 1
  return 0
}
save_wallpaper_settings() {
  local file="$1" backend="$2" mode="${3:-dark}" tmp
  tmp="$(mktemp)"
  grep -Fv -- "$(printf '%s\t' "$file")" "$SETTINGS_FILE" 2>/dev/null >"$tmp" || true
  printf '%s\t%s\t%s\n' "$file" "$backend" "$mode" >>"$tmp"
  mv "$tmp" "$SETTINGS_FILE"
}
# ─────────────────────────────────────────────
# Terminal-only refresh (xrdb / sequences / kitty / zed)
# ─────────────────────────────────────────────
refresh_terminal() {
  ln -sf \
    "$HOME/.cache/wal/colors.Xresources" \
    "$HOME/.Xresources"
  {
    cat "$HOME/.cache/wal/colors.Xresources"
    [ -f "$HOME/.cache/wal/xrdb_extra" ] &&
      cat "$HOME/.cache/wal/xrdb_extra"
    [ -f "$HOME/.cache/wal/dmenu" ] &&
      cat "$HOME/.cache/wal/dmenu"
  } >/tmp/xresources_combined.tmp
  xrdb -load /tmp/xresources_combined.tmp
  if [ -f "$HOME/.cache/wal/sequences" ]; then
    for pts in /dev/pts/*; do
      [ -w "$pts" ] &&
        cat "$HOME/.cache/wal/sequences" \
          >"$pts" 2>/dev/null &
    done
    wait
  fi
  if command -v kitty >/dev/null 2>&1; then
    kitty @ \
      --to unix:/tmp/kitty \
      set-colors \
      --all \
      "$HOME/.cache/wal/colors-kitty.conf" \
      2>/dev/null || true
  fi
  "$HOME/Linux_Config/Zed/zed-theme-wal/generate_theme" &
  if pgrep -x zed-editor >/dev/null; then
    "$HOME/Linux_Config/Zed/zed-theme-wal/generate_theme"
    pkill -x zed-editor
    sleep 0.2
    zeditor >/dev/null 2>&1 &
  fi
}
# ─────────────────────────────────────────────
# DWM / environment refresh
# ─────────────────────────────────────────────
refresh_dwm() {
  ln -sf \
    "$HOME/.cache/wal/colors.Xresources" \
    "$HOME/.Xresources"
  {
    cat "$HOME/.cache/wal/colors.Xresources"
    [ -f "$HOME/.cache/wal/xrdb_extra" ] &&
      cat "$HOME/.cache/wal/xrdb_extra"
    [ -f "$HOME/.cache/wal/dmenu" ] &&
      cat "$HOME/.cache/wal/dmenu"
  } >/tmp/xresources_combined.tmp
  xrdb -load /tmp/xresources_combined.tmp
  xdotool key super+ctrl+x
  pkill -RTMIN+8 dwmblocks 2>/dev/null || true
  pkill -RTMIN+10 dwmblocks 2>/dev/null || true
  if [ -f "$HOME/.cache/wal/sequences" ]; then
    for pts in /dev/pts/*; do
      [ -w "$pts" ] &&
        cat "$HOME/.cache/wal/sequences" \
          >"$pts" 2>/dev/null &
    done
    wait
  fi
  if command -v kitty >/dev/null 2>&1; then
    kitty @ set-colors \
      --all \
      "$HOME/.cache/wal/colors-kitty.conf" \
      2>/dev/null || true
  fi
  refresh_dunst
}
set_static() {
  feh --bg-scale "$1"
}
refresh_dunst() {
  pkill -x dunst 2>/dev/null || true
  if [ -n "$DISPLAY" ] || [ -n "$WAYLAND_DISPLAY" ]; then
    setsid -f dunst </dev/null >/dev/null 2>&1 &
    disown 2>/dev/null || true
  fi
}
# ─────────────────────────────────────────────
# Keyboard backlight
# ─────────────────────────────────────────────
sync_keyboard_color() {
  local manual="${1:-}"
  local colors_json="$HOME/.cache/wal/colors.json"
  local accent=""
  if [ -n "$manual" ] && [[ "$manual" =~ ^#[0-9a-fA-F]{6}$ ]]; then
    # per-loadout override — use the colour exactly as given
    accent="${manual:1}"
  fi
  if [ -z "$accent" ]; then
    [ -f "$colors_json" ] || return
    accent="$(python3 -c "
import colorsys
import json
from pathlib import Path
try:
    data = json.loads(
        Path('$colors_json').read_text()
    )
    colors = data.get('colors', {})
    def to_rgb(c):
        c = c.lstrip('#')
        return (
            int(c[i:i+2], 16) / 255.0
            for i in (0, 2, 4)
        )
    # Pick the most vivid accent from the whole 16-color palette
    # instead of always color4: on image backends pywal keeps the
    # color4 slot near the same muted hue across wallpapers, which
    # is why the keyboard barely changed before.
    fallback = colors.get(
        'color4', '#0a84ff'
    )
    best = None
    best_score = -1.0
    for i in range(16):
        c = colors.get(f'color{i}')
        if not c:
            continue
        r, g, b = to_rgb(c)
        if r == g == b:
            continue
        h, l, s = colorsys.rgb_to_hls(r, g, b)
        if l < 0.18 or l > 0.92 or s < 0.10:
            continue
        score = s + 0.35 * l
        if score > best_score:
            best_score = score
            best = (h, l, s)
    if best is None:
        r, g, b = to_rgb(fallback)
        best = colorsys.rgb_to_hls(r, g, b)
    h, l, s = best
    # Saturated but controlled mid-tone: keeps each wallpaper's hue
    # clearly distinct without going neon, and lets naturally muted
    # palettes stay muted-ish instead of all being forced vivid.
    s = min(0.8, max(0.35, s * 1.5))
    l = 0.32
    r, g, b = colorsys.hls_to_rgb(h, l, s)
    print(
        f'{int(r*255):02x}'
        f'{int(g*255):02x}'
        f'{int(b*255):02x}'
    )
except Exception:
    pass
")"
  fi
  [ -n "$accent" ] || return
  asusctl -k low >/dev/null 2>&1
  asusctl aura effect static \
    -c "$accent" \
    >/dev/null 2>&1
}
# ─────────────────────────────────────────────
# ZenNotes theme
# ─────────────────────────────────────────────
sync_zennotes_theme() {
  local colors_json="$HOME/.cache/wal/colors.json"
  [ -f "$colors_json" ] || return
  python3 - "$colors_json" "$ZEN_THEME_DIR" <<'PYEOF'
import colorsys
import json
import sys
from pathlib import Path
colors_json, theme_dir = sys.argv[1], Path(sys.argv[2])
def hex_to_rgb(c):
    c = c.lstrip("#")
    return tuple(
        int(c[i:i+2], 16)
        for i in (0, 2, 4)
    )
def rgb_str(c):
    r, g, b = hex_to_rgb(c)
    return f"{r} {g} {b}"
def hex_to_hls(c):
    r, g, b = (
        v / 255.0
        for v in hex_to_rgb(c)
    )
    return colorsys.rgb_to_hls(r, g, b)
def shift(c, dl=0.0, ds=0.0):
    h, l, s = hex_to_hls(c)
    l = max(0.0, min(1.0, l + dl))
    s = max(0.0, min(1.0, s + ds))
    r, g, b = colorsys.hls_to_rgb(h, l, s)
    return (
        f"{int(r * 255)} "
        f"{int(g * 255)} "
        f"{int(b * 255)}"
    )
data = json.loads(
    Path(colors_json).read_text()
)
sp = data.get("special", {})
co = data.get("colors", {})
bg = sp.get(
    "background",
    "#1c1c1e"
)
fg = sp.get(
    "foreground",
    "#ffffff"
)
accent = co.get(
    "color4",
    "#0a84ff"
)
_, l_bg, _ = hex_to_hls(bg)
dark = l_bg < 0.5
sign = 1 if dark else -1
tokens = {
    "--z-bg":
        rgb_str(bg),
    "--z-bg-softer":
        shift(bg, sign * 0.02),
    "--z-bg-1":
        shift(bg, sign * 0.05),
    "--z-bg-2":
        shift(bg, sign * 0.09),
    "--z-bg-3":
        shift(bg, sign * 0.14),
    "--z-bg-4":
        shift(bg, sign * 0.24),
    "--z-fg":
        rgb_str(fg),
    "--z-fg-1":
        shift(fg, sign * 0.02),
    "--z-fg-2":
        shift(fg, -sign * 0.27),
    "--z-grey-2":
        shift(fg, -sign * 0.27),
    "--z-grey-1":
        shift(fg, -sign * 0.36),
    "--z-grey-0":
        shift(fg, -sign * 0.45),
    "--z-grey-dim":
        shift(fg, -sign * 0.60),
    "--z-accent":
        rgb_str(accent),
    "--z-accent-soft":
        shift(accent, sign * 0.12),
    "--z-accent-muted":
        shift(accent, 0.0, -0.35),
    "--z-red":
        rgb_str(
            co.get(
                "color1",
                "#c14a4a"
            )
        ),
    "--z-green":
        rgb_str(
            co.get(
                "color2",
                "#6c782e"
            )
        ),
    "--z-yellow":
        rgb_str(
            co.get(
                "color3",
                "#b47109"
            )
        ),
    "--z-blue":
        rgb_str(
            co.get(
                "color4",
                "#45707a"
            )
        ),
    "--z-purple":
        rgb_str(
            co.get(
                "color5",
                "#945e80"
            )
        ),
    "--z-aqua":
        rgb_str(
            co.get(
                "color6",
                "#4c7a5d"
            )
        ),
    "--z-shadow":
        rgb_str(bg)
        if dark
        else "17 17 19",
    "--z-glass-a1":
        "0.6",
    "--z-glass-a2":
        "0.48",
    "--z-glass-a3":
        "0.34",
    "--z-glass-a4":
        "0.24",
}
body = "\n".join(
    f"  {k}: {v};"
    for k, v in tokens.items()
)
css = (
    "/* Wal Theme — auto-generated. */\n"
    ":root {\n"
    f"  color-scheme: "
    f"{'dark' if dark else 'light'};\n"
    f"{body}\n"
    "}\n"
)
theme_dir.mkdir(
    parents=True,
    exist_ok=True
)
(theme_dir / "theme.css").write_text(css)
manifest_path = theme_dir / "manifest.json"
if not manifest_path.exists():
    manifest = {
        "name": "Wal Theme",
        "author": "atego",
        "version": "1.0.0",
        "description":
            "Auto-generated theme synced to "
            "the current pywal palette.",
        "modes": "both",
        "preview": {
            "light": accent,
            "dark": accent
        }
    }
    manifest_path.write_text(
        json.dumps(
            manifest,
            indent=2
        )
    )
PYEOF
}
# ─────────────────────────────────────────────
# Emacs theme reload (ewal / reload-pywall-theme)
#
# Runs in the daemon via emacsclient -e so it picks up the new pywal
# colors WITHOUT opening a client frame. Only does anything if an emacs
# daemon is reachable. Prefers the user's reload-pywall-theme command,
# but falls back to reloading ewal directly so it still works even when
# that command isn't defined in the daemon yet (e.g. stale daemon).
# ─────────────────────────────────────────────
sync_emacs() {
  command -v emacsclient >/dev/null 2>&1 || return 0
  emacsclient -e '
    (if (fboundp (quote reload-pywall-theme))
        (progn (reload-pywall-theme) "pywall-reloaded")
      (if (fboundp (quote ewal-load-colors))
          (progn
            (mapc (function disable-theme) custom-enabled-themes)
            (ewal-load-colors)
            (load-theme (quote ewal-doom-one) t)
            "pywall-reloaded")
        "pywall-unavailable"))' \
    2>/dev/null |
    grep -q 'pywall-reloaded' || true
}
# ─────────────────────────────────────────────
# Theme browse snapshot/restore
#
# Browsing themes with wal rewrites the wal cache as the user moves
# through the list. If the flow is aborted we must put the previously
# applied palette back, so the last-hovered-but-never-chosen theme can
# never be the one restored at boot.
# ─────────────────────────────────────────────
WAL_SNAP=""
wal_snapshot() {
  WAL_SNAP="$(mktemp -d)"
  cp -a "$HOME/.cache/wal/." "$WAL_SNAP/" 2>/dev/null || true
}
wal_clear() {
  [ -n "$WAL_SNAP" ] && rm -rf "$WAL_SNAP"
  WAL_SNAP=""
}
wal_restore() {
  [ -n "$WAL_SNAP" ] || return 0
  [ -d "$WAL_SNAP" ] || return 0
  rm -rf "$HOME/.cache/wal"
  mkdir -p "$HOME/.cache/wal"
  cp -a "$WAL_SNAP/." "$HOME/.cache/wal/" 2>/dev/null || true
  rm -rf "$WAL_SNAP"
  WAL_SNAP=""
  refresh_terminal >/dev/null 2>&1 || true
}
# ─────────────────────────────────────────────
# Apply wallpaper
# ─────────────────────────────────────────────
apply() {
  local file="$1"
  local backend="$2"
  local kb="${3:-}"
  [ -f "$file" ] || return 1
  set_static "$file"
  wal -i "$file" \
    --backend "$backend" \
    -t -n -q
  sync_keyboard_color "$kb"
  for sock in "$XDG_RUNTIME_DIR"/nvim.*.0; do
    [ -S "$sock" ] || continue
    nvim --server "$sock" \
      --remote-send \
      ':colorscheme wal<CR>' \
      2>/dev/null
  done
  sync_emacs
  refresh_dwm
  echo "$file" >"$WAL_LAST"
  if [ -z "${LOADOUT_SILENT:-}" ]; then
    notify-send \
      "Wallpaper" \
      "$(basename "$file")" \
      -t 3000
  fi
}
# ─────────────────────────────────────────────
# Apply theme only
# ─────────────────────────────────────────────
apply_theme() {
  local theme="$1"
  local kb="${2:-}"
  echo "$theme" \
    >"$HOME/.cache/wal/last_theme"
  wal --theme "$theme" \
    -t -n -q
  sync_keyboard_color "$kb"
  sync_emacs
  refresh_dwm
  if [ -z "${LOADOUT_SILENT:-}" ]; then
    notify-send \
      "Theme" \
      "$theme" \
      -t 3000
  fi
}