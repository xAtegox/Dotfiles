# λImageDL

A Helium / Chromium browser extension that adds two items to the
right-click menu of any image:

- **Download HD version** — reverse-image-searches the web, downloads the
  candidate matches, decodes each one and keeps the **largest resolution**
  (area, then byte size), then saves it to your Downloads folder.
- **Open in Google Lens** — manual fallback: opens the reverse image search
  page for the image so you can hunt for the original yourself.

## Install

1. Open Helium (or Chromium/Chrome) and go to `helium://extensions` /
   `chrome://extensions`.
2. Enable **Developer mode** (top-right).
3. Click **Load unpacked** and select this folder:
   `…/dotfiles/browser/helium-imagedl`

## Usage

1. Right-click any image on any page.
2. Choose **Download HD version**.
3. Progress is shown via system notifications. The best match is downloaded
   into your default Downloads directory with a sensible filename.

## How it works

```
context menu (image)
  └─ srcUrl
      ├─ data:/blob: → save directly
      └─ http(s)
          ├─ Bing visual search → candidate image URLs
          └─ download + decode each candidate (createImageBitmap)
              └─ keep largest (width × height, then bytes)
                  └─ chrome.downloads
```

- **Search backend:** Bing visual search is parsed for its `mediaurl` fields
  (no API key needed). Google Lens and TinEye render results client-side, so
  they can't be scraped server-side — that's why the manual Lens menu item
  exists.
- **Robustness:** every step is best-effort. If no match is found or no
  candidate decodes as an image, the original image is downloaded instead.
- **`<all_urls>`** host permission is required because candidate matches can
  live on any host (imgur, pexels, flickr, …) and the extension must be able
  to fetch them to measure their dimensions.

## Files

| File           | Purpose                                             |
| -------------- | --------------------------------------------------- |
| `manifest.json`| MV3 manifest (contextMenus, downloads, notifications) |
| `background.js`| Context menu, reverse search, ranking, download     |
| `content.js`   | Resolves `blob:` images to data: URLs               |
| `icons/`       | λ icon (16/48/128)                                  |
