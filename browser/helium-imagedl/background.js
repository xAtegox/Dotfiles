// ============================================================
// λImageDL — right-click any image to search the web for the
// highest-quality version of it and download that one.
//
// Pipeline:
//   1. Context menu fires on an <img> → grab info.srcUrl.
//   2. Reverse-image-search the URL (Bing visual search) to
//      collect candidate image URLs.
//   3. Download every candidate, decode it and keep the largest
//      (area wins, byte size breaks ties). The original image is
//      the baseline candidate.
//   4. chrome.downloads the winner and notify.
//
// Google Lens / TinEye render results client-side, so the only
// key-less *automated* backend is Bing; "Open in Google Lens"
// is offered as a manual fallback in the context menu.
// ============================================================

const MENU_DOWNLOAD_HD = "imagedl-download-hd";
const MENU_OPEN_LENS   = "imagedl-open-lens";

const MAX_CANDIDATES      = 10;                   // reverse-search hits to inspect
const MAX_BYTES_PER_IMAGE = 64 * 1024 * 1024;    // skip candidates > 64 MB
const MAX_TOTAL_BYTES     = 192 * 1024 * 1024;   // stop after ~192 MB fetched
const FETCH_TIMEOUT_MS    = 20_000;

// ------------------------------------------------------------
// Context menu
// ------------------------------------------------------------

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_DOWNLOAD_HD,
      title: "Download HD version",
      contexts: ["image"],
    });
    chrome.contextMenus.create({
      id: MENU_OPEN_LENS,
      title: "Open in Google Lens",
      contexts: ["image"],
    });
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === MENU_OPEN_LENS) {
    openLens(info.srcUrl);
  } else if (info.menuItemId === MENU_DOWNLOAD_HD) {
    handleDownloadHd(info, tab);
  }
});

function openLens(srcUrl) {
  chrome.tabs.create({
    url: "https://lens.google.com/uploadbyurl?url=" + encodeURIComponent(srcUrl),
  });
}

// ------------------------------------------------------------
// Main flow
// ------------------------------------------------------------

async function handleDownloadHd(info, tab) {
  const srcUrl = info.srcUrl;

  try {
    // data: URLs can't be reverse-searched — just save them.
    if (srcUrl.startsWith("data:")) {
      notify("λImageDL", "Saving image… (data URL, nothing to search)");
      await download(srcUrl, defaultFilename());
      notify("λImageDL", "Image downloaded.");
      return;
    }

    // blob: URLs only exist inside the page that made them; ask a
    // content script to turn the blob into a data: URL.
    if (srcUrl.startsWith("blob:")) {
      const dataUrl = await fetchBlobFromPage(tab?.id, srcUrl);
      if (dataUrl) {
        notify("λImageDL", "Saving image… (blob URL, nothing to search)");
        await download(dataUrl, defaultFilename());
        notify("λImageDL", "Image downloaded.");
        return;
      }
    }

    notify("λImageDL", "Searching the web for HD versions…");

    const candidates = await findCandidates(srcUrl);

    if (candidates.length <= 1) {
      notify("λImageDL", "No matches found — downloading the original.");
      await download(srcUrl, filenameFromUrl(srcUrl));
      notify("λImageDL", "Image downloaded (no HD match found).");
      return;
    }

    notify(
      "λImageDL",
      `Inspecting ${candidates.length - 1} candidates for the largest…`
    );

    const best = await pickBest(candidates);

    if (best) {
      const note = best.url === srcUrl
        ? " (no larger version found)"
        : ` — ${best.w}×${best.h}, ${fmtBytes(best.bytes)}`;
      await download(best.url, filenameFromUrl(best.url, best.ext));
      notify("λImageDL", "HD image downloaded" + note);
    } else {
      await download(srcUrl, filenameFromUrl(srcUrl));
      notify("λImageDL", "Could not decode any candidate — original downloaded.");
    }
  } catch (err) {
    notify("λImageDL", "Error: " + (err?.message || err));
  }
}

// ------------------------------------------------------------
// Reverse image search
// ------------------------------------------------------------

async function findCandidates(srcUrl) {
  const seen = new Set([normalizeUrl(srcUrl)]);
  const list = [srcUrl];

  const add = (raw) => {
    const u = normalizeUrl(raw);
    if (!u || !/^https?:/i.test(u) || seen.has(u)) return;
    if (!likelyImage(u)) return;
    seen.add(u);
    list.push(u);
  };

  // Each source is best-effort; failures don't block the others.
  await Promise.allSettled([bingSource(srcUrl, add)]);

  return list.slice(0, MAX_CANDIDATES);
}

async function bingSource(srcUrl, add) {
  const url =
    "https://www.bing.com/images/search" +
    "?q=" + encodeURIComponent("imgurl:" + srcUrl) +
    "&view=detailv2&iss=sbi&form=SBIHMP&sbisrc=UrlPaste" +
    "&qft=+filterui:imagesize-large";

  const res = await fetchWithTimeout(url, { credentials: "include" });
  if (!res?.ok) return;
  const html = await res.text();

  // Bing renders each result as <a … m="{&quot;mediaurl&quot;:&quot;…&quot;}">.
  for (const m of html.matchAll(/m="({[^"]*})"/g)) {
    try {
      const data = JSON.parse(m[1].replace(/&quot;/g, '"'));
      const media = data.mediaurl || data.murl;
      if (typeof media === "string") {
        try {
          add(decodeURIComponent(media));
        } catch {
          add(media);
        }
      }
    } catch {
      /* skip malformed entry */
    }
  }
}

// ------------------------------------------------------------
// Candidate ranking — download, decode, keep the biggest
// ------------------------------------------------------------

async function pickBest(candidates) {
  let best = null;
  let totalBytes = 0;

  for (const url of candidates) {
    try {
      const res = await fetchWithTimeout(url, { credentials: "include" });
      if (!res?.ok) continue;

      const length = Number(res.headers.get("content-length") || 0);
      if (length > MAX_BYTES_PER_IMAGE) continue;

      const buf = await res.arrayBuffer();
      totalBytes += buf.byteLength;
      if (totalBytes > MAX_TOTAL_BYTES) break;
      if (buf.byteLength > MAX_BYTES_PER_IMAGE) continue;

      let w = 0, h = 0;
      try {
        const bmp = await createImageBitmap(new Blob([buf]));
        w = bmp.width;
        h = bmp.height;
        bmp.close();
      } catch {
        continue; // not a decodable image — not a real candidate
      }

      const area = w * h;
      const item = {
        url,
        w,
        h,
        bytes: buf.byteLength,
        ext: extFromType(res.headers.get("content-type") || ""),
      };

      if (
        !best ||
        area > best.w * best.h ||
        (area === best.w * best.h && item.bytes > best.bytes)
      ) {
        best = item;
      }
    } catch {
      // individual candidate failure is fine
    }
  }

  return best;
}

// ------------------------------------------------------------
// Helpers
// ------------------------------------------------------------

function fetchWithTimeout(url, opts = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  return fetch(url, { ...opts, signal: ctrl.signal }).finally(() =>
    clearTimeout(timer)
  );
}

function download(url, filename) {
  return new Promise((resolve, reject) => {
    chrome.downloads.download(
      { url, filename, conflictAction: "uniquify" },
      (id) => {
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else resolve(id);
      }
    );
  });
}

async function fetchBlobFromPage(tabId, url) {
  if (tabId == null) return null;
  try {
    const resp = await chrome.tabs.sendMessage(tabId, { type: "FETCH_BLOB", url });
    return resp?.ok ? resp.dataUrl : null;
  } catch {
    return null;
  }
}

const IMAGE_HOST_RE =
  /(^|\.)((i|img|images)\.|imgur|flickr|500px|unsplash|pexels|pinterest|pinimg|deviantart|artstation|pixiv|pximg|twimg|ggpht|googleusercontent|ytimg|wikimedia|wikia|dropbox|cloudinary|smugmug|photobucket|staticflickr|wixstatic|shopifycdn|squarespace)\b/i;

function likelyImage(u) {
  return (
    /\.(avif|bmp|gif|jpe?g|png|webp)([?#]|$)/i.test(u) ||
    IMAGE_HOST_RE.test(u)
  );
}

function normalizeUrl(u) {
  try {
    return new URL(u).href.replace(/\/$/, "");
  } catch {
    return null;
  }
}

function extFromType(ctype) {
  const t = (ctype || "").split(";")[0].trim().toLowerCase();
  const map = {
    "image/avif": "avif",
    "image/bmp": "bmp",
    "image/gif": "gif",
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
  };
  return map[t] || "";
}

function filenameFromUrl(url, ext = "") {
  let name = "";
  try {
    const u = new URL(url);
    name = decodeURIComponent(u.pathname.split("/").pop() || "");
  } catch {
    /* keep empty */
  }

  name = sanitize(name);

  if (ext && !name.toLowerCase().endsWith("." + ext)) {
    name += "." + ext;
  }
  if (!name || !/\.[a-z0-9]{2,5}$/i.test(name)) {
    name = (name || "image") + ".jpg";
  }
  return name || "image-" + Date.now() + ".jpg";
}

function defaultFilename() {
  return (
    "image-" + new Date().toISOString().replace(/[:.]/g, "-") + ".jpg"
  );
}

function sanitize(name) {
  return name
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/\s+/g, "_")
    .slice(0, 120);
}

function fmtBytes(n) {
  if (!Number.isFinite(n)) return "";
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
  return (n / (1024 * 1024)).toFixed(1) + " MB";
}

function notify(title, message) {
  try {
    chrome.notifications.create({
      type: "basic",
      iconUrl: "icons/icon128.png",
      title: String(title).slice(0, 60),
      message: String(message).slice(0, 200),
    });
  } catch {
    // Notifications are best-effort.
  }
}
