const $ = (id) => document.getElementById(id);
const FPS = 15, COUNT = 60, SIZE = 480;
const camera = $("camera"), overlay = $("overlay"), pen = overlay.getContext("2d");
let worker = null, ready = null, latest = null, stream = null, run = 0, trained = false;
const megabytes = (bytes) => (bytes / 1e6).toFixed(0) + " MB";
const seconds = (ms) => (ms / 1000).toFixed(1).replace(".", ",") + " giây";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

function draw(points) {
  overlay.width = overlay.height = SIZE;
  points.forEach(([x, y, seen], index) => {
    if (seen < 0.5 || (index > 24 && index < 33)) return;
    pen.fillStyle = index < 33 ? "#8fe3cb" : index < 54 ? "#ffc857" : "#ff8a70";
    pen.beginPath(); pen.arc(x * SIZE, y * SIZE, index < 33 ? 4 : 3, 0, 7); pen.fill();
  });
}

function advice({ shoulders, center, handSeen, bodySeen }) {
  if (bodySeen < 0.8) return "Camera chưa thấy đủ hai vai. Hãy ngồi vào giữa khung nét đứt.";
  if (center < 0.35 || center > 0.65) return "Bạn đang lệch về một bên nên tay dễ ra khỏi khung. Hãy ngồi vào giữa khung nét đứt.";
  if (shoulders > 0.45) return "Bạn đang ngồi quá gần. Hãy lùi ra một chút để tay lúc ký luôn nằm trong khung.";
  if (handSeen < 0.55) return "AI bị mất bàn tay đang ký khá nhiều. Hãy thêm ánh sáng, ký chậm hơn một chút và giữ tay trong khung.";
  return "";
}

function show(result) {
  latest = result;
  const tip = advice(result);
  $("tip").textContent = tip; $("tip").hidden = !tip; $("save").hidden = false;
  const rows = [["Trích điểm khớp mỗi khung hình", Math.round(result.landmarkMs) + " ms"],
    ["Model chạy", Math.round(result.modelMs) + " ms"], ["Chờ sau khi ghi xong", seconds(result.waitMs)],
    ["Đoạn ký AI dùng", seconds((result.signedFrames * 1000) / FPS)],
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

function loadAi() {
  if (ready) return ready;
  ready = new Promise((resolve, reject) => {
    worker = new Worker(new URL("worker.js", import.meta.url), { type: "module" });
    worker.onerror = () => reject(new Error("worker"));
    worker.onmessage = ({ data }) => {
      if (data.type === "progress") {
        $("progress").hidden = false; $("progress").value = data.received / data.total;
        $("status").textContent = `Đang tải AI: ${megabytes(data.received)} / ${megabytes(data.total)} (chỉ lần đầu)`;
      } else if (data.type === "ready") {
        $("progress").hidden = true; trained = data.model.trained; $("untrained").hidden = trained;
        $("list").hidden = !trained; $("labels").textContent = data.model.labels.join(", ");
        navigator.storage?.persist?.().catch(() => {});
        resolve(data);
      } else if (data.type === "points") {
        draw(data.points);
        if (data.done >= COUNT) $("status").textContent = "Đang nhận diện…";
      } else if (data.type === "result") show(data);
      else if (data.type === "error") {
        if (data.stage === "start") reject(new Error(data.message));
        else { run += 1; $("count").textContent = ""; $("record").disabled = false; $("status").textContent = "Lần này chưa xử lý được. Bạn ghi lại nhé."; }
      }
    };
    worker.postMessage({ type: "start" });
  }).catch((error) => { worker?.terminate(); worker = null; ready = null; $("progress").hidden = true; throw error; });
  return ready;
}

function stopCamera() {
  const recording = $("record").disabled;
  run += 1;
  stream?.getTracks().forEach((track) => track.stop());
  stream = null; camera.srcObject = null; $("count").textContent = "";
  if (recording) worker?.postMessage({ type: "cancel" });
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
    const incoming = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: "user" }, audio: false })
      .catch(() => { throw new Error("camera"); });
    if (current !== run || document.hidden) { incoming.getTracks().forEach((track) => track.stop()); $("start").disabled = false; return; }
    stream = incoming; camera.srcObject = stream; await camera.play();
    $("start").hidden = true; $("record").hidden = $("stop").hidden = false;
    $("status").textContent = (info.downloaded ? `Đã tải ${megabytes(info.downloaded)} và lưu trên máy.` : "Đã mở AI từ file lưu trên máy, không phải tải lại.")
      + ` Mở mất ${seconds(info.loadMs + info.startMs)}. Ngồi vào giữa khung nét đứt, thấy đầu, hai vai và hai tay lúc ký.`;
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
  try {
    // Cắt vuông giữa hình và không lật, vì tay trái/phải phải đúng như lúc train.
    const side = Math.min(camera.videoWidth, camera.videoHeight);
    const began = performance.now();
    for (let i = 0; i < COUNT; i++) {
      await sleep(began + (i * 1000) / FPS - performance.now());
      if (current !== run) return;
      const bitmap = await createImageBitmap(camera, (camera.videoWidth - side) / 2, (camera.videoHeight - side) / 2, side, side,
        { resizeWidth: SIZE, resizeHeight: SIZE });
      if (current !== run) return bitmap.close();
      worker.postMessage({ type: "frame", bitmap, time: Math.round(((i + 1) * 1000) / FPS) }, [bitmap]);
    }
    worker.postMessage({ type: "finish", stoppedAt: performance.timeOrigin + performance.now() });
    $("status").textContent = "Ghi xong, đang xử lý…";
  } catch {
    if (current !== run) return;
    worker.postMessage({ type: "cancel" });
    $("record").disabled = false; $("status").textContent = "Lần này chưa ghi được. Bạn thử lại nhé.";
  }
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
  stopCamera(); worker?.terminate(); worker = null; ready = null;
  const { clearFiles } = await import("./store.js");
  await clearFiles();
  $("start").textContent = "Tải AI và bật camera";
  $("status").textContent = "Đã xóa. Lần bật sau sẽ tải lại.";
});
addEventListener("pagehide", stopCamera);
document.addEventListener("visibilitychange", () => { if (document.hidden && stream) { stopCamera(); $("status").textContent = "Camera đã tắt vì bạn rời trang."; } });
