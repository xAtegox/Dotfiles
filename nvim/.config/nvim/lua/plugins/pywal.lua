return {
  "RedsXDD/neopywal.nvim",
  lazy = false,
  priority = 1000,
  config = function()
    require("neopywal").setup({
      -- Only load theme configs for plugins that are actually installed.
      -- bufferline and lualine are intentionally NOT included: their neopywal
      -- theme modules have no compatible get() (they need their own setup()/
      -- lualine theme), which would produce invalid highlights and force a
      -- broken recompile on every startup.
      default_plugins = false,
      plugins = {
        blink_cmp = true,
        dap = true,
        dap_ui = true,
        flash = true,
        gitsigns = true,
        grug_far = true,
        lazy = true,
        lsp = true,
        mason = true,
        mini = { files = true, icons = true },
        neotree = true,
        netrw = true,
        noice = true,
        snacks = true,
        telescope = true,
        todo_comments = true,
        treesitter = true,
        trouble = true,
        which_key = true,
      },
    })
    vim.o.background = "dark"
    vim.cmd.colorscheme("neopywal-dark")
  end,
}
