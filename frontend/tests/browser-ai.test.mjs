import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { modelInput } from "../public/assets/ai/features.js";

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
