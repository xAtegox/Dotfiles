# Dotfiles

Personal config files. Wayland setup built around the Umbriel compositor and the
Noctalia shell/bar, themed with pywal (`wal`).

Each top-level directory is a GNU Stow package: it mirrors a slice of `$HOME`
and gets symlinked into place. Nothing is copied, so editing a file here edits
the live config.

Some paths are hard-coded for this machine (framing, monitor names, device
paths). Read a script before reusing it.

## Contents

| Package               | Links into                  | What it is |
| --------------------- | --------------------------- | ---------- |
| `asus-kbd-backlight`  | `~/.config/asus-kbd-backlight` | ASUS TUF keyboard backlight init (script, udev rule, installer) |
| `btop`                | `~/.config/btop`            | System monitor |
| `config-wal`          | `~/.config/wal`             | pywal backends, colorschemes, templates, hooks |
| `dunst`               | `~/.config/dunst`           | Notification daemon |
| `fastfetch`           | `~/.config/fastfetch`       | Fastfetch layouts and logo images |
| `kitty`               | `~/.config/kitty`           | Terminal |
| `lazygit`             | `~/.config/lazygit`         | Git TUI |
| `local-bin`           | `~/.local/bin`              | Standalone scripts: `opencode-askpass`, `loadouts-gui`, `autobright` |
| `mpd`                 | `~/.config/mpd`             | Music Player Daemon |
| `mpd-discord-rpc`     | `~/.config/discord-rpc`     | Discord rich presence for MPD |
| `mpd-remote`          | `~/.local/share/mpd-remote` | Web/PWA remote control for MPD |
| `mprisence`           | `~/.config/mprisence`       | Discord rich presence for MPRIS players |
| `nvim`                | `~/.config/nvim`            | Neovim (LazyVim-based) |
| `picom`               | `~/.config/picom`           | X11 compositor (old X11 side) |
| `rmpc`                | `~/.config/rmpc`            | Rust MPD client |
| `scripts`             | `~/.config/scripts`         | Scripts bound to WM/bar keybinds |
| `systemd`             | `~/.config/systemd/user`    | Custom systemd user units and drop-ins (see [systemd user services](#systemd-user-services)) |
| `yazi`                | `~/.config/yazi`            | Terminal file manager |

Configs for Doom Emacs, Umbriel, Noctalia, Luciole and Zed are not in this repo
and live in their own locations under `$HOME`.

## Theming

The theme comes from the current wallpaper:

1. `loadouts-wayland` (in `scripts`) applies a wallpaper and a matching
   loadout (banner, fastfetch layout, keyboard backlight colour).
2. `wal -i <image>` generates a palette into `~/.cache/wal/`.
3. Hooks and templates in `config-wal/.config/wal/` push the palette to dunst,
   kitty, nvim, Emacs and Xresources.
4. `noctalia-pywal-palette` converts the palette into Noctalia custom palettes.

`~/.config/dunst/dunstrc` is generated from
`config-wal/.config/wal/templates/dunstrc`. Edit the template, not the live
file. See `dunst/.config/dunst/README.md`.

## Stow

Install stow, clone the repo, then link the packages.

```sh
# Arch
sudo pacman -S stow

# Fedora
sudo dnf install stow

# Debian/Ubuntu
sudo apt install stow
```

```sh
git clone <repo-url> ~/Linux_Config/dotfiles
cd ~/Linux_Config/dotfiles
```

Dry run first. `-n` prints what would happen and changes nothing:

```sh
stow -nv -t "$HOME" asus-kbd-backlight btop config-wal dunst fastfetch kitty lazygit local-bin mpd mpd-discord-rpc mpd-remote mprisence nvim picom rmpc scripts systemd yazi
```

Stow everything:

```sh
stow -v -t "$HOME" asus-kbd-backlight btop config-wal dunst fastfetch kitty lazygit local-bin mpd mpd-discord-rpc mpd-remote mprisence nvim picom rmpc scripts systemd yazi
```

Stow one package:

```sh
stow -v -t "$HOME" nvim
```

Re-link after adding or removing files in a package:

```sh
stow -Rv -t "$HOME" nvim
```

Remove the symlinks for a package:

```sh
stow -Dv -t "$HOME" nvim
```

Take an existing real file into the repo (moves it in, then links back):

```sh
stow --adopt -v -t "$HOME" kitty
```

Flags: `-n` dry run, `-v` verbose, `-t` target dir, `-R` restow, `-D` delete.
If a package will not stow, a real file usually already exists at the target.
Remove it, or use `--adopt`.

## Dependencies

Stow only the packages you want, and install the tools whose configs you use.

Core:
- `stow`, `git`
- `python3`
- `libnotify` (notify-send)
- `pywal` (`wal`) and its backends: `imagemagick`, `python-colorthief`,
  `python-haishoku`, `colorz`

Desktop:
- `umbriel`, `noctalia`
- `kitty`, `yazi`, `fastfetch`, `btop`, `lazygit`
- `wl-screenrec`, `ffmpeg`, `mpv` (recording scripts)
- `pipewire`, `wireplumber`, `pactl` (audio scripts)

Editor and media:
- `neovim` (LazyVim config; `git` is needed for the plugin bootstrap)
- `mpd`, `rmpc` (or `mpc`), `mpd-discord-rpc`, `mprisence`

X11 leftovers, only for the old dwm side:
- `picom`, `dunst`, `xdotool`, `xprop`, `feh`, `xrdb`

Laptop:
- `asusctl` (keyboard backlight colour sync)

## systemd user services

The units are user services (`systemctl --user`), not system ones. The custom
unit files live in the `systemd` package and get stowed to
`~/.config/systemd/user/`. Payloads they call live in their own packages:
`asus-kbd-backlight` and `mpd-remote` (and `scripts` for the last row below).

Custom units (stowed from the `systemd` package):

| Unit | What it does |
| ---- | ------------ |
| `asus-kbd-backlight.service` | Runs `~/.config/asus-kbd-backlight/asus-kbd-backlight-init.py` (`asus-kbd-backlight` package) to light the ASUS TUF keyboard LEDs on cold boot |
| `mpd-remote.service` | Serves `mpd-remote` (web/PWA MPD remote) from `~/.local/share/mpd-remote/server.py` (`mpd-remote` package) on `PORT=8080` |
| `noctalia-spectrum-pin.service` | Runs `~/.config/scripts/audio-video/noctalia-spectrum-pin` (shipped in the `scripts` package) to pin the Noctalia visualizer to the "Chat" monitor. Present but **not** enabled. |

Drop-in: `systemd/.config/systemd/user/mpd.service.d/override.conf` runs MPD from
`~/.config/mpd/mpd.conf` in the foreground with `--no-daemon`.

> These units are stowed, so their real files sit in the repo and
> `~/.config/systemd/user/` only holds symlinks. `systemctl --user enable` works
> normally (it reports stowed units as `linked` until enabled). **`disable`
> removes the stow symlink**, so re-link after disabling:
>
> ```sh
> systemctl --user disable --now <unit>
> stow -R -t "$HOME" systemd
> ```

Units enabled on this machine: `asus-kbd-backlight`, `mpd-remote`, `mpd`,
`mpd-mpris`, `pipewire`, `pipewire-pulse`, `wireplumber`, `xdg-user-dirs`
(plus the `pipewire`, `pipewire-pulse` and `gnome-keyring-daemon` sockets).

Enable and start them (a user manager needs `--user`; run `daemon-reload` after
adding or editing a unit file):

```sh
# pick up new/changed unit files
systemctl --user daemon-reload

# enable at login and start now
systemctl --user enable --now asus-kbd-backlight.service mpd-remote.service
systemctl --user enable --now mpd.service mpd-mpris.service
systemctl --user enable --now pipewire.service pipewire-pulse.service wireplumber.service
```

Inspect, control and troubleshoot:

```sh
systemctl --user status mpd.service      # state + recent log
systemctl --user restart mpd.service
systemctl --user disable --now mpd-remote.service   # then: stow -R -t "$HOME" systemd
journalctl --user -u mpd-remote.service -f
```

To keep user services running without an active login session:

```sh
sudo loginctl enable-linger "$USER"
```

## Notes

- `.gitignore` excludes Python bytecode (`__pycache__/`, `*.pyc`).
