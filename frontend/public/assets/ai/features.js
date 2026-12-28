// Bản JS của normalize(), resample() và view_graph(bone=True) trong notebook 02_train.ipynb.
// Sửa một bên thì phải sửa bên kia rồi tạo lại tests/fixtures/browser-ai-features.json.
export const FRAMES = 64;
export const INPUT_SHAPE = [1, FRAMES, 27, 3];

// Đầu vào mỗi khung hình: 75 điểm [x, y, độ tin cậy] = thân 33, tay trái 21, tay phải 21.
// Model dùng 27 điểm: mũi, hai vai, hai khuỷu, hai cổ tay và 10 điểm mỗi bàn tay.
const HAND10 = [0, 4, 5, 8, 9, 12, 13, 16, 17, 20];
const NODES = [0, 11, 12, 13, 14, 15, 16, ...HAND10.map((i) => 33 + i), ...HAND10.map((i) => 54 + i)];
const EDGES = [[0, 1], [0, 2], [1, 3], [3, 5], [2, 4], [4, 6], [5, 7], [6, 17]];
for (const r of [7, 17]) {
  for (const i of [1, 2, 4, 6, 8]) EDGES.push([r, r + i]);
  for (const i of [2, 4, 6, 8]) EDGES.push([r + i, r + i + 1]);
}

const clip = (value) => Math.max(-8, Math.min(8, value));

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}

/** Tọa độ theo tâm vai và độ rộng vai, tính chung cho cả lần ký. */
function normalize(frames) {
  const seen = frames.filter((points) => points[11][2] > 0.3 && points[12][2] > 0.3);
  const reference = seen.length ? seen : frames;
  const center = [0, 1].map((axis) => median(reference.map((p) => (p[11][axis] + p[12][axis]) / 2)));
  const width = Math.max(
    median(reference.map((p) => Math.hypot(p[11][0] - p[12][0], p[11][1] - p[12][1]))),
    0.05,
  );
  return frames.map((points) => NODES.map((node) => {
    const [x, y, confidence] = points[node];
    return confidence > 0
      ? [clip((x - center[0]) / width), clip((y - center[1]) / width), confidence]
      : [0, 0, 0];
  }));
}

/** Nội suy theo thời gian; điểm mất ở một đầu thì lấy đầu còn lại, không trộn với số 0. */
function resample(clipFrames) {
  return Array.from({ length: FRAMES }, (_, i) => {
    const time = (i / (FRAMES - 1)) * (clipFrames.length - 1);
    const from = Math.floor(time), to = Math.min(from + 1, clipFrames.length - 1), rest = time - from;
    return NODES.map((_, node) => {
      const p = clipFrames[from][node], q = clipFrames[to][node];
      const wp = p[2] > 0 ? 1 - rest : 0, wq = q[2] > 0 ? rest : 0, total = wp + wq;
      if (total < 0.5) return [0, 0, 0];
      return p.map((value, axis) => (value * wp + q[axis] * wq) / total);
    });
  });
}

/** Mảng khung hình [75][x, y, độ tin cậy] -> Float32Array (64 × 27 × 3), vector xương. */
export function modelInput(frames) {
  if (!frames.length) throw new Error("no_frames");
  const joints = resample(normalize(frames));
  const output = new Float32Array(FRAMES * 27 * 3);
  joints.forEach((joint, t) => {
    joint.forEach((point, node) => output.set(point, (t * 27 + node) * 3));
    for (const [parent, child] of EDGES) {
      const both = joint[parent][2] > 0 && joint[child][2] > 0;
      const at = (t * 27 + child) * 3;
      output[at] = both ? joint[child][0] - joint[parent][0] : 0;
      output[at + 1] = both ? joint[child][1] - joint[parent][1] : 0;
    }
  });
  return output;
}
