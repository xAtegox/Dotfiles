// ============================================================
// λImageDL content script — helps the background grab blob: images.
//
// blob: URLs only exist inside the page that created them, so the
// background service worker can't fetch them. When the user
// right-clicks such an image we fetch the blob from the page and
// hand it back as a data: URL.
// ============================================================

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== "FETCH_BLOB") return;

  fetch(msg.url)
    .then((r) => r.blob())
    .then(
      (blob) =>
        new Promise((resolve, reject) => {
          const fr = new FileReader();
          fr.onload = () => resolve(fr.result);
          fr.onerror = () => reject(fr.error);
          fr.readAsDataURL(blob);
        })
    )
    .then((dataUrl) => sendResponse({ ok: true, dataUrl }))
    .catch((err) => sendResponse({ ok: false, error: String(err) }));

  return true; // keep the message channel open for the async reply
});
