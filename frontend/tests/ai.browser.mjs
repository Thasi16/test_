// Trang luyện tập với AI thật trong trình duyệt và camera giả lập từ một file .y4m.
// AI_TEST_URL: web đã build và một phiên đăng nhập thử. AI_TEST_CAMERA: đường dẫn file .y4m có một người đang ký.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const base = process.env.AI_TEST_URL || "http://127.0.0.1:3000";
const camera = process.env.AI_TEST_CAMERA;
assert.ok(camera, "Set AI_TEST_CAMERA to a .y4m file");

async function run(lang) {
  const browser = await chromium.launch({
    channel: "chrome",
    args: ["--no-sandbox", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-video-capture=${camera}`],
  });
  try {
    const context = await browser.newContext({ viewport: { width: lang === "vi" ? 390 : 1440, height: 1000 }, permissions: ["camera"] });
    await context.addInitScript(() => localStorage.setItem("signhearing_onboarding_v1", "skipped"));
    const page = await context.newPage();
    const sent = [], errors = [], saved = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => { if (/Content.Security.Policy|Browser AI/i.test(message.text())) errors.push(message.text()); });
    context.on("request", (request) => {
      const url = new URL(request.url());
      // Chỉ điểm số được gửi về tài khoản, đúng các trường dưới đây.
      if (request.method() === "POST" && url.pathname === "/api/learning/events" && request.postDataJSON().type === "practice") {
        const { type, id, event_id, ai, ...rest } = request.postDataJSON();
        assert.deepEqual(rest, {}); assert.ok(type && id && event_id);
        assert.deepEqual(Object.keys(ai).sort(), ["hand", "other", "passed", "position", "total"]);
        saved.push(id);
        return;
      }
      if (request.method() !== "GET" || (url.protocol.startsWith("http") && url.origin !== new URL(base).origin)) sent.push(`${request.method()} ${url.href}`);
    });
    const open = async (slug) => {
      await page.goto(`${base}/app/practice/${slug}?lang=${lang}`);
      await page.locator(".is-auth-ready").waitFor();
      if (await page.locator("dialog.sh-tour[open]").count()) await page.keyboard.press("Escape");
      sent.length = 0; // các yêu cầu lúc mở trang không thuộc phần camera
    };
    const record = page.locator("[data-ai-record]"), result = page.locator("[data-ai-result]");
    const ready = () => page.waitForFunction(() => !document.querySelector("[data-ai-record]").disabled, null, { timeout: 60000 });
    const wide = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

    // Từ có mẫu chấm điểm: dùng phím Space từ đầu tới cuối.
    await open("thuc-day");
    assert.equal(await record.isDisabled(), true);
    await page.keyboard.press("Space");
    await page.locator("[data-camera]:visible").waitFor();
    await ready();
    await page.locator("[data-ai-overlay]:visible").waitFor({ timeout: 20000 });
    await page.waitForFunction(() => /\d+ (hình\/giây|frames\/s) \((GPU|CPU)\)/.test(document.querySelector("[data-ai-live]").textContent));
    assert.deepEqual(await page.evaluate(() => document.getAnimations().filter((one) => one.effect.getTiming().iterations === Infinity).length), 0, "nothing else may animate while the AI tracks");
    await page.keyboard.press("Space");
    await page.locator("[data-ai-countdown]:visible").waitFor();
    await page.locator("[data-ai-recording]:visible").waitFor({ timeout: 6000 });
    await result.waitFor({ timeout: 40000 });
    console.log(lang, "|", (await result.innerText()).replace(/\n/g, " "));
    assert.match(await page.locator("[data-ai-answer]").innerText(), /\S/);
    const score = page.locator("[data-ai-score]");
    await score.waitFor();
    console.log(lang, "|", (await score.innerText()).replace(/\n+/g, " "));
    assert.equal(await page.locator("[data-score-fingers] dd").count(), 5);
    await page.locator("[data-score-replay]").click();
    await page.locator("[data-score-canvas]:visible").waitFor();
    assert.equal(await wide(), true);
    // Điểm vừa chấm vào lịch sử ngay, và còn đó ở trang Tiến độ.
    const total = (await page.locator("[data-score-total]").innerText()).trim();
    await page.waitForFunction((text) => [...document.querySelectorAll("[data-history] li strong")].some((item) => item.textContent.includes(text)), total);
    assert.match(await page.locator("[data-ai-status]").innerText(), /Đã lưu điểm|Score saved/);
    assert.deepEqual(saved, ["thuc-day"]);
    if (process.env.AI_TEST_SHOTS) await page.screenshot({ path: `${process.env.AI_TEST_SHOTS}/practice-${lang}.png`, fullPage: true });

    // Tắt camera giữa chừng thì hủy lượt ghi; bật lại thì ghi được tiếp.
    await record.click();
    await page.locator("[data-ai-recording]:visible").waitFor({ timeout: 6000 });
    await page.locator("[data-camera-stop]").click();
    await page.waitForTimeout(4500);
    assert.equal(await result.isVisible(), false);
    assert.equal(await page.locator("[data-ai-recording]").isVisible(), false);
    await page.locator("[data-camera-start]").click();
    await ready();
    await record.click();
    await result.waitFor({ timeout: 40000 });

    await page.goto(`${base}/app/progress?lang=${lang}`);
    await page.locator("[data-practice-content] tbody tr").first().waitFor();
    assert.ok((await page.locator("[data-practice-content]").innerText()).includes(total));
    assert.equal(await wide(), true);
    if (process.env.AI_TEST_SHOTS) await page.screenshot({ path: `${process.env.AI_TEST_SHOTS}/progress-${lang}.png`, fullPage: true });
    saved.length = 0;

    // Từ chỉ có nhận diện: có kết quả nhưng không có điểm.
    await open("cai-quan");
    await page.locator("[data-camera-start]").click();
    await ready();
    await record.click();
    await result.waitFor({ timeout: 40000 });
    assert.equal(await score.isVisible(), false);
    assert.deepEqual(saved, [], "recognition without a score is not saved");

    // Từ AI chưa học: camera vẫn làm gương, không tải AI, vẫn lưu được checklist.
    await open("xin-chao");
    await page.locator("[data-camera-start]").click();
    await page.locator("[data-camera]:visible").waitFor();
    assert.equal(await record.isVisible(), false);
    assert.equal(await page.locator("[data-save]").isEnabled(), true);
    assert.equal(await wide(), true);
    assert.deepEqual(sent, [], "camera images must stay in the browser");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

await Promise.all([run("vi"), run("en")]);
console.log("PASS: Space key, recognition, scoring, replay, history, cancel and unsupported signs on mobile and desktop; only scores left the browser.");
