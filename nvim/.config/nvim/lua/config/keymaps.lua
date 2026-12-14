-- Keymaps are automatically loaded on the VeryLazy event
-- Default keymaps that are always set: https://github.com/LazyVim/LazyVim/blob/main/lua/lazyvim/config/keymaps.lua
-- Add any additional keymaps here
vim.keymap.set("n", "Zu", "<Cmd>ZenMode<CR>", { silent = true })

-- Go to normal mode from terminal with double escape
vim.keymap.set("t", "<Esc><Esc>", "<C-\\><C-n>", { noremap = true })
