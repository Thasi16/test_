// Lưu các file nặng trên máy người học (Cache Storage). Khóa có SHA-256 nên lần sau dùng lại,
// và khi cập nhật model thì chỉ file đã đổi mới tải lại.
const CACHE = "signhearing-ai";
const base = new URL("./", import.meta.url);

async function digest(buffer) {
  const hash = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function download(url, onBytes) {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error("download_failed");
  const reader = response.body.getReader();
  const parts = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    onBytes(value.length);
  }
  return new Blob(parts).arrayBuffer();
}

/** Trả về { buffers, fromDevice, downloaded }. onProgress(đã tải, tổng cần tải) tính theo byte. */
export async function loadFiles(onProgress = () => {}) {
  let cache = null;
  try { cache = await caches.open(CACHE); } catch { /* chế độ riêng tư có thể cấm lưu */ }
  let files;
  const listUrl = new URL("vendor/files.json", base).href;
  try {
    const response = await fetch(listUrl, { cache: "no-store" });
    if (!response.ok) throw new Error("download_failed");
    files = await response.clone().json();
    await cache?.put(listUrl, response).catch(() => {});
  } catch (error) {
    const saved = await cache?.match(listUrl); // mất mạng: dùng danh sách lần trước
    if (!saved) throw error;
    files = await saved.json();
  }
  const buffers = {}, missing = [], keep = new Set([listUrl]);
  for (const [name, file] of Object.entries(files)) {
    const key = new URL(file.url + "?v=" + file.sha256, base).href;
    keep.add(key);
    const hit = await cache?.match(key);
    const data = hit && await hit.arrayBuffer();
    if (data && data.byteLength === file.bytes) buffers[name] = data;
    else missing.push([name, file, key]);
  }
  const total = missing.reduce((sum, [, file]) => sum + file.bytes, 0);
  let received = 0;
  if (total) onProgress(0, total);
  await Promise.all(missing.map(async ([name, file, key]) => {
    const data = await download(key, (count) => onProgress(received += count, total));
    if (await digest(data) !== file.sha256) throw new Error("download_corrupt");
    // Hết dung lượng thì vẫn chạy được, chỉ là lần sau phải tải lại.
    await cache?.put(key, new Response(data.slice(0))).catch(() => {});
    buffers[name] = data;
  }));
  if (cache) for (const request of await cache.keys()) if (!keep.has(request.url)) await cache.delete(request);
  return { buffers, fromDevice: Object.keys(files).length - missing.length, downloaded: total };
}

export async function clearFiles() { await caches.delete(CACHE); }
