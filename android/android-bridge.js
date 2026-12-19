// Loaded first in the Android app (MainActivity puts it in index.html as it serves it).
// A WebView ignores <a download> links, which is how the web app saves exports, routines and
// tempos, so a click on one is sent to the app instead, in chunks, and saved to
// Downloads/Juggling Studio.
(() => {
  const saver = window.AndroidSaver;
  if (!saver) return;

  // The web app revokes a blob's URL straight after the click, before a save could read it,
  // so the blob behind each URL is kept until it is revoked.
  const blobs = new Map();
  const createObjectURL = URL.createObjectURL.bind(URL);
  const revokeObjectURL = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = object => {
    const url = createObjectURL(object);
    if (object instanceof Blob) blobs.set(url, object);
    return url;
  };
  URL.revokeObjectURL = url => {
    blobs.delete(url);
    revokeObjectURL(url);
  };

  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    const blob = this.download ? blobs.get(this.href) : undefined;
    if (!blob) return click.call(this);
    void save(blob, this.download);
  };

  /** Bytes go over as base64, 1.5 MB at a time, so a long video never sits in one string. */
  const CHUNK = 1.5 * 1024 * 1024;

  async function save(blob, name) {
    const id = saver.begin(name, blob.type || "application/octet-stream");
    if (id < 0) {
      alert(`Could not save ${name}.`);
      return;
    }
    try {
      for (let at = 0; at < blob.size; at += CHUNK) {
        if (!saver.write(id, await base64(blob.slice(at, at + CHUNK)))) throw new Error("the write failed");
      }
      if (!saver.finish(id)) throw new Error("the file could not be closed");
    } catch (error) {
      saver.abort(id);
      alert(`Could not save ${name}: ${error instanceof Error ? error.message : error}`);
    }
  }

  function base64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const url = String(reader.result);
        resolve(url.slice(url.indexOf(",") + 1));
      };
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }
})();
