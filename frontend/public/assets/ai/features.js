// Bản JS của hàm features() và cách lấy 32 khung hình trong notebook 02_train.ipynb.
// Sửa một bên thì phải sửa bên kia rồi tạo lại tests/fixtures/browser-ai-features.json.
export const FRAMES = 32;
export const POINTS = 75; // thân 33, tay trái 21, tay phải 21; mỗi điểm [x, y, độ tin cậy]
const POSE = 25;
const HAND = 21;
const BODY_DIM = POSE * 3;
const HAND_DIM = HAND * 2 + 3;
const DIM = BODY_DIM + 2 * HAND_DIM;

const clip = (value) => Math.max(-8, Math.min(8, value));

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}

// np.rint làm tròn .5 về số chẵn, khác Math.round.
function rint(value) {
  const low = Math.floor(value);
  const rest = value - low;
  if (rest !== 0.5) return Math.round(value);
  return low % 2 ? low + 1 : low;
}

function frameFeatures(points, center, width) {
  const row = new Float64Array(DIM);
  for (let i = 0; i < POSE; i++) {
    const [x, y, confidence] = points[i];
    if (confidence > 0) {
      row[i * 2] = (x - center[0]) / width;
      row[i * 2 + 1] = (y - center[1]) / width;
    }
    row[POSE * 2 + i] = confidence;
  }
  [33, 54].forEach((start, side) => {
    const [wx, wy, present] = points[start];
    if (!(present > 0)) return;
    const offset = BODY_DIM + side * HAND_DIM;
    const size = Math.max(Math.hypot(points[start + 9][0] - wx, points[start + 9][1] - wy), 0.01);
    for (let i = 0; i < HAND; i++) {
      row[offset + i * 2] = (points[start + i][0] - wx) / size;
      row[offset + i * 2 + 1] = (points[start + i][1] - wy) / size;
    }
    row[offset + HAND * 2] = (wx - center[0]) / width;
    row[offset + HAND * 2 + 1] = (wy - center[1]) / width;
    row[offset + HAND * 2 + 2] = 1;
  });
  return row.map(clip);
}

/** Mảng khung hình [75][x, y, độ tin cậy] -> Float32Array (32 × 330) cho model. */
export function modelInput(frames) {
  if (!frames.length) throw new Error("no_frames");
  const seen = frames.filter((points) => points[11][2] > 0.3 && points[12][2] > 0.3);
  const reference = seen.length ? seen : frames;
  const center = [0, 1].map((axis) => median(reference.map((p) => (p[11][axis] + p[12][axis]) / 2)));
  const width = Math.max(
    median(reference.map((p) => Math.hypot(p[11][0] - p[12][0], p[11][1] - p[12][1]))),
    0.05,
  );
  const picked = Array.from({ length: FRAMES }, (_, i) =>
    frameFeatures(frames[rint((i / (FRAMES - 1)) * (frames.length - 1))], center, width),
  );
  const output = new Float32Array(FRAMES * DIM * 2);
  picked.forEach((row, t) => {
    const previous = picked[Math.max(0, t - 1)];
    output.set(row, t * DIM * 2);
    for (let i = 0; i < DIM; i++) {
      let velocity = row[i] - previous[i];
      if (i >= BODY_DIM) {
        // Tay vừa xuất hiện hoặc vừa mất thì không tính vận tốc giả.
        const flag = BODY_DIM + (i < BODY_DIM + HAND_DIM ? 1 : 2) * HAND_DIM - 1;
        if (!(row[flag] > 0 && previous[flag] > 0)) velocity = 0;
      }
      output[t * DIM * 2 + DIM + i] = velocity;
    }
  });
  return output;
}
