# AI chạy trong trình duyệt (bản thử)

Trang thử: `/assets/ai/thu.html`. Trang luyện tập `/app/practice/...` vẫn dùng SiFormer trên laptop như cũ.

- `frontend/public/assets/ai/worker.js`: MediaPipe Holistic lấy 75 điểm khớp, rồi chạy model ONNX. Hình không rời máy người học.
- `features.js`: bản JS của tiền xử lý trong notebook `02_train.ipynb`; `npm test` so với kết quả Python. Sửa notebook thì phải sửa file này.
- `store.js`: lưu file nặng bằng Cache Storage, khóa theo SHA-256. File không đổi thì không tải lại.
- `npm run prepare:ai` (tự chạy khi build) tạo `vendor/`; cần tải MediaPipe Holistic từ `storage.googleapis.com`.

## Gắn model đã train

`model/chua-train.onnx` có trọng số ngẫu nhiên, chỉ để đo tốc độ. Khi có `best.keras`:

1. Xuất ONNX (tf2onnx, opset 17), đầu vào `(1, 32, 330)`, đầu ra logits. GELU chính xác của Keras xuất thành op `Erfc` mà ONNX không có; lúc xuất thay bằng `x * 0.5 * (1 + tf.math.erf(x / sqrt(2)))`.
2. Đặt file vào `model/`, sửa `model.json`: `file`, `"trained": true`, `labels` theo đúng thứ tự `label_id`.
3. Đo lại độ chính xác bằng điểm khớp trích từ trình duyệt trước khi nối vào trang luyện tập.

Muốn nối vào trang luyện tập còn phải thêm `'wasm-unsafe-eval'`, `worker-src 'self'` và `connect-src blob:` vào CSP của trang đó.

Giấy phép: `@mediapipe/tasks-vision` Apache-2.0, `onnxruntime-web` MIT.
