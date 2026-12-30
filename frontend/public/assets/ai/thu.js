const $ = (id) => document.getElementById(id);
const SECONDS = 4;
// Thêm ?chay=cpu hoặc ?chay=gpu vào địa chỉ để ép cách chạy khi cần so sánh.
const forced = new URLSearchParams(location.search).get("chay")?.toUpperCase();
const HAND = [[0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [5, 9, 10, 11, 12], [9, 13, 14, 15, 16], [13, 17, 18, 19, 20], [0, 17]];
const ARMS = [[11, 12], [11, 13, 15], [12, 14, 16]];
const camera = $("camera"), overlay = $("overlay"), pen = overlay.getContext("2d");
let worker = null, ready = null, latest = null, stream = null, run = 0, trained = false;
let busy = false, recording = false, sentAt = -1, recent = [], gpuTimes = [], delegate = "CPU";
const megabytes = (bytes) => (bytes / 1e6).toFixed(0) + " MB";
const seconds = (ms) => (ms / 1000).toFixed(1).replace(".", ",") + " giây";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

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

// Báo ngay lúc ngồi trước camera, để người học chỉnh chỗ ngồi trước khi ghi.
function live(points) {
  const both = points[11][2] > 0.5 && points[12][2] > 0.5, hands = (points[33][2] > 0) + (points[54][2] > 0);
  $("live").textContent = !both ? "Chưa thấy đủ hai vai"
    : hands ? `Thấy ${hands} bàn tay` : "Đã thấy vai. Đưa tay lên để thử bám tay";
  const now = performance.now();
  recent = [...recent.filter((time) => now - time < 1000), now];
  $("speed").textContent = `${recent.length} hình/giây`;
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

function advice({ shoulders, center, handSeen, bodySeen }) {
  if (bodySeen < 0.8) return "Camera chưa thấy đủ hai vai. Hãy ngồi vào giữa khung hình.";
  if (center < 0.25 || center > 0.75) return "Bạn đang lệch về một bên nên tay dễ ra khỏi khung. Hãy ngồi vào giữa hơn.";
  if (shoulders > 0.5) return "Bạn đang ngồi quá gần. Hãy lùi ra một chút để tay lúc ký luôn nằm trong khung.";
  if (handSeen < 0.55) return "AI bị mất bàn tay đang ký khá nhiều. Hãy thêm ánh sáng, ký chậm hơn một chút và giữ tay trong khung.";
  return "";
}

function show(result) {
  latest = result;
  const tip = advice(result);
  $("tip").textContent = tip; $("tip").hidden = !tip; $("save").hidden = false;
  const rows = [["Trích điểm khớp mỗi khung hình", Math.round(result.landmarkMs) + " ms"],
    ["Số hình bám được trong lúc ghi", `${result.tracked} (${Math.round(result.tracked / SECONDS)} hình/giây)`],
    ["Bám tay chạy bằng", delegate === "GPU" ? "GPU" : "CPU"],
    ["Model chạy", Math.round(result.modelMs) + " ms"], ["Chờ sau khi ghi xong", seconds(result.waitMs)],
    ["Đoạn ký AI dùng", seconds((result.signedFrames * SECONDS * 1000) / result.frames)],
    ["Số khung hình thấy đủ hai vai", Math.round(result.bodySeen * 100) + "%"],
    ["Số khung hình thấy bàn tay đang ký", Math.round(result.handSeen * 100) + "%"]];
  $("result").replaceChildren(...rows.flatMap(([name, value]) => {
    const term = document.createElement("dt"), detail = document.createElement("dd");
    term.textContent = name; detail.textContent = value;
    return [term, detail];
  }));
  $("result").hidden = false;
  if (result.best) {
    const [first, ...others] = result.best, sure = first.probability >= 0.5;
    const text = ({ word, probability }) => `${word} (${Math.round(probability * 100)}%)`;
    $("answer").textContent = sure ? `AI nhận ra: ${text(first)}` : "AI chưa chắc bạn vừa ký từ nào";
    $("answer").hidden = false;
    const rest = (sure ? others : result.best).filter(({ probability }) => probability >= 0.01);
    $("words").replaceChildren(...rest.map((item) => {
      const line = document.createElement("li");
      line.textContent = "Có thể là " + text(item);
      return line;
    }));
    $("words").hidden = !rest.length;
  }
  $("status").textContent = "Xong. Bạn có thể ghi lại.";
  $("record").disabled = false;
}

function openWorker(wanted) {
  return new Promise((resolve, reject) => {
    const opened = worker = new Worker(new URL("worker.js", import.meta.url), { type: "module" });
    opened.onerror = () => reject(new Error("worker"));
    opened.onmessage = ({ data }) => {
      if (data.type === "progress") {
        $("progress").hidden = false; $("progress").value = data.received / data.total;
        $("status").textContent = `Đang tải AI: ${megabytes(data.received)} / ${megabytes(data.total)} (chỉ lần đầu)`;
      } else if (data.type === "ready") {
        $("progress").hidden = true; trained = data.model.trained; delegate = data.delegate; $("untrained").hidden = trained;
        $("list").hidden = !trained; $("labels").textContent = data.model.labels.join(", ");
        navigator.storage?.persist?.().catch(() => {});
        resolve(data);
      } else if (data.type === "points") {
        busy = false;
        if (stream) { sendFrame(); draw(data.points, data.bitmap); live(data.points); checkGpu(data.spent); }
        data.bitmap.close();
      } else if (data.type === "result") show(data);
      else if (data.type === "error") {
        busy = false;
        if (data.stage === "start") reject(new Error(data.message));
        else if (data.stage === "finish" || recording) {
          run += 1; recording = false; $("count").textContent = ""; $("record").disabled = false;
          $("status").textContent = "Lần này chưa xử lý được. Bạn ghi lại nhé.";
        }
      }
    };
    opened.postMessage({ type: "start", delegate: wanted });
  });
}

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

// GPU yếu có thể chậm hơn cả CPU: đo vài hình đầu, chậm quá thì chuyển sang CPU một lần.
function checkGpu(spent) {
  if (delegate !== "GPU" || forced === "GPU" || gpuTimes.length >= 12) return;
  gpuTimes.push(spent);
  if (gpuTimes.length < 12 || [...gpuTimes].sort((a, b) => a - b)[6] < 100) return;
  const current = ++run;
  worker.terminate(); recording = false; busy = true; $("count").textContent = ""; $("record").disabled = true;
  $("status").textContent = "GPU của máy hơi chậm, đang chuyển sang CPU…";
  ready = openWorker("CPU").catch((error) => { worker.terminate(); worker = null; ready = null; throw error; });
  ready.then(() => {
    busy = false;
    if (current !== run) return;
    $("record").disabled = false; $("status").textContent = "Đã chuyển sang CPU. Bạn có thể ghi hình.";
  }, () => { stopCamera(); $("status").textContent = "Không mở được AI. Hãy tải lại trang."; });
}

function loadAi() {
  const first = forced === "GPU" || forced === "CPU" ? forced : hasGpu() ? "GPU" : "CPU";
  ready ??= openWorker(first)
    .catch((error) => {
      if (first === "CPU") throw error;
      console.warn("Browser AI: GPU không dùng được, chuyển sang CPU.", error);
      worker.terminate(); busy = false;
      return openWorker("CPU");
    })
    .catch((error) => { worker?.terminate(); worker = null; ready = null; $("progress").hidden = true; throw error; });
  return ready;
}

function stopCamera() {
  const unfinished = Boolean(stream);
  run += 1; recording = false;
  stream?.getTracks().forEach((track) => track.stop());
  stream = null; camera.srcObject = null; $("count").textContent = $("live").textContent = $("speed").textContent = "";
  overlay.width = overlay.width; recent = [];
  if (unfinished) worker?.postMessage({ type: "cancel" });
  $("record").hidden = $("stop").hidden = true; $("record").disabled = false;
  $("start").hidden = $("start").disabled = false; $("start").textContent = "Bật camera";
}
$("start").hidden = false;

$("start").addEventListener("click", async () => {
  const current = ++run;
  $("start").disabled = true;
  try {
    $("status").textContent = "Đang mở AI…";
    const info = await loadAi();
    if (current !== run) return;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("camera");
    $("status").textContent = "Trình duyệt sẽ hỏi quyền dùng camera. Hãy chọn Cho phép.";
    const incoming = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 }, facingMode: "user" }, audio: false })
      .catch(() => { throw new Error("camera"); });
    if (current !== run || document.hidden) { incoming.getTracks().forEach((track) => track.stop()); $("start").disabled = false; return; }
    stream = incoming; camera.srcObject = stream; await camera.play();
    if (current !== run) return;
    $("stage").style.aspectRatio = `${camera.videoWidth} / ${camera.videoHeight}`;
    sentAt = -1; track(stream);
    $("start").hidden = true; $("record").hidden = $("stop").hidden = false;
    $("status").textContent = (info.downloaded ? `Đã tải ${megabytes(info.downloaded)} và lưu trên máy.` : "Đã mở AI từ file lưu trên máy, không phải tải lại.")
      + ` Mở mất ${seconds(info.loadMs + info.startMs)}. Ngồi thoải mái, thấy đầu và hai vai. Đưa tay lên để xem AI bám tay.`;
  } catch (error) {
    $("start").disabled = false;
    $("status").textContent = error.message === "camera"
      ? "Không mở được camera. Hãy cho phép dùng camera rồi thử lại."
      : "Không tải được AI. Hãy kiểm tra mạng rồi thử lại.";
    console.error("Browser AI:", error);
  }
});

$("record").addEventListener("click", async () => {
  const current = ++run;
  $("record").disabled = true; $("result").hidden = $("words").hidden = $("answer").hidden = $("tip").hidden = $("save").hidden = true;
  for (const number of [3, 2, 1]) {
    $("count").textContent = number; $("status").textContent = "Chuẩn bị…";
    await sleep(1000);
    if (current !== run) return;
  }
  $("count").textContent = ""; $("status").textContent = "Đang ghi hình, hãy ký ngay.";
  recording = true;
  await sleep(SECONDS * 1000);
  if (current !== run) return;
  recording = false;
  worker.postMessage({ type: "finish", stoppedAt: performance.timeOrigin + performance.now() });
  $("status").textContent = "Ghi xong, đang nhận diện…";
});
// Để tìm nguyên nhân khi AI sai: chỉ lưu tọa độ điểm khớp, không có hình.
$("saveButton").addEventListener("click", () => {
  const { points, best, frames, signedFrames, shoulders } = latest;
  const rounded = points.map((frame) => frame.map((point) => point.map((value) => Number(value.toFixed(4)))));
  const word = $("wanted").value.trim();
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([JSON.stringify({ word, best, frames, signedFrames, shoulders, points: rounded })], { type: "application/json" }));
  link.download = `diem-khop-${Date.now()}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
});
$("stop").addEventListener("click", () => { stopCamera(); $("status").textContent = "Đã tắt camera."; });
$("clear").addEventListener("click", async () => {
  stopCamera(); worker?.terminate(); worker = null; ready = null; busy = false;
  const { clearFiles } = await import("./store.js");
  await clearFiles();
  $("start").textContent = "Tải AI và bật camera";
  $("status").textContent = "Đã xóa. Lần bật sau sẽ tải lại.";
});
// Phím Space thay cho nút Tải AI/Bật camera và nút Ghi hình. Đang gõ chữ hoặc đang chọn nút khác thì giữ nguyên.
addEventListener("keydown", (event) => {
  if (event.code !== "Space" || event.ctrlKey || event.altKey || event.metaKey) return;
  const main = $("record").hidden ? $("start") : $("record");
  const control = event.target.closest?.("input, textarea, button, a, summary");
  if (control && control !== main) return;
  event.preventDefault();
  if (event.repeat || main.hidden || main.disabled) return;
  control?.blur(); // để lúc nhả phím trình duyệt không bấm nút thêm lần nữa
  main.click();
  $("stage").scrollIntoView({ block: "nearest" }); // đang xem kết quả ở dưới thì đưa khung camera trở lại
});
// Bấm chuột xong thì bỏ chọn nút, để Space sau đó là ghi hình chứ không lặp lại nút vừa bấm.
addEventListener("click", (event) => { if (event.detail) event.target.closest?.("button")?.blur(); });
addEventListener("pagehide", stopCamera);
document.addEventListener("visibilitychange", () => { if (document.hidden && stream) { stopCamera(); $("status").textContent = "Camera đã tắt vì bạn rời trang."; } });
