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

/** Độ rộng vai so với khung hình (0..1), dùng để biết người học đứng gần hay xa. */
export function shoulderWidth(frames) {
  const seen = frames.filter((p) => p[11][2] > 0.3 && p[12][2] > 0.3);
  return seen.length ? median(seen.map((p) => Math.hypot(p[11][0] - p[12][0], p[11][1] - p[12][1]))) : 0;
}

/**
 * Bỏ đoạn đứng yên trước và sau khi ký. Clip VSL400 được cắt sát: tay bắt đầu chuyển động ở khoảng 11%
 * và dừng ở khoảng 92% clip, nên giữ lại một khoảng đệm tương tự.
 */
export function trimStill(frames) {
  const width = Math.max(shoulderWidth(frames), 0.05);
  const speed = new Array(frames.length).fill(0);
  for (const [hand, wrist] of [[33, 15], [54, 16]]) {
    const at = frames.map((p) => (p[hand][2] > 0 ? p[hand] : p[wrist][2] > 0.5 ? p[wrist] : null));
    for (let t = 1; t < at.length - 1; t++) {
      if (at[t - 1] && at[t + 1]) {
        const step = Math.hypot(at[t + 1][0] - at[t - 1][0], at[t + 1][1] - at[t - 1][1]) / 2 / width;
        speed[t] = Math.max(speed[t], step);
      }
    }
  }
  const limit = Math.max(0.06, 0.1 * Math.max(...speed));
  const first = speed.findIndex((value) => value > limit);
  if (first < 0) return frames;
  const last = speed.findLastIndex((value) => value > limit);
  const margin = Math.max(2, Math.round((last - first) * 0.12));
  const cut = frames.slice(Math.max(0, first - margin), last + margin + 1);
  return cut.length >= 8 ? cut : frames;
}

/** Tỷ lệ khung hình thấy bàn tay đang ký (tay di chuyển nhiều hơn), không để tay đứng yên che mất lỗi. */
export function signingHandSeen(frames) {
  const travel = (wrist) => frames.reduce((sum, p, t) => (t
    ? sum + Math.hypot(p[wrist][0] - frames[t - 1][wrist][0], p[wrist][1] - frames[t - 1][wrist][1]) : 0), 0);
  const hand = travel(15) > travel(16) ? 33 : 54;
  return frames.filter((p) => p[hand][2] > 0).length / frames.length;
}

/** Vị trí ngang của người trong khung (0..1), theo giữa hai vai. */
export function bodyCenter(frames) {
  const seen = frames.filter((p) => p[11][2] > 0.3 && p[12][2] > 0.3);
  return seen.length ? median(seen.map((p) => (p[11][0] + p[12][0]) / 2)) : 0.5;
}

/**
 * Cách cắt thứ hai: chỉ theo cổ tay của khung xương thân và chỉ giữ đợt chuyển động lớn nhất,
 * nên không bị kéo dài bởi rung nhẹ trước hoặc sau khi ký.
 */
export function mainMotion(frames) {
  const width = Math.max(shoulderWidth(frames), 0.05), count = frames.length;
  const speed = new Array(count).fill(0);
  for (const wrist of [15, 16]) {
    const smooth = frames.map((_, t) => {
      const near = frames.slice(Math.max(0, t - 1), t + 2).map((p) => p[wrist]).filter((p) => p[2] > 0.5);
      return near.length && [0, 1].map((axis) => near.reduce((sum, p) => sum + p[axis], 0) / near.length);
    });
    for (let t = 1; t < count - 1; t++) {
      const a = smooth[t - 1], b = smooth[t + 1];
      if (a && b) speed[t] = Math.max(speed[t], Math.hypot(b[0] - a[0], b[1] - a[1]) / 2 / width);
    }
  }
  const limit = Math.max(0.05, 0.12 * Math.max(...speed));
  const runs = [];
  speed.forEach((value, t) => {
    if (value <= limit) return;
    const last = runs.at(-1);
    if (last && t - last.to <= 10) { last.to = t; last.energy += value; }
    else runs.push({ from: t, to: t, energy: value });
  });
  if (!runs.length) return frames;
  const strongest = Math.max(...runs.map((run) => run.energy));
  const kept = runs.filter((run) => run.energy >= 0.35 * strongest);
  const from = kept[0].from, to = kept.at(-1).to;
  const margin = Math.max(2, Math.round((to - from) * 0.12));
  const cut = frames.slice(Math.max(0, from - margin), to + margin + 1);
  return cut.length >= 8 ? cut : frames;
}

/**
 * Đổi tọa độ của khung camera chữ nhật sang khung vuông như clip VSL400, không cắt bớt và không làm méo.
 * ratio = chiều cao / chiều rộng của khung camera.
 */
export function toSquare(points, ratio) {
  const wide = ratio <= 1, scale = wide ? ratio : 1 / ratio, pad = (1 - scale) / 2;
  return points.map(([x, y, confidence]) => (confidence > 0
    ? (wide ? [x, y * scale + pad, confidence] : [x * scale + pad, y, confidence])
    : [0, 0, 0]));
}

/** Lấy lại đúng nhịp đều fps từ các khung hình có thời điểm (ms) không đều, theo khung gần nhất. */
export function evenFrames(samples, fps) {
  if (!samples.length) return [];
  const first = samples[0].time, count = Math.floor(((samples.at(-1).time - first) * fps) / 1000) + 1;
  let at = 0;
  return Array.from({ length: count }, (_, i) => {
    const time = first + (i * 1000) / fps;
    while (at + 1 < samples.length && Math.abs(samples[at + 1].time - time) <= Math.abs(samples[at].time - time)) at++;
    return samples[at].points;
  });
}

/**
 * Ngồi gần thì tay không ký nằm dưới mép khung và MediaPipe đoán bừa cổ tay ở trước ngực.
 * Tay nào gần như không thấy bàn tay thì đặt cổ tay về vị trí buông xuống, như trong clip VSL400.
 */
export function restHiddenArm(frames) {
  const seen = frames.filter((p) => p[11][2] > 0.3 && p[12][2] > 0.3);
  if (!seen.length) return frames;
  const width = Math.max(shoulderWidth(frames), 0.05);
  const middle = [0, 1].map((axis) => median(seen.map((p) => (p[11][axis] + p[12][axis]) / 2)));
  const hidden = [[33, 15, 1], [54, 16, -1]]
    .filter(([hand]) => frames.filter((p) => p[hand][2] > 0).length < 0.15 * frames.length);
  // Không thấy cả hai tay thì để nguyên, trang sẽ nhắc người học.
  if (hidden.length !== 1) return frames;
  const [[hand, wrist, side]] = hidden;
  return frames.map((points) => {
    if (points[hand][2] > 0) return points;
    const next = [...points];
    next[wrist] = [middle[0] + side * 0.7 * width, middle[1] + 1.55 * width, 0.99];
    return next;
  });
}

const TYPICAL_HAND = 0.25; // cỡ lòng bàn tay so với độ rộng vai, trung vị trên các clip mẫu VSL400

/** Cỡ lòng bàn tay so với độ rộng vai, 0 nếu không thấy bàn tay. */
export function handSize(frames, hand) {
  const palms = frames.filter((p) => p[hand][2] > 0).map((p) => Math.max(...[[0, 5], [0, 9], [0, 17], [5, 17]]
    .map(([a, b]) => Math.hypot(p[hand + a][0] - p[hand + b][0], p[hand + a][1] - p[hand + b][1]))));
  return palms.length ? median(palms) / Math.max(shoulderWidth(frames), 0.05) : 0;
}

/**
 * Ngồi gần webcam thì bàn tay đưa ra trước trông to hơn hẳn so với clip quay từ xa.
 * Thu bàn tay về cỡ thường gặp quanh đầu ngón xa cổ tay nhất, vì đầu ngón mới là chỗ chạm mặt, chạm người;
 * cổ tay đi theo trọn vẹn, khuỷu đi theo một nửa.
 */
export function shrinkNearHands(frames) {
  const size = Math.max(handSize(frames, 33), handSize(frames, 54));
  if (size <= TYPICAL_HAND) return frames;
  const scale = TYPICAL_HAND / size;
  return frames.map((points) => {
    const next = [...points];
    for (const [hand, wrist, elbow] of [[33, 15, 13], [54, 16, 14]]) {
      const root = points[hand];
      if (!root[2]) continue;
      const reach = (p) => Math.hypot(p[0] - root[0], p[1] - root[1]);
      const tip = [5, 8, 9, 12, 16, 20].map((i) => points[hand + i]).reduce((far, p) => (reach(p) > reach(far) ? p : far));
      const shift = [0, 1].map((axis) => (tip[axis] - root[axis]) * (1 - scale));
      const move = (p, part) => [p[0] + shift[0] * part, p[1] + shift[1] * part, p[2]];
      for (let i = hand; i < hand + 21; i++) {
        next[i] = [0, 1].map((axis) => tip[axis] + (points[i][axis] - tip[axis]) * scale).concat(points[i][2]);
      }
      next[wrist] = move(points[wrist], 1);
      next[elbow] = move(points[elbow], 0.5);
    }
    return next;
  });
}

/**
 * Clip VSL400 bắt đầu và kết thúc với hai tay buông xuống. Ngồi gần thì đoạn đó nằm ngoài khung,
 * nên thêm vài khung hình tay buông ở hai đầu.
 */
export function addRestEnds(frames, count = 2) {
  const seen = frames.filter((p) => p[11][2] > 0.3 && p[12][2] > 0.3);
  if (!seen.length) return frames;
  const width = Math.max(shoulderWidth(frames), 0.05);
  const [x, y] = [0, 1].map((axis) => median(seen.map((p) => (p[11][axis] + p[12][axis]) / 2)));
  const rest = (points) => points.map((point, i) => {
    if (i >= 33) return [0, 0, 0];
    const side = i % 2 ? 1 : -1;
    if (i === 13 || i === 14) return [x + side * 0.68 * width, y + 0.88 * width, 0.99];
    if (i === 15 || i === 16) return [x + side * 0.7 * width, y + 1.55 * width, 0.99];
    return point;
  });
  return [...Array(count).fill(rest(frames[0])), ...frames, ...Array(count).fill(rest(frames.at(-1)))];
}
