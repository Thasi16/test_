# AI chạy trong trình duyệt (bản thử)

Trang thử: `/assets/ai/thu.html`. Trang luyện tập `/app/practice/...` vẫn dùng SiFormer trên laptop như cũ.

- `frontend/public/assets/ai/worker.js`: MediaPipe Holistic lấy 75 điểm khớp, rồi chạy model ONNX. Hình không rời máy người học.
- `features.js`: bản JS của tiền xử lý trong notebook `02_train.ipynb`; `npm test` so với kết quả Python. Sửa notebook thì phải sửa file này.
- `store.js`: lưu file nặng bằng Cache Storage, khóa theo SHA-256. File không đổi thì không tải lại.
- `npm run prepare:ai` (tự chạy khi build) tạo `vendor/`; cần tải MediaPipe Holistic từ `storage.googleapis.com`.

## Model

`model/slgcn-webcam.onnx` (train tiếp từ `slgcn_bone` bằng `03_train_webcam.ipynb`, có giả lập ngồi gần và mất tay): SL-GCN luồng xương, 400 từ VSL400, 3,9 triệu tham số, đầu vào `(1, 64, 27, 3)`, đầu ra logits. `model.json` giữ thứ tự nhãn.

- Model gốc `slgcn_bone`, trước khi train tiếp, test trên Kaggle với điểm khớp trích bằng Python: 97,62% accuracy, 97,59% macro-F1 (2.482 clip, 3 người ký không có trong tập train).
- Với điểm khớp trích từ trình duyệt mới chỉ thử 18 clip mẫu của web (đúng 18), có thể đã nằm trong tập train nên không phải độ chính xác. Chưa đo trên webcam.

So hai model bằng điểm khớp từ trình duyệt, 18 clip mẫu: quay thường và phóng gần 1,5 lần, cả hai đúng 18/18; phóng gần 2 lần, model gốc đúng 16/18 (thêm đứng yên: 15/18), model train tiếp đúng 18/18 ở cả hai trường hợp. Trên 4 file webcam thật cả hai đều đúng 3, sai "Ăn" vì tay ra khỏi khung. Chưa có số validation của model train tiếp.

Webcam (28/12/2026): clip VSL400 được cắt sát lúc ký, còn webcam ghi cả đoạn đứng yên nên model dễ sai. `trimStill()` cắt các đoạn đó trước khi đưa vào model. `mainMotion()` là cách cắt thứ hai, worker lấy kết quả model chắc chắn hơn. Tay ra khỏi khung lúc ký cũng gây sai nên trang có lời nhắc. Model không dùng điểm hông.

Camera (30/12/2026):
- Đưa cả khung 16:9 vào MediaPipe, `toSquare()` đổi tọa độ sang khung vuông như clip VSL400. Bản trước cắt vuông nên mất gần nửa bề ngang, phải ngồi xa.
- Bám tay liên tục từ lúc bật camera, luôn lấy hình mới nhất, vẽ hình và khung xương cùng lúc. `evenFrames()` lấy lại nhịp 15 hình/giây cho model.
- Dùng GPU nếu có; lỗi hoặc chậm hơn 100 ms mỗi hình thì chuyển sang CPU. Ép bằng `?chay=gpu` hoặc `?chay=cpu`.
- Tay không ký nằm dưới mép khung thì MediaPipe đoán bừa cổ tay ở trước ngực; `restHiddenArm()` đặt về vị trí buông xuống.
- Ngồi gần thì bàn tay trông to hơn clip VSL400 (file webcam thật: 0,38 độ rộng vai, clip mẫu khoảng 0,25) và tay buông nằm ngoài khung. `shrinkNearHands()` thu bàn tay về 0,25 quanh đầu ngón (thu quanh cổ tay thì cả bàn tay bị thấp xuống và model nhầm từ), `addRestEnds()` thêm 2 khung hình tay buông ở hai đầu. Mới kiểm chứng trên webcam thật với một từ ("Thức dậy").
- Qua khung 16:9, 18 clip mẫu vẫn đúng 18.

Thay model: xuất `.keras` sang ONNX bằng tf2onnx (opset 17), đặt vào `model/`, sửa `file` và `labels` trong `model.json`. Nếu đầu vào đổi thì sửa `features.js` và tạo lại fixture. Model có GELU chính xác phải thay bằng `x * 0.5 * (1 + tf.math.erf(x / sqrt(2)))` lúc xuất, vì ONNX không có `Erfc`.

Model là dữ liệu dẫn xuất từ VSL400: thỏa thuận mục 7 cho phép phát hành sau khi đánh giá rủi ro lộ dữ liệu, mục 5 yêu cầu trích dẫn. Model chỉ nhận điểm khớp và trả điểm cho 400 từ, không chứa video.

Muốn nối vào trang luyện tập còn phải thêm `'wasm-unsafe-eval'`, `worker-src 'self'` và `connect-src blob:` vào CSP của trang đó.

Giấy phép: `@mediapipe/tasks-vision` Apache-2.0, `onnxruntime-web` MIT.
