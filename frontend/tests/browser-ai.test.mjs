import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { addRestEnds, evenFrames, handSize, mainMotion, modelInput, restHiddenArm, shrinkNearHands, toSquare, trimStill } from "../public/assets/ai/features.js";
import { grade, mirror } from "../public/assets/ai/score.js";

test("tiền xử lý trong trình duyệt khớp với notebook train", async () => {
  const { cases } = JSON.parse(
    await readFile(new URL("./fixtures/browser-ai-features.json", import.meta.url), "utf8"),
  );
  for (const { frames, expected } of cases) {
    const actual = modelInput(frames);
    assert.equal(actual.length, expected.length);
    const worst = Math.max(...expected.map((value, i) => Math.abs(value - actual[i])));
    assert.ok(worst < 2e-3, `lệch tối đa ${worst} với clip ${frames.length} khung hình`);
  }
});

test("bỏ đoạn đứng yên trước và sau khi ký, giữ nguyên khi không có chuyển động", () => {
  const frame = (y) => Array.from({ length: 75 }, (_, i) => {
    if (i === 11) return [0.6, 0.4, 1];
    if (i === 12) return [0.4, 0.4, 1];
    return i === 16 || i >= 54 ? [0.45, y, 1] : [0.5, 0.5, i < 33 ? 1 : 0];
  });
  const still = (count) => Array.from({ length: count }, () => frame(0.9));
  const sign = Array.from({ length: 20 }, (_, i) => frame(0.9 - 0.4 * Math.sin((i / 19) * Math.PI)));
  const cut = trimStill([...still(20), ...sign, ...still(25)]);
  assert.ok(cut.length >= 18 && cut.length <= 28, `còn ${cut.length} khung hình`);
  assert.equal(Math.min(...cut.map((points) => points[54][1])), Math.min(...sign.map((points) => points[54][1])));
  assert.equal(trimStill(still(30)).length, 30);
  const main = mainMotion([...still(20), ...sign, ...still(25)]);
  assert.ok(main.length >= 18 && main.length <= 28, `còn ${main.length} khung hình`);
  assert.equal(mainMotion(still(30)).length, 30);
});

test("khung camera 16:9 đổi sang khung vuông không méo, điểm mất giữ nguyên là mất", () => {
  const [a, b, lost] = toSquare([[0.25, 0, 1], [0.25, 1, 1], [0, 0, 0]], 9 / 16);
  assert.deepEqual(a, [0.25, 0.21875, 1]);
  assert.deepEqual(b, [0.25, 0.78125, 1]);
  assert.deepEqual(lost, [0, 0, 0]);
});

test("khung hình không đều được lấy lại theo nhịp 15 hình/giây", () => {
  const samples = [0, 40, 130, 210, 260, 400].map((time) => ({ time, points: time }));
  assert.deepEqual(evenFrames(samples, 15), [0, 40, 130, 210, 260, 400, 400]);
  assert.deepEqual(evenFrames([], 15), []);
});

test("tay không ký nằm ngoài khung được đặt về vị trí buông xuống, tay ký giữ nguyên", () => {
  const frame = (left, right) => Array.from({ length: 75 }, (_, i) => {
    if (i === 11) return [0.6, 0.5, 1];
    if (i === 12) return [0.4, 0.5, 1];
    if (i >= 54) return right ? [0.4, 0.4, 1] : [0, 0, 0];
    if (i >= 33) return left ? [0.6, 0.4, 1] : [0, 0, 0];
    return [0.5, 0.6, 0.6];
  });
  const [fixed] = restHiddenArm(Array.from({ length: 10 }, () => frame(false, true)));
  assert.ok(Math.abs(fixed[15][0] - 0.64) < 1e-9 && Math.abs(fixed[15][1] - 0.81) < 1e-9);
  assert.deepEqual(fixed[16], [0.5, 0.6, 0.6]);
  const none = Array.from({ length: 10 }, () => frame(false, false));
  assert.equal(restHiddenArm(none), none);
});

test("bàn tay to do ngồi gần được thu về cỡ thường gặp, thêm tay buông ở hai đầu", () => {
  const frame = (size) => Array.from({ length: 75 }, (_, i) => {
    if (i === 11) return [0.6, 0.5, 1];
    if (i === 12) return [0.4, 0.5, 1];
    if (i >= 54) return [0.4, i === 63 ? 0.4 - size : 0.4, 1];
    return i >= 33 ? [0, 0, 0] : [0.5, 0.6, 1];
  });
  const near = Array.from({ length: 10 }, () => frame(0.1));
  assert.ok(Math.abs(handSize(near, 54) - 0.5) < 1e-9);
  assert.ok(Math.abs(handSize(shrinkNearHands(near), 54) - 0.25) < 1e-9);
  const [small] = shrinkNearHands(near);
  assert.ok(Math.abs(small[63][1] - 0.3) < 1e-9 && Math.abs(small[54][1] - 0.35) < 1e-9, "đầu ngón giữ nguyên, cổ tay lại gần");
  assert.ok(Math.abs(small[16][1] - 0.55) < 1e-9 && Math.abs(small[14][1] - 0.575) < 1e-9);
  const far = Array.from({ length: 10 }, () => frame(0.03));
  assert.equal(shrinkNearHands(far), far);
  const padded = addRestEnds(near);
  assert.equal(padded.length, 14);
  assert.ok(padded[0][16][1] > 0.8 && padded[0][16][0] < 0.4 && padded[0][15][0] > 0.6);
  assert.equal(padded[2], near[0]);
});

const model = new URL("../public/assets/ai/model/", import.meta.url);
const read = async (name) => JSON.parse(await readFile(new URL(name, model), "utf8"));
const index = (await read("samples.json")).signs;
const signs = await Promise.all(index.map(({ slug }) => read(`samples/${slug}.json`)));
const sample = (slug) => signs.find((sign) => sign.slug === slug);
const change = (frames, body, hand = body) => frames.map((frame) => ({
  body: frame.body.map((p, i) => p && (i >= 3 ? body(p) : p)),
  hands: frame.hands.map((points, side) => points && points.map((p, i) => hand(p, i, side, points))),
}));

test("mỗi clip mẫu tự chấm với chính nó được gần 100 điểm và đạt", () => {
  signs.forEach((sign, i) => assert.deepEqual([sign.slug, sign.word], [index[i].slug, index[i].word]));
  for (const sign of signs) {
    const result = grade(sign, sign.frames);
    assert.ok(result.passed && result.total > 99, `${sign.word}: ${result.total}`);
  }
});

test("chỉ đúng hướng lệch của tay, kể cả khi ký bằng tay ngược với mẫu", () => {
  const sign = sample("uong");
  const low = grade(sign, change(sign.frames, ([x, y]) => [x, y + 0.6]));
  assert.ok(!low.passed && low.position < 60 && low.hand > 95);
  assert.match(low.notes[0], /tay phải đang thấp hơn mẫu/);
  // x tăng là về phía tay trái của người ký vì hình không lật.
  const aside = change(sign.frames, ([x, y]) => [x + 0.5, y]);
  assert.match(grade(sign, aside).notes[0], /tay phải đang lệch sang trái/);
  const other = grade(sign, mirror(aside));
  assert.equal(other.mirrored, true);
  assert.match(other.notes[0], /tay trái đang lệch sang phải/);
});

test("chỉ ra ngón sai, tay thiếu, từ khác và không chấm khi mất dấu tay", () => {
  const sign = sample("bac");
  const curled = grade(sign, change(sign.frames, (p) => p, (p, i, side, points) =>
    (i === 7 ? points[5] : i === 8 ? [points[5][0], points[5][1] + 0.02] : p)));
  assert.ok(curled.fingers[1] < 85 && curled.fingers[2] > 95);
  assert.ok(curled.notes.some((note) => /ngón trỏ/.test(note)), curled.notes.join("\n"));

  const two = sample("ao-thun");
  const oneHand = two.frames.map(({ body, hands }) => ({
    body: body.map((p, i) => (i === 5 ? [0.7, 1.55] : p)), hands: [null, hands[1]],
  }));
  const missing = grade(two, oneHand);
  assert.ok(!missing.passed && missing.notes.some((note) => /cần cả hai tay/.test(note)));

  const heard = grade(sign, sign.frames, { word: "Bà nội", probability: 0.9 });
  assert.ok(!heard.passed && /giống từ “Bà nội”/.test(heard.notes[0]));
  assert.ok(grade(sign, sign.frames, { word: "Bà nội", probability: 0.3 }).passed);

  assert.match(grade(sign, sign.frames.map(({ body }) => ({ body, hands: [null, null] }))).problem, /không thấy rõ/);
  assert.match(grade(sign, []).problem, /hai vai/);
});

test("từ hai tay mà mất dấu một tay thì vẫn chấm theo tay còn lại và nói rõ", () => {
  const sign = sample("ao-thun");
  const half = sign.frames.map(({ body, hands }) => ({ body, hands: [null, hands[1]] }));
  const result = grade(sign, half);
  assert.ok(result.passed, JSON.stringify(result.notes));
  assert.ok(result.notes.some((note) => /không thấy rõ tay trái/.test(note)));
});

test("từ có thêm khung xương của người ký khác thì chấm theo mẫu gần nhất", () => {
  const many = signs.filter((sign) => sign.more);
  assert.ok(many.length);
  for (const sign of many) for (const frames of sign.more) {
    const result = grade(sign, frames);
    assert.ok(result.passed && result.total > 99, `${sign.word}: ${result.total}`);
    assert.equal(result.sample, frames);
  }
  const low = grade(many[0], change(many[0].frames, ([x, y]) => [x, y + 0.6]));
  assert.ok(!low.passed && low.sample.length);
});
