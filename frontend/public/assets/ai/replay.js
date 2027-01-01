// Xem lại lần ký chồng lên mẫu, dùng chung cho trang thử và trang luyện tập.
import { HAND } from "./engine.js";

// Vẽ chồng hai khung xương đã đưa về cùng cỡ vai và cùng thời điểm của động tác.
function drawPair(canvas, { sign, frames, pairs, mirrored }, step) {
  const ink = canvas.getContext("2d");
  const scale = canvas.width / 4.4, side = mirrored ? 1 : -1; // hiện như soi gương, giống khung camera
  const at = ([x, y]) => [canvas.width / 2 + side * x * scale, canvas.height * 0.46 + y * scale];
  const line = (dots, color, thick) => {
    const seen = dots.filter(Boolean).map(at);
    if (seen.length < 2) return;
    ink.strokeStyle = color; ink.lineWidth = thick; ink.lineCap = ink.lineJoin = "round"; ink.beginPath();
    seen.forEach(([x, y], i) => ink[i ? "lineTo" : "moveTo"](x, y));
    ink.stroke();
  };
  ink.clearRect(0, 0, canvas.width, canvas.height);
  const [first, second] = pairs[step];
  for (const [frame, color, thick] of [[sign.frames[first], "#8a9c97", 6], [frames[second], "#ff8a70", 3]]) {
    const [nose, left, right, leftElbow, rightElbow, leftWrist, rightWrist] = frame.body;
    if (nose) { const [x, y] = at(nose); ink.strokeStyle = color; ink.lineWidth = thick; ink.beginPath(); ink.arc(x, y, 0.33 * scale, 0, 7); ink.stroke(); }
    line([left, right], color, thick);
    line([left, leftElbow, frame.hands[0]?.[0] || leftWrist], color, thick);
    line([right, rightElbow, frame.hands[1]?.[0] || rightWrist], color, thick);
    for (const hand of frame.hands) if (hand) for (const chain of HAND) line(chain.map((i) => hand[i]), color, thick * 0.7);
  }
}

/** Phát lặp lại; trả về hàm dừng. graded = kết quả grade() kèm sign. */
export function playReplay(canvas, graded, fps) {
  const began = performance.now(), slow = 1000 / (fps * 0.6); // chậm lại để dễ nhìn
  let frame = 0;
  const next = (now) => {
    drawPair(canvas, graded, Math.floor(Math.max(0, now - began) / slow) % graded.pairs.length);
    frame = requestAnimationFrame(next);
  };
  frame = requestAnimationFrame(next);
  return () => cancelAnimationFrame(frame);
}
