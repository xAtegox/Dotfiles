# Theme template — how the colors are used

`dark/template.json` and `light/template.json` are a copy‑paste scaffold for a
new scheme. They use the same file name (`template`) with deliberately
distinguishable colors so you can see at a glance which slot drives which part
of the UI.

To make your own:

1. Copy the file to a new name, e.g. `mytheme.json`.
2. Keep the **same name** in both folders:

   ```text
   colorschemes/dark/mytheme.json
   colorschemes/light/mytheme.json
   ```

3. Edit the hex values.
4. Select **mytheme** under **Palette Source: Built-in**, and/or apply it with
   `wal --theme mytheme`.

Noctalia merges the dark/light pair into one built-in palette and flips between
the two files with **Theme Mode**. If only one side exists, that side is used
for both modes.

> **Keep these files valid JSON — no `//` comments.** The same file is read by
> `wal`, which uses a strict JSON parser and errors on comments. (Noctalia
> tolerates comments, but `wal --theme` does not, so don't rely on it here.)

## How a theme gets applied

The one JSON file feeds two independent pipelines:

```text
                 colorschemes/{dark,light}/mytheme.json
                    │                         │
        wal --theme mytheme            Noctalia "Built-in" palette
                    │                         │
   ~/.cache/wal/* + hooks/templates     shell + UmBriel + kitty chrome
   terminals (kitty, st), dunst,        + Emacs + browser extension
   dmenu, dwm/dwl, Xresources
```

- **pywal / `wal`** — `loadouts-wayland` runs `wal --theme <name>` (or
  `wal -i <image>` for a wallpaper). `wal` reads the JSON, writes `~/.cache/wal/*`
  and runs the hooks/templates in `~/.config/wal/templates/` (st, dmenu, dunst,
  dwm/dwl, Xresources). This is where the 16 ANSI colors are actually used.
- **Noctalia** — with the local pywal patch, the same file is listed as a
  **Built-in** palette. Noctalia derives its Material roles from a subset of the
  colors and paints the shell, UmBriel, kitty chrome, Emacs and the browser
  extension.

To keep the two in step, `~/.config/scripts/system/noctalia-pywal-scheme-sync`
(run from Noctalia's `colors_changed` / `theme_mode_changed` hooks) pushes the
active built-in scheme into `wal` when it is selected or the mode flips, using
the `dark/` or `light/` file for the current mode. So a scheme themed in
Noctalia also reaches the `wal` side (kitty ANSI, dunst, dmenu, dwm/dwl,
Xresources) — no-op for Wallpaper/Community/Custom sources.

## `special`

| Key          | Noctalia role | Where it shows                                                                                       |
| ------------ | ------------- | ---------------------------------------------------------------------------------------------------- |
| `background` | `surface`     | Shell / panels / window base, kitty bg, UmBriel workspace + outer border, browser bg, Emacs default bg |
| `foreground` | `on_surface`  | Primary text everywhere (bar labels, kitty fg, UmBriel text, browser fg, Emacs fg)                    |
| `cursor`     | —             | Terminal cursor (kitty `cursor`; Emacs cursor uses `primary` instead)                                 |

## `colors` — ANSI 0–15

| Key       | ANSI        | Noctalia role / effect                                      | Also used by                                                                |
| --------- | ----------- | ---------------------------------------------------------- | --------------------------------------------------------------------------- |
| `color0`  | black       | `surface_container` (bar / tab bar / title bar bg, inactive borders) | terminal black, dwm/dwl normal bg+border, dmenu bg, kitty inactive border |
| `color1`  | red         | `error` (close button, urgent tab, critical notifications) | terminal red, dunst critical frame + bg                                     |
| `color2`  | green       | `secondary` (minimize button, secondary accents, warnings) | terminal green, dunst separator                                             |
| `color3`  | yellow      | *(no role)*                                                | terminal yellow only                                                        |
| `color4`  | blue        | `primary` — the main accent: focused borders, active tab, links, selection, scrollbar, prompt | dwm/dwl + dmenu active fg/bg, kitty active border + url, browser accent |
| `color5`  | magenta     | terminal selection background                              | terminal magenta                                                            |
| `color6`  | cyan        | `tertiary` + `hover` (scratchpad border, insert hints, hover highlights) | terminal cyan                                                  |
| `color7`  | white       | `on_surface_variant` (muted / secondary text, doc comments) | terminal white                                                             |
| `color8`  | bright black| `outline_variant` (dividers, outlines, dim text, line numbers) | terminal bright black, dwm/dwl selected border                          |
| `color9`  | bright red  | *(no role)*                                                | terminal bright red only                                                    |
| `color10` | bright green| *(no role)*                                                | terminal bright green only                                                  |
| `color11` | bright yellow| *(no role)*                                               | terminal bright yellow only                                                 |
| `color12` | bright blue | *(no role)*                                                | terminal bright blue only                                                   |
| `color13` | bright magenta| *(no role)*                                              | terminal bright magenta only                                                |
| `color14` | bright cyan | *(no role)*                                                | terminal bright cyan only                                                   |
| `color15` | bright white| *(no role)*                                                | terminal bright white only                                                  |

Every `on_*` color (`on_primary`, `on_surface`, …) is picked automatically —
black or white, whichever reads better on its base — so you don't set those.

## Light‑variant gotchas

Because `surface_container` comes from `color0` and `on_surface_variant` from
`color7`, the light file is **not** the dark file with lighter ANIs:

- `background` must be light and `foreground` dark, or the whole shell inverts.
- `color0` must be a **light** grey (it is the panel/bar background), not black.
- `color7` must be a **dark** grey (it is the muted text), not white.

Everything else (`color1`–`color6`, `color8`) just needs to stay readable.
