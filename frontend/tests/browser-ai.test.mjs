import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { mainMotion, modelInput, trimStill } from "../public/assets/ai/features.js";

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
