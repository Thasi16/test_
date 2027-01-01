// Bám tay và nhận diện trong trình duyệt, dùng chung cho trang thử và trang luyện tập.
// Hình từ camera chỉ đi tới worker.js trên chính máy này.
export const SECONDS = 4;
const WARM_UP = 10;
export const HAND = [[0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [5, 9, 10, 11, 12], [9, 13, 14, 15, 16], [13, 17, 18, 19, 20], [0, 17]];
const ARMS = [[11, 12], [11, 13, 15], [12, 14, 16]];

// GPU bám tay nhanh hơn nhiều; máy không có hoặc bị lỗi thì mở lại bằng CPU trong một worker mới.
function hasGpu() {
  try {
    const gl = new OffscreenCanvas(1, 1).getContext("webgl2");
    const info = gl?.getExtension("WEBGL_debug_renderer_info");
    const name = gl ? String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : "";
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return Boolean(name) && !/swiftshader|llvmpipe|software|basic render/i.test(name);
  } catch { return false; }
}

/** Lý do lần ký khó nhận ra, theo thứ tự cần sửa trước; "" là ổn. */
export function adviceFor({ shoulders, center, handSeen, bodySeen }) {
  if (bodySeen < 0.8) return "body";
  if (center < 0.25 || center > 0.75) return "center";
  if (shoulders > 0.5) return "near";
  if (handSeen < 0.55) return "hand";
  return "";
}

/**
 * on = { progress(đã tải, tổng), points(điểm khớp), result(kết quả), error(), switching(), switched(), failed() }.
 * forced = "GPU" hoặc "CPU" để ép cách chạy khi cần so sánh.
 */
export function createTracker({ camera, overlay, forced, on }) {
  const pen = overlay.getContext("2d");
  let worker = null, ready = null, stream = null;
  let busy = false, recording = false, sentAt = -1, gpuTimes = [], delegate = "CPU";

  function draw(points, bitmap) {
    const { width, height } = bitmap, unit = width / 640;
    if (overlay.width !== width || overlay.height !== height) { overlay.width = width; overlay.height = height; }
    pen.drawImage(bitmap, 0, 0);
    const line = (offset, chain, color, thick) => {
      const seen = chain.map((i) => points[offset + i]).filter((p) => p[2] > 0);
      if (seen.length < 2) return;
      pen.strokeStyle = color; pen.lineWidth = thick * unit; pen.lineCap = pen.lineJoin = "round"; pen.beginPath();
      seen.forEach(([x, y], i) => pen[i ? "lineTo" : "moveTo"](x * width, y * height));
      pen.stroke();
    };
    // Vẽ cả khi MediaPipe không chắc: tay buông gần mép khung vẫn có vị trí, chỉ là điểm tin cậy thấp.
    for (const chain of ARMS) line(0, chain, "#8fe3cb", 4);
    pen.fillStyle = "#fff";
    for (const i of new Set(ARMS.flat())) {
      const [x, y, seen] = points[i];
      if (seen > 0) { pen.beginPath(); pen.arc(x * width, y * height, 4 * unit, 0, 7); pen.fill(); }
    }
    for (const [offset, color] of [[33, "#ffc857"], [54, "#ff8a70"]]) {
      for (const chain of HAND) line(offset, chain, color, 3);
      pen.fillStyle = "#fff";
      for (const [x, y, seen] of points.slice(offset, offset + 21)) {
        if (!seen) continue;
        pen.beginPath(); pen.arc(x * width, y * height, 2.5 * unit, 0, 7); pen.fill();
      }
    }
  }

  // Luôn lấy hình mới nhất và chỉ xử lý một hình một lúc, nên khung xương không bị trễ dần.
  function track(current) {
    if (current !== stream || !stream) return;
    const next = () => track(current);
    if (camera.requestVideoFrameCallback) camera.requestVideoFrameCallback(next); else requestAnimationFrame(next);
    sendFrame();
  }

  function sendFrame() {
    const current = stream;
    if (!current || busy || camera.readyState < 2 || !camera.videoWidth || camera.currentTime === sentAt) return;
    busy = true; sentAt = camera.currentTime;
    const time = performance.now(), record = recording;
    createImageBitmap(camera).then((bitmap) => {
      if (current !== stream) { bitmap.close(); busy = false; return; }
      // Không cắt và không lật: tay trái/phải phải đúng như lúc train.
      worker.postMessage({ type: "frame", bitmap, time, record: record && recording }, [bitmap]);
    }).catch(() => { busy = false; });
  }

  function openWorker(wanted) {
    return new Promise((resolve, reject) => {
      const opened = worker = new Worker(new URL("worker.js", import.meta.url), { type: "module" });
      opened.onerror = () => reject(new Error("worker"));
      opened.onmessage = ({ data }) => {
        if (data.type === "progress") on.progress(data.received, data.total);
        else if (data.type === "ready") {
          delegate = data.delegate;
          navigator.storage?.persist?.().catch(() => {});
          resolve(data);
        } else if (data.type === "points") {
          busy = false;
          if (stream) { sendFrame(); draw(data.points, data.bitmap); on.points(data.points); checkGpu(data.spent); }
          data.bitmap.close();
        } else if (data.type === "result") on.result(data);
        else if (data.type === "error") {
          busy = false;
          if (data.stage === "start") reject(new Error(data.message));
          else if (data.stage === "finish" || recording) { recording = false; on.error(); }
        }
      };
      opened.postMessage({ type: "start", delegate: wanted });
    });
  }

  function close() {
    worker?.terminate();
    worker = null; ready = null; busy = false; recording = false;
  }

  // GPU yếu có thể chậm hơn cả CPU: đo vài hình, chậm quá thì chuyển sang CPU một lần.
  // Bỏ qua các hình đầu vì lúc đó GPU còn đang khởi động.
  function checkGpu(spent) {
    if (delegate !== "GPU" || forced === "GPU" || gpuTimes.length >= WARM_UP + 12) return;
    gpuTimes.push(spent);
    if (gpuTimes.length < WARM_UP + 12 || gpuTimes.slice(WARM_UP).sort((a, b) => a - b)[6] < 100) return;
    worker.terminate(); recording = false; busy = true;
    on.switching();
    ready = openWorker("CPU");
    ready.then(() => { busy = false; on.switched(); }, () => { close(); on.failed(); });
  }

  return {
    get delegate() { return delegate; },
    /** Tải và mở AI; gọi lại nhiều lần vẫn chỉ mở một lần. */
    load() {
      const first = forced === "GPU" || forced === "CPU" ? forced : hasGpu() ? "GPU" : "CPU";
      ready ??= openWorker(first)
        .catch((error) => {
          if (first === "CPU") throw error;
          console.warn("Browser AI: GPU không dùng được, chuyển sang CPU.", error);
          worker.terminate(); busy = false;
          return openWorker("CPU");
        })
        .catch((error) => { close(); throw error; });
      return ready;
    },
    watch(incoming) { stream = incoming; sentAt = -1; track(stream); },
    leave() {
      const unfinished = Boolean(stream);
      stream = null; recording = false;
      overlay.width = overlay.width; // xóa hình cuối
      if (unfinished) worker?.postMessage({ type: "cancel" });
    },
    begin() { recording = true; },
    finish() {
      recording = false;
      worker.postMessage({ type: "finish", stoppedAt: performance.timeOrigin + performance.now() });
    },
    close,
  };
}
