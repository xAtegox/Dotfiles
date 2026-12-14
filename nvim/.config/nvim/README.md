# Neovim Configuration

<img src="lua/config/images/generic2.jpg" alt="drawing" width="400"/> <img src="lua/config/images/snippet-suggestion.jpg" alt="drawing" width="400"/>

Personal Neovim configuration based on lazy.nvim.
This is meant to function as a note taker or a development environment.
An extremely maximalist but very optimised setup that does everything I _personally_ could need it to do. This is the result of me deciding that the damn app I use for writing has to be the best possible one and the only one.

> **Note:** AI assistance is handled by [opencode](https://github.com/sst/opencode) outside of Neovim, so no AI plugins (avante, copilot, aider, MCP hub, etc.) are bundled here. This keeps Neovim fast and freeze-free.

## Features

- Built on lazy.nvim for better plugin management
- Code completion and LSP support
- DAP and debugging UI
- File navigation and fzf with ripgrep
- Git functionality
  - Lualine git information display
  - Lazygit integration
- Markdown support (render-markdown, spell)

## Performance

- Fast startup (~20ms) — no AI/network plugins loaded at startup
- Neopywal (pywal) theme compiles to a cached bytecode theme, only for installed plugins
- Plugin update checker disabled (no background network stalls)

## Configuration layout

```
lua/
├── config/          # base config (options, keymaps, autocmds, lazy)
└── plugins/         # per-plugin specs
```

The `lua/config/images/` folder holds screenshots used in this README.
