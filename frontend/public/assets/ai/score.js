// So lần ký của người học với clip mẫu: vị trí tay so với vai và hướng, độ gập từng ngón.
// Không dùng model nhận diện; chỉ cần điểm khớp nên chạy ngay trong trang.
import { restHiddenArm, shoulderWidth, shrinkNearHands } from "./features.js";

export const PASS = 85;
const TEXT = {
  vi: {
    fingers: ["Ngón cái", "Ngón trỏ", "Ngón giữa", "Ngón áp út", "Ngón út"],
    hands: ["tay trái", "tay phải"], and: " và ", signingHand: "bàn tay đang ký",
    vertical: (name, low) => `Sai vị trí: ${name} đang ${low ? "thấp" : "cao"} hơn mẫu. Hãy ${low ? "đưa cao lên" : "hạ thấp xuống"} một chút.`,
    sideways: (name, left) => `Sai vị trí: ${name} đang lệch sang ${left ? "trái" : "phải"}. Hãy đưa về phía ${left ? "phải" : "trái"} của bạn một chút.`,
    path: (name) => `Sai hướng chuyển động: đường đi của ${name} chưa giống mẫu.`,
    small: (name) => `Động tác của ${name} hơi nhỏ. Hãy đưa tay rộng hơn như trong mẫu.`,
    wide: (name) => `Động tác của ${name} hơi rộng. Hãy đưa tay gọn hơn như trong mẫu.`,
    off: (name) => `Vị trí ${name} chưa sát với mẫu ở một số đoạn. Hãy xem lại phần so sánh.`,
    straighten: (fingers, name) => `Hình bàn tay: ${fingers} của ${name} cần duỗi thẳng hơn.`,
    bend: (fingers, name) => `Hình bàn tay: ${fingers} của ${name} cần gập lại nhiều hơn.`,
    turn: (name) => `Hướng ${name} khác mẫu. Hãy xoay lòng bàn tay và cổ tay theo mẫu.`,
    point: (fingers, name) => `Hình bàn tay: ${fingers} của ${name} chưa đúng hướng như mẫu.`,
    noBody: "Camera chưa thấy đủ hai vai nên chưa chấm được. Hãy ngồi vào giữa khung hình rồi ký lại.",
    noHand: (which) => `Camera không thấy rõ ${which} nên lần này chưa chấm điểm. Hãy ký chậm hơn, thêm ánh sáng và giữ tay trong khung.`,
    partly: (which) => `Camera không thấy rõ ${which}, nên điểm ngón tay chỉ tính theo tay còn lại.`,
    other: (heard, word) => `AI thấy động tác của bạn giống từ “${heard}” hơn “${word}”.`,
    bothHands: (name) => `Từ này cần cả hai tay, nhưng AI không thấy ${name} đưa lên.`,
    good: "Động tác khớp với mẫu. Rất tốt!",
    mirrored: "Bạn ký bằng tay ngược với người trong mẫu. Điểm đã được tính theo tay của bạn.",
  },
  en: {
    fingers: ["Thumb", "Index finger", "Middle finger", "Ring finger", "Little finger"],
    hands: ["left hand", "right hand"], and: " and ", signingHand: "signing hand",
    vertical: (name, low) => `Location: your ${name} is ${low ? "lower" : "higher"} than in the sample. ${low ? "Raise" : "Lower"} it a little.`,
    sideways: (name, left) => `Location: your ${name} is too far to the ${left ? "left" : "right"}. Move it slightly to your ${left ? "right" : "left"}.`,
    path: (name) => `Movement: the path of your ${name} differs from the sample.`,
    small: (name) => `The movement of your ${name} is a little small. Make it wider, as in the sample.`,
    wide: (name) => `The movement of your ${name} is a little wide. Keep it tighter, as in the sample.`,
    off: (name) => `Your ${name} is not close enough to the sample in some parts. Check the comparison.`,
    straighten: (fingers, name) => `Handshape: straighten more on your ${name}: ${fingers}.`,
    bend: (fingers, name) => `Handshape: bend more on your ${name}: ${fingers}.`,
    turn: (name) => `Your ${name} faces a different way from the sample. Turn your palm and wrist to match.`,
    point: (fingers, name) => `Handshape: not pointing the same way as the sample on your ${name}: ${fingers}.`,
    noBody: "The camera could not see both shoulders, so there is no score. Sit in the middle of the frame and sign again.",
    noHand: (which) => `The camera could not see your ${which} clearly, so this attempt is not scored. Sign more slowly, add light and keep your hands in the frame.`,
    partly: (which) => `The camera could not see your ${which} clearly, so the finger score only counts the other hand.`,
    other: (heard, word) => `The AI found your movement closer to “${heard}” than “${word}”.`,
    bothHands: (name) => `This sign needs both hands, but the AI did not see your ${name} raised.`,
    good: "Your movement matches the sample. Well done!",
    mirrored: "You signed with the opposite hand to the person in the sample. The score was worked out for your hand.",
  },
};
export const fingerNames = (lang = "vi") => TEXT[lang].fingers;
const CHAINS = [1, 5, 9, 13, 17].map((base) => [0, base, base + 1, base + 2, base + 3]);
const PALM = [0, 5, 9, 13, 17];
const RAISED = 1.15; // tay thấp hơn vai quá 1,15 lần độ rộng vai thì coi như đang buông
const HAND_WEIGHT = 0.4, POSITION_WEIGHT = 0.6;
const LOST = 1.5; // khoảng cách coi như sai hẳn

const mean = (values) => values.reduce((sum, value) => sum + value, 0) / (values.length || 1);
const middle = (values) => [...values].sort((a, b) => a - b)[values.length >> 1];
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const weighted = (values, weights) => values.reduce((sum, value, i) => sum + value * weights[i], 0) / (weights.reduce((a, b) => a + b, 0) || 1);
const round = (value) => Number(value.toFixed(3));

/** Khung hình [75][x, y, tin cậy] -> { body, hands } theo tâm vai và độ rộng vai. Clip mẫu lưu đúng dạng này. */
export function prepare(raw) {
  const frames = shrinkNearHands(restHiddenArm(raw));
  const seen = frames.filter((p) => p[11][2] > 0.3 && p[12][2] > 0.3);
  if (!seen.length) return [];
  const width = Math.max(shoulderWidth(frames), 0.05);
  const center = [0, 1].map((axis) => middle(seen.map((p) => (p[11][axis] + p[12][axis]) / 2)));
  const place = (p) => [round((p[0] - center[0]) / width), round((p[1] - center[1]) / width)];
  return frames.map((points) => ({
    // mũi, vai trái, vai phải, khuỷu trái, khuỷu phải, cổ tay trái, cổ tay phải
    body: [0, 11, 12, 13, 14, 15, 16].map((i) => (points[i][2] > 0.3 ? place(points[i]) : null)),
    hands: [33, 54].map((start) => (points[start][2] > 0 ? points.slice(start, start + 21).map(place) : null)),
  }));
}

/** Lật trái phải, để chấm được cả người thuận tay khác với người trong mẫu. */
export function mirror(frames) {
  const flip = (p) => p && [-p[0], p[1]];
  return frames.map(({ body, hands }) => ({
    body: [0, 2, 1, 4, 3, 6, 5].map((i) => flip(body[i])),
    hands: [hands[1], hands[0]].map((hand) => hand && hand.map(flip)),
  }));
}

function describe(frames) {
  return frames.map(({ body, hands }) => hands.map((hand, side) => ({
    at: hand ? [0, 1].map((axis) => mean(PALM.map((i) => hand[i][axis]))) : body[5 + side],
    bones: hand && CHAINS.map((chain) => chain.slice(1).map((to, i) => {
      const from = hand[chain[i]], x = hand[to][0] - from[0], y = hand[to][1] - from[1], long = Math.hypot(x, y) || 1e-9;
      return [x / long, y / long];
    })),
    straight: hand && CHAINS.map((chain) => distance(hand[chain[1]], hand[chain[4]])
      / (distance(hand[chain[1]], hand[chain[2]]) + distance(hand[chain[2]], hand[chain[3]]) + distance(hand[chain[3]], hand[chain[4]]) || 1e-9)),
  })));
}

const raised = (hand) => Boolean(hand.at) && hand.at[1] < RAISED;
/** 1 - cosine trung bình của các đốt, cho từng ngón: 0 là giống hệt. */
const fingerGaps = (a, b) => a.bones.map((finger, f) =>
  1 - mean(finger.map((bone, i) => bone[0] * b.bones[f][i][0] + bone[1] * b.bones[f][i][1])));

/**
 * Ghép từng khung mẫu với khung giống nhất của người học, đúng thứ tự thời gian (DTW).
 * Phần thừa trước và sau khi ký của người học được bỏ qua; ký chậm tới 4 lần vẫn ghép được.
 */
function align(sample, learner, sides) {
  const cost = (a, b) => mean(sides.map((side) => {
    const p = a[side], q = b[side];
    const place = p.at && q.at ? distance(p.at, q.at) : 0.6;
    return place + 0.6 * (p.bones && q.bones ? mean(fingerGaps(p, q)) : 0.35);
  }));
  const extra = [0.05, 0, 0, 0.02, 0.04]; // phạt nhẹ khi đứng lại hoặc nhảy nhiều khung
  const total = [], back = [];
  sample.forEach((frame, i) => {
    total.push([]); back.push([]);
    learner.forEach((other, j) => {
      let best = i ? Infinity : 0, step = 0;
      if (i) extra.forEach((fine, jump) => {
        if (jump <= j && total[i - 1][j - jump] + fine < best) { best = total[i - 1][j - jump] + fine; step = jump; }
      });
      total[i].push(best + cost(frame, other)); back[i].push(step);
    });
  });
  const last = total.at(-1), path = [];
  let at = last.indexOf(Math.min(...last));
  for (let i = sample.length - 1; i >= 0; i--) { path.unshift([i, at]); at -= back[i][at]; }
  return path;
}

/** Tay nào ký trong mẫu, và đoạn mẫu từ lúc đưa tay lên tới lúc hạ tay. */
function signingPart(frames) {
  const need = Math.max(5, 0.12 * frames.length);
  const sides = [0, 1].filter((side) => frames.filter((f) => f[side].bones && raised(f[side])).length >= need);
  const busy = (frame) => sides.some((side) => raised(frame[side]));
  return { sides, from: frames.findIndex(busy), to: frames.findLastIndex(busy) + 1 };
}

function measure(sampleFrames, learnerFrames) {
  const whole = describe(sampleFrames), learner = describe(learnerFrames);
  const { sides, from, to } = signingPart(whole);
  const sample = whole.slice(from, to);
  const pairs = align(sample, learner, sides);
  const hands = sides.map((side) => {
    // Lúc đưa tay lên và hạ tay ai cũng khác nhau; đoạn tay ở gần vị trí cao nhất của mẫu mới quyết định đúng sai.
    const heights = sample.map((frame) => (frame[side].at ? RAISED - frame[side].at[1] : 0)), top = Math.max(...heights);
    const weight = ([a]) => Math.max(0.02, (RAISED - a.at[1]) / top) ** 2;
    const both = pairs.map(([i, j]) => [sample[i][side], learner[j][side]]);
    const placed = both.filter(([a, b]) => a.at && b.at), shaped = both.filter(([a, b]) => a.bones && b.bones);
    // Người học không đưa tay này lên khác với đưa lên mà camera không thấy.
    const used = placed.filter(([a, b]) => raised(a) && raised(b)).length >= 0.3 * pairs.length;
    const seen = shaped.length / Math.max(1, both.filter(([a]) => a.bones).length);
    // Hai tay chồng lên nhau thì MediaPipe hay mất một tay, nên từ hai tay chỉ cần thấy mỗi tay một phần.
    const clear = seen >= 0.5 || (sides.length > 1 && seen >= 0.3 && shaped.length >= 4);
    return {
      side, weights: placed.map(weight), placed, shaped, used, clear,
      position: placed.length >= 0.3 * pairs.length ? weighted(placed.map(([a, b]) => distance(a.at, b.at)), placed.map(weight)) : LOST,
      fingers: shaped.length ? TEXT.vi.fingers.map((_, f) => weighted(shaped.map(([a, b]) => fingerGaps(a, b)[f]), shaped.map(weight))) : TEXT.vi.fingers.map(() => LOST),
    };
  });
  const position = mean(hands.map((hand) => hand.position));
  // Tay đưa lên mà không thấy rõ thì không tính điểm ngón; cổ tay vẫn có vị trí nhờ khung xương thân.
  const judged = hands.filter((hand) => hand.clear || !hand.used), counted = judged.some((hand) => hand.clear) ? judged : hands;
  const fingers = TEXT.vi.fingers.map((_, f) => mean(counted.map((hand) => hand.fingers[f])));
  return { hands, position, fingers, hand: mean(fingers), pairs: pairs.map(([i, j]) => [i + from, j]) };
}

/** Khoảng cách thô, dùng khi canh ngưỡng. Người thuận tay khác được lật lại nếu khớp hơn hẳn. */
export function compare(sample, learner) {
  const flipped = mirror(learner), direct = measure(sample, learner), other = measure(sample, flipped);
  const gap = (result) => result.position + 0.6 * result.hand;
  return gap(other) < 0.7 * gap(direct) ? { ...other, mirrored: true, frames: flipped } : { ...direct, mirrored: false, frames: learner };
}

/** Lệch bằng đúng ngưỡng của từ thì được 85 điểm, lệch gấp đôi còn khoảng 63. */
const points = (gap, limit) => 100 * (PASS / 100) ** ((Math.max(0, gap) / limit) ** 1.5);

function positionNotes(hand, name, mirrored, text) {
  const notes = [], way = (axis) => hand.placed.map(([a, b]) => b.at[axis] - a.at[axis]);
  const across = weighted(way(0), hand.weights), down = weighted(way(1), hand.weights);
  if (Math.abs(down) > 0.13 && Math.abs(down) >= Math.abs(across)) {
    notes.push(text.vertical(name, down > 0));
  } else if (Math.abs(across) > 0.13) {
    // Hình gốc không lật: x tăng là về phía tay trái của người ký; đã lật để so thì ngược lại.
    const left = across > 0 !== mirrored;
    notes.push(text.sideways(name, left));
  }
  const path = (which) => {
    const at = hand.placed.map((pair) => pair[which].at), center = [0, 1].map((axis) => mean(at.map((p) => p[axis])));
    return at.map((p) => [p[0] - center[0], p[1] - center[1]]);
  };
  const a = path(0), b = path(1), size = (p) => Math.sqrt(mean(p.map(([x, y]) => x * x + y * y)));
  if (size(a) > 0.12) {
    const same = mean(a.map((p, i) => p[0] * b[i][0] + p[1] * b[i][1])) / (size(a) * size(b) || 1e-9);
    if (same < 0.6) notes.push(text.path(name));
    else if (size(b) < 0.6 * size(a)) notes.push(text.small(name));
    else if (size(b) > 1.6 * size(a)) notes.push(text.wide(name));
  }
  if (!notes.length) notes.push(text.off(name));
  return notes;
}

function fingerNotes(hand, name, limit, text) {
  const low = text.fingers.map((finger, f) => ({ finger: finger.toLowerCase(), f, score: points(hand.fingers[f], limit) }))
    .filter(({ score }) => score < PASS).sort((a, b) => a.score - b.score);
  const straighter = [], bent = [];
  for (const { finger, f } of low) {
    const change = mean(hand.shaped.map(([a, b]) => b.straight[f] - a.straight[f]));
    if (change < -0.12) straighter.push(finger); else if (change > 0.12) bent.push(finger);
  }
  const notes = [];
  if (straighter.length) notes.push(text.straighten(straighter.join(", "), name));
  if (bent.length) notes.push(text.bend(bent.join(", "), name));
  if (!notes.length && low.length) {
    notes.push(low.length >= 4 ? text.turn(name) : text.point(low.map(({ finger }) => finger).join(", "), name));
  }
  return notes;
}

/**
 * sign = { word, limits: { position, hand }, frames, more? } trong model/samples/<slug>.json; learner = kết quả prepare().
 * more: khung xương của người ký khác cùng từ. Mỗi người ký hơi khác nhau nên lấy mẫu cho điểm cao nhất.
 * lang = "vi" hoặc "en", ngôn ngữ của nhận xét.
 * heard = từ model nhận diện đoán ({ word, probability }), dùng để không cho đạt khi ký ra từ khác.
 */
export function grade(sign, learner, heard = null, lang = "vi") {
  const all = [sign.frames, ...(sign.more ?? [])].map((frames) => gradeAgainst({ ...sign, frames }, learner, heard, lang));
  const scored = all.filter((result) => !result.problem);
  return scored.length ? scored.reduce((best, result) => (result.total > best.total ? result : best)) : all[0];
}

function gradeAgainst(sign, learner, heard, lang) {
  const text = TEXT[lang];
  if (!learner.length) return { problem: text.noBody };
  const result = compare(sign.frames, learner), { hands, mirrored } = result;
  // Lật rồi thì tên tay cũng phải đổi lại cho đúng tay của người học.
  const nameOf = (hand) => text.hands[mirrored ? 1 - hand.side : hand.side];
  const hidden = hands.filter((hand) => hand.used && !hand.clear);
  if (!hands.some((hand) => hand.used && hand.clear)) {
    const which = hidden.length ? hidden.map(nameOf).join(text.and) : text.signingHand;
    return { problem: text.noHand(which) };
  }
  const position = points(result.position, sign.limits.position);
  const fingers = result.fingers.map((gap) => points(gap, sign.limits.hand));
  const hand = points(result.hand, sign.limits.hand);
  const total = HAND_WEIGHT * hand + POSITION_WEIGHT * position;
  const other = heard && heard.probability >= 0.5 && heard.word.normalize("NFC") !== sign.word.normalize("NFC") ? heard.word : null;
  const notes = [];
  if (other) notes.push(text.other(other, sign.word));
  for (const one of hands) {
    const name = nameOf(one);
    if (!one.used) { notes.push(text.bothHands(name)); continue; }
    if (points(one.position, sign.limits.position) < PASS) notes.push(...positionNotes(one, name, mirrored, text));
    if (one.clear) notes.push(...fingerNotes(one, name, sign.limits.hand, text));
  }
  const passed = Math.round(total * 10) / 10 >= PASS && !other;
  if (passed && !notes.length) notes.push(text.good);
  if (hidden.length) notes.push(text.partly(hidden.map(nameOf).join(text.and)));
  if (mirrored) notes.push(text.mirrored);
  return { total, passed, other, position, hand, fingers, notes: notes.slice(0, 5), pairs: result.pairs, sample: sign.frames, frames: result.frames, mirrored };
}
