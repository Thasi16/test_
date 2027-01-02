import { SECONDS, adviceFor, createTracker } from "./engine.js";
import { playReplay } from "./replay.js";
import { PASS, fingerNames, grade, prepare } from "./score.js";

const $ = (id) => document.getElementById(id);
// Thêm ?chay=cpu hoặc ?chay=gpu vào địa chỉ để ép cách chạy khi cần so sánh.
const forced = new URLSearchParams(location.search).get("chay")?.toUpperCase();
const camera = $("camera");
let latest = null, stream = null, run = 0, switchedAt = -1, recent = [];
const megabytes = (bytes) => (bytes / 1e6).toFixed(0) + " MB";
const seconds = (ms) => (ms / 1000).toFixed(1).replace(".", ",") + " giây";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

// Báo ngay lúc ngồi trước camera, để người học chỉnh chỗ ngồi trước khi ghi.
function live(points) {
  const both = points[11][2] > 0.5 && points[12][2] > 0.5, hands = (points[33][2] > 0) + (points[54][2] > 0);
  $("live").textContent = !both ? "Chưa thấy đủ hai vai"
    : hands ? `Thấy ${hands} bàn tay` : "Đã thấy vai. Đưa tay lên để thử bám tay";
  const now = performance.now();
  recent = [...recent.filter((time) => now - time < 1000), now];
  $("speed").textContent = `${recent.length} hình/giây`;
}

const TIPS = {
  body: "Camera chưa thấy đủ hai vai. Hãy ngồi vào giữa khung hình.",
  center: "Bạn đang lệch về một bên nên tay dễ ra khỏi khung. Hãy ngồi vào giữa hơn.",
  near: "Bạn đang ngồi quá gần. Hãy lùi ra một chút để tay lúc ký luôn nằm trong khung.",
  hand: "AI bị mất bàn tay đang ký khá nhiều. Hãy thêm ánh sáng, ký chậm hơn một chút và giữ tay trong khung.",
  "": "",
};

function show(result) {
  latest = result;
  const sign = chosen();
  if (sign) {
    loading ??= loadSign(sign.slug);
    loading.then((loaded) => { if (chosen() === sign && latest === result) showScore(loaded, result); }, () => {
      loading = null;
      $("problem").textContent = "Không tải được mẫu của từ này nên chưa chấm điểm. Hãy kiểm tra mạng rồi ký lại."; $("problem").hidden = false;
    });
  }
  const tip = TIPS[adviceFor(result)];
  $("tip").textContent = tip; $("tip").hidden = !tip; $("save").hidden = false;
  const rows = [["Trích điểm khớp mỗi khung hình", Math.round(result.landmarkMs) + " ms"],
    ["Số hình bám được trong lúc ghi", `${result.tracked} (${Math.round(result.tracked / SECONDS)} hình/giây)`],
    ["Bám tay chạy bằng", tracker.delegate],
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
  $("record").disabled = $("sign").disabled = false;
}

// --- Chấm điểm theo video mẫu ---
let samples = null, loading = null, graded = null, stopReplay = () => {};
const percent = (value) => value.toFixed(1).replace(".", ",") + "%";
const chosen = () => samples?.signs.find((sign) => sign.slug === $("sign").value);

async function loadSamples() {
  const response = await fetch(new URL("model/samples.json", import.meta.url), { cache: "no-cache" });
  if (!response.ok) throw new Error("download_failed");
  samples = await response.json();
  const sorted = [...samples.signs].sort((a, b) => a.word.localeCompare(b.word, "vi"));
  $("sign").append(...sorted.map((sign) => new Option(sign.word, sign.slug)));
}
// Mỗi từ một file, chỉ tải từ đang chọn.
async function loadSign(slug) {
  const response = await fetch(new URL(`model/samples/${slug}.json`, import.meta.url), { cache: "no-cache" });
  if (!response.ok) throw new Error("download_failed");
  return response.json();
}
loadSamples().catch((error) => {
  console.error("Browser AI:", error);
  $("sign").disabled = true; $("sign").options[0].textContent = "Không tải được danh sách từ, hãy tải lại trang";
});

function hideScore() {
  stopReplay();
  graded = null;
  $("score").hidden = $("problem").hidden = $("replay").hidden = true;
  $("replayButton").setAttribute("aria-expanded", "false"); $("replayButton").textContent = "Xem lại so sánh";
}

$("sign").addEventListener("change", () => {
  const sign = chosen(), video = $("sampleVideo");
  hideScore();
  loading = sign && loadSign(sign.slug);
  loading?.catch(() => {}); // lỗi được báo lúc chấm
  $("sample").hidden = !sign; $("pair").classList.toggle("scoring", Boolean(sign));
  if (sign) { video.src = sign.video; video.play().catch(() => {}); $("wanted").value = sign.word; }
  else { video.removeAttribute("src"); video.load(); $("wanted").value = ""; }
  $("sign").blur(); // để Space sau đó là ghi hình
});

function list(target, rows) {
  target.replaceChildren(...rows.flatMap(([name, value]) => {
    const term = document.createElement("dt"), detail = document.createElement("dd");
    term.textContent = name; detail.textContent = percent(value); detail.className = value < PASS ? "low" : "good";
    return [term, detail];
  }));
}

function showScore(sign, result) {
  const score = grade(sign, prepare(result.points), result.best?.[0]);
  if (score.problem) { $("problem").textContent = score.problem; $("problem").hidden = false; return; }
  graded = { ...score, sign };
  $("score").classList.toggle("passed", score.passed);
  $("total").textContent = percent(score.total);
  $("verdict").textContent = score.passed ? "✓ ĐẠT" : score.other ? "✕ CHƯA ĐẠT (giống từ khác)" : `✕ CHƯA ĐẠT (cần ≥ ${PASS}%)`;
  list($("parts"), [["Góc gập/mở bàn tay", score.hand], ["Vị trí tay so với vai/ngực", score.position]]);
  list($("fingers"), fingerNames().map((name, i) => [name, score.fingers[i]]));
  $("notes").replaceChildren(...score.notes.map((note) => {
    const line = document.createElement("li");
    line.textContent = note;
    return line;
  }));
  $("score").hidden = false;
}

$("replayButton").addEventListener("click", () => {
  const open = $("replay").hidden;
  $("replay").hidden = !open; $("replayButton").setAttribute("aria-expanded", String(open));
  $("replayButton").textContent = open ? "Đóng so sánh" : "Xem lại so sánh";
  stopReplay();
  if (open) stopReplay = playReplay($("replayCanvas"), graded, graded.sign.fps);
});
$("again").addEventListener("click", () => {
  ($("record").hidden ? $("start") : $("record")).click();
  $("stage").scrollIntoView({ block: "nearest" });
});

const tracker = createTracker({ camera, overlay: $("overlay"), forced, on: {
  progress(received, total) {
    $("progress").hidden = false; $("progress").value = received / total;
    $("status").textContent = `Đang tải AI: ${megabytes(received)} / ${megabytes(total)} (chỉ lần đầu)`;
  },
  points: live,
  result: show,
  error() {
    run += 1; $("count").textContent = ""; $("record").disabled = $("sign").disabled = false;
    $("status").textContent = "Lần này chưa xử lý được. Bạn ghi lại nhé.";
  },
  switching() {
    switchedAt = ++run; $("count").textContent = ""; $("record").disabled = true;
    $("status").textContent = "GPU của máy hơi chậm, đang chuyển sang CPU…";
  },
  switched() {
    if (switchedAt !== run) return;
    $("record").disabled = $("sign").disabled = false; $("status").textContent = "Đã chuyển sang CPU. Bạn có thể ghi hình.";
  },
  failed() { stopCamera(); $("status").textContent = "Không mở được AI. Hãy tải lại trang."; },
} });

async function loadAi() {
  try {
    const info = await tracker.load();
    $("untrained").hidden = info.model.trained; $("list").hidden = !info.model.trained;
    $("labels").textContent = info.model.labels.join(", ");
    return info;
  } finally { $("progress").hidden = true; }
}

function stopCamera() {
  run += 1;
  stream?.getTracks().forEach((track) => track.stop());
  stream = null; camera.srcObject = null; $("count").textContent = $("live").textContent = $("speed").textContent = "";
  recent = []; tracker.leave();
  $("record").hidden = $("stop").hidden = true; $("record").disabled = $("sign").disabled = false;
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
    tracker.watch(stream);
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
  hideScore();
  $("record").disabled = true; $("sign").disabled = true; $("result").hidden = $("words").hidden = $("answer").hidden = $("tip").hidden = $("save").hidden = true;
  for (const number of [3, 2, 1]) {
    $("count").textContent = number; $("status").textContent = "Chuẩn bị…";
    await sleep(1000);
    if (current !== run) return;
  }
  $("count").textContent = ""; $("status").textContent = "Đang ghi hình, hãy ký ngay.";
  tracker.begin();
  await sleep(SECONDS * 1000);
  if (current !== run) return;
  tracker.finish();
  $("status").textContent = chosen() ? "Ghi xong, đang chấm điểm…" : "Ghi xong, đang nhận diện…";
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
  stopCamera(); tracker.close();
  const { clearFiles } = await import("./store.js");
  await clearFiles();
  $("start").textContent = "Tải AI và bật camera";
  $("status").textContent = "Đã xóa. Lần bật sau sẽ tải lại.";
});
// Phím Space thay cho nút Tải AI/Bật camera và nút Ghi hình. Đang gõ chữ hoặc đang chọn nút khác thì giữ nguyên.
addEventListener("keydown", (event) => {
  if (event.code !== "Space" || event.ctrlKey || event.altKey || event.metaKey) return;
  const main = $("record").hidden ? $("start") : $("record");
  const control = event.target.closest?.("input, textarea, select, video, button, a, summary");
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
