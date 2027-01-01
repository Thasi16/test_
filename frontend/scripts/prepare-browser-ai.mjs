// Gom các file MediaPipe + ONNX Runtime mà trang nhận diện trong trình duyệt cần.
// Kết quả nằm trong public/assets/ai/vendor (Git bỏ qua, tạo lại mỗi lần build).
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const frontend = fileURLToPath(new URL("../", import.meta.url));
const ai = path.join(frontend, "public/assets/ai");
const vendor = path.join(ai, "vendor");
const HOLISTIC = {
  url: "https://storage.googleapis.com/mediapipe-models/holistic_landmarker/holistic_landmarker/float16/1/holistic_landmarker.task",
  sha256: "e2dab61191e2dcd0a15f943d8e3ed1dce13c82dfa597b9dd39f562975a50c3f8",
};
const sha256 = (data) => createHash("sha256").update(data).digest("hex");

async function holistic() {
  const target = path.join(vendor, "holistic_landmarker.task");
  const existing = await readFile(target).catch(() => null);
  if (existing && sha256(existing) === HOLISTIC.sha256) return existing;
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(HOLISTIC.url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = Buffer.from(await response.arrayBuffer());
      if (sha256(data) !== HOLISTIC.sha256) throw new Error("sai SHA-256");
      return data;
    } catch (error) {
      if (attempt === 3) throw new Error(`Không tải được MediaPipe Holistic: ${error.message}`);
      await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
    }
  }
}

await mkdir(vendor, { recursive: true });
const packages = path.join(frontend, "node_modules");
const files = {
  "vision_bundle.mjs": await readFile(path.join(packages, "@mediapipe/tasks-vision/vision_bundle.mjs")),
  "vision_wasm.js": await readFile(path.join(packages, "@mediapipe/tasks-vision/wasm/vision_wasm_module_internal.js")),
  "vision_wasm.wasm": await readFile(path.join(packages, "@mediapipe/tasks-vision/wasm/vision_wasm_module_internal.wasm")),
  "holistic_landmarker.task": await holistic(),
  "ort.mjs": await readFile(path.join(packages, "onnxruntime-web/dist/ort.wasm.min.mjs")),
  "ort-wasm-simd-threaded.mjs": await readFile(path.join(packages, "onnxruntime-web/dist/ort-wasm-simd-threaded.mjs")),
  "ort.wasm": await readFile(path.join(packages, "onnxruntime-web/dist/ort-wasm-simd-threaded.wasm")),
};
for (const [name, data] of Object.entries(files)) await writeFile(path.join(vendor, name), data);

// Những file nặng được lưu trên máy người học; đổi nội dung thì đổi khóa, chỉ file đó tải lại.
const { file: modelFile } = JSON.parse(await readFile(path.join(ai, "model/model.json"), "utf8"));
const heavy = {
  visionWasm: ["vendor/vision_wasm.wasm", files["vision_wasm.wasm"]],
  holistic: ["vendor/holistic_landmarker.task", files["holistic_landmarker.task"]],
  ortWasm: ["vendor/ort.wasm", files["ort.wasm"]],
  model: [`model/${modelFile}`, await readFile(path.join(ai, "model", modelFile))],
};
const manifest = Object.fromEntries(
  Object.entries(heavy).map(([key, [url, data]]) => [key, { url, bytes: data.length, sha256: sha256(data) }]),
);
await writeFile(path.join(vendor, "files.json"), JSON.stringify(manifest, null, 2) + "\n");
const total = Object.values(manifest).reduce((sum, item) => sum + item.bytes, 0);
console.log(`Browser AI: ${(total / 1e6).toFixed(1)} MB chưa nén trong ${Object.keys(manifest).length} file.`);
