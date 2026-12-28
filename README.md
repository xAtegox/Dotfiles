# Dotfiles

Personal config files. Wayland setup built around the Umbriel compositor and the
Noctalia shell/bar, themed with pywal (`wal`).

Each top-level directory is a GNU Stow package: it mirrors a slice of `$HOME`
and gets symlinked into place. Nothing is copied, so editing a file here edits
the live config.

Some paths are hard-coded for this machine (framing, monitor names, device
paths). Read a script before reusing it.

## Contents

| Package           | Links into                  | What it is |
| ----------------- | --------------------------- | ---------- |
| `btop`            | `~/.config/btop`            | System monitor |
| `config-wal`      | `~/.config/wal`             | pywal backends, colorschemes, templates, hooks |
| `dunst`           | `~/.config/dunst`           | Notification daemon |
| `fastfetch`       | `~/.config/fastfetch`       | Fastfetch layouts and logo images |
| `kitty`           | `~/.config/kitty`           | Terminal |
| `lazygit`         | `~/.config/lazygit`         | Git TUI |
| `mpd`             | `~/.config/mpd`             | Music Player Daemon |
| `mpd-discord-rpc` | `~/.config/mpd-discord-rpc` | Discord rich presence for MPD |
| `mprisence`       | `~/.config/mprisence`       | Discord rich presence for MPRIS players |
| `nvim`            | `~/.config/nvim`            | Neovim (LazyVim-based) |
| `picom`           | `~/.config/picom`           | X11 compositor (old X11 side) |
| `rmpc`            | `~/.config/rmpc`            | Rust MPD client |
| `scripts`         | `~/.config/scripts`         | Scripts bound to WM/bar keybinds |
| `yazi`            | `~/.config/yazi`            | Terminal file manager |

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
stow -nv -t "$HOME" btop config-wal dunst fastfetch kitty lazygit mpd mpd-discord-rpc mprisence nvim picom rmpc scripts yazi
```

Stow everything:

```sh
stow -v -t "$HOME" btop config-wal dunst fastfetch kitty lazygit mpd mpd-discord-rpc mprisence nvim picom rmpc scripts yazi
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

## Notes

- `.gitignore` excludes Python bytecode (`__pycache__/`, `*.pyc`).
