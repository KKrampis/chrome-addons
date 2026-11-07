# Vimnav

Vim-style keyboard navigation for Chrome (Manifest V3), modelled on Vimium.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and pick this `vimnav` folder.
3. Already-open tabs get the script injected automatically. Press `?` on any page for the shortcut list.

For `file://` pages, enable **Allow access to file URLs** on the extension's details page.

## Highlights

| Keys | Action |
| --- | --- |
| `j` `k` `h` `l`, `d` `u`, `gg` `G` | Scroll |
| `f` / `F` / `<a-f>` / `yf` | Link hints: open / background tab / new tab / copy URL |
| `o` `O`, `b` `B`, `T`, `ge` | Omnibar: history + bookmarks + search, bookmarks, open tabs, edit URL |
| `/` `n` `N` | Find (smart case) |
| `H` `L`, `[[` `]]`, `gu` `gU` | Back/forward, prev/next page, URL up/root |
| `J` `K`, `t` `x` `X`, `^`, `g0` `g$`, `<<` `>>` | Tabs |
| `yy`, `p` `P` | Copy URL, open clipboard |
| `i`, `v` `V`, `gi` | Insert mode, visual mode (`y` to copy), focus input |
| `m{a-z,A-Z}`, `` `{mark} ``, ``` `` ``` | Marks |
| `zi` `zo` `z0` | Zoom |

Numbers repeat commands (`5j`). `Esc` leaves any mode or text field.

## Options

Scroll step, hint characters, search engine, search keywords (`w cats` → Wikipedia), per-site exclusions
(optionally passing only some keys through) and custom mappings:

```
map w closeTab
unmap x
```

The toolbar popup toggles Vimnav for the current site.

## Limits

- Chrome blocks extensions on `chrome://` pages, the Web Store and the new tab page.
- Link hints cover the frame you're in; links inside iframes get hints once that frame has focus.
