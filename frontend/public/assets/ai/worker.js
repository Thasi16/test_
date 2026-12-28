// Chạy MediaPipe Holistic và model ONNX ngoài luồng giao diện. Không gửi hình đi đâu.
import { HolisticLandmarker } from "./vendor/vision_bundle.mjs";
import * as ort from "./vendor/ort.mjs";
import { INPUT_SHAPE, bodyCenter, mainMotion, modelInput, shoulderWidth, signingHandSeen, trimStill } from "./features.js";
import { loadFiles } from "./store.js";

let landmarker, session, model, clock = 0, frames = [], times = [], queue = Promise.resolve();

// Tạo lại HolisticLandmarker lần hai làm MediaPipe dừng hẳn, nên dùng một bộ suốt phiên.
// Khung hình trống làm bộ theo dõi quên người ở lần ký trước, giống reset() lúc trích dữ liệu train.
function forgetPrevious() {
  const blank = new OffscreenCanvas(480, 480);
  blank.getContext("2d").fillRect(0, 0, 480, 480);
  for (let i = 0; i < 2; i++) landmarker.detectForVideo(blank, clock += 1000);
}

async function start() {
  const began = performance.now();
  const list = await fetch(new URL("model/model.json", import.meta.url), { cache: "no-cache" }).catch(() => null);
  const { buffers, fromDevice, downloaded } = await loadFiles((received, total) =>
    postMessage({ type: "progress", received, total }));
  if (!list?.ok) throw new Error("download_failed");
  model = await list.json();
  const loadedAt = performance.now();
  const fileset = {
    wasmLoaderPath: new URL("vendor/vision_wasm.js", import.meta.url).href,
    wasmBinaryPath: URL.createObjectURL(new Blob([buffers.visionWasm], { type: "application/wasm" })),
  };
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = new URL("vendor/", import.meta.url).href;
  ort.env.wasm.wasmBinary = buffers.ortWasm;
  session = await ort.InferenceSession.create(new Uint8Array(buffers.model), { executionProviders: ["wasm"] });
  landmarker = await HolisticLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetBuffer: new Uint8Array(buffers.holistic), delegate: "CPU" },
    runningMode: "VIDEO",
  });
  forgetPrevious(); // cũng làm nóng máy để khung hình đầu không bị chậm
  postMessage({ type: "ready", fromDevice, downloaded, model,
    loadMs: loadedAt - began, startMs: performance.now() - loadedAt });
}

const missing = (count) => Array.from({ length: count }, () => [0, 0, 0]);

function addFrame(bitmap, time) {
  const began = performance.now();
  const result = landmarker.detectForVideo(bitmap, clock + time);
  bitmap.close();
  const pose = result.poseLandmarks[0], left = result.leftHandLandmarks[0], right = result.rightHandLandmarks[0];
  const points = [
    ...(pose ? pose.map((p) => [p.x, p.y, p.visibility]) : missing(33)),
    ...(left ? left.map((p) => [p.x, p.y, 1]) : missing(21)),
    ...(right ? right.map((p) => [p.x, p.y, 1]) : missing(21)),
  ];
  frames.push(points);
  times.push(performance.now() - began);
  postMessage({ type: "points", points, done: frames.length });
}

async function classify(cut) {
  const input = new ort.Tensor("float32", modelInput(cut), INPUT_SHAPE);
  const output = (await session.run({ [session.inputNames[0]]: input }))[session.outputNames[0]].data;
  const top = Math.max(...output);
  const exp = Array.from(output, (value) => Math.exp(value - top));
  const sum = exp.reduce((a, b) => a + b, 0);
  return exp.map((value, index) => ({ index, probability: value / sum }))
    .sort((a, b) => b.probability - a.probability).slice(0, 5);
}

async function finish(stoppedAt) {
  const recorded = frames, spent = times;
  frames = []; times = [];
  if (!recorded.length) throw new Error("no_frames");
  const began = performance.now();
  // Hai cách cắt đoạn ký; lấy cách model chắc chắn hơn.
  const cuts = [trimStill(recorded), mainMotion(recorded)];
  if (cuts[0].length === cuts[1].length) cuts.pop();
  let signed, best = [];
  for (const cut of cuts) {
    const ranked = await classify(cut);
    if (!best.length || ranked[0].probability > best[0].probability) { best = ranked; signed = cut; }
  }
  const modelMs = performance.now() - began;
  spent.sort((a, b) => a - b);
  const rate = (test) => signed.filter(test).length / signed.length;
  postMessage({ type: "result", best: model.trained ? best.map((b) => ({ ...b, word: model.labels[b.index] })) : null,
    frames: recorded.length, signedFrames: signed.length, shoulders: shoulderWidth(signed), center: bodyCenter(signed), points: recorded, landmarkMs: spent[spent.length >> 1], modelMs, waitMs: performance.timeOrigin + performance.now() - stoppedAt,
    bodySeen: rate((p) => p[11][2] > 0.3 && p[12][2] > 0.3), handSeen: signingHandSeen(signed) });
  clock += 10000;
  forgetPrevious();
}

addEventListener("message", ({ data }) => {
  queue = queue.then(() => {
    if (data.type === "start") return start();
    if (data.type === "frame") return addFrame(data.bitmap, data.time);
    if (data.type === "finish") return finish(data.stoppedAt);
    if (data.type === "cancel") { frames = []; times = []; clock += 10000; return forgetPrevious(); }
  }).catch((error) => { frames = []; times = []; postMessage({ type: "error", stage: data.type, message: String(error?.message || error) }); });
});
