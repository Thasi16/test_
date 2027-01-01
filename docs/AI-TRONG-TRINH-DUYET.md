# AI chạy trong trình duyệt (bản thử)

Trang thử: `/assets/ai/thu.html`. Trang luyện tập `/app/practice/...` dùng cùng bộ AI này (`engine.js`, `score.js`, `replay.js`), không gọi laptop nữa.

Danh sách từ nhận diện được và từ có mẫu chấm điểm mà máy chủ cần nằm ở `data/ai-labels.json`. Đổi `model.json` hoặc `samples.json` thì phải cập nhật file này; `modules/practice/tests/check_render.py` sẽ báo lỗi nếu lệch.

Đo 2027-01-01 trên 100 trong 400 video mẫu của web (người ký 001, qua điểm khớp trong trình duyệt, CPU): đúng 89, nằm trong 5 từ đầu 99. Bỏ hết các bước cắt và bù cho webcam cũng chỉ 90, nên phần sai không do các bước đó.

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

## Chấm điểm theo video mẫu

`score.js` so điểm khớp của người học với `model/samples.json` (18 từ có video trên web). Không dùng model nhận diện để tính điểm.

- `prepare()` đưa về tâm vai và độ rộng vai, đã bù bàn tay to khi ngồi gần. Clip mẫu lưu đúng dạng này, 15 hình/giây.
- `align()` ghép thời gian bằng DTW, bỏ phần thừa trước và sau khi ký. Đoạn tay ở cao nhất có trọng số lớn hơn lúc đưa lên, hạ xuống.
- Bàn tay: 1 - cosine hướng từng đốt ngón trên mặt phẳng hình, nên gồm cả độ gập và hướng xoay tay. Vị trí: khoảng cách Euclid của lòng bàn tay, tính theo độ rộng vai.
- Tổng = 40% bàn tay + 60% vị trí, đạt từ 85. Lệch bằng `limits` của từ thì được 85 điểm. Model đoán từ khác với tin cậy từ 50% thì không đạt.
- Mất dấu tay hơn nửa đoạn ký thì không chấm thay vì trừ điểm. Ký tay ngược với mẫu vẫn được chấm (lật lại).

`limits` canh bằng 54 clip của người ký 007, 012, 022: 1,15 × trung bình của mức chung và mức riêng từng từ (phân vị 75). Kiểm tra trên 54 clip của 3 người khác (006, 008, 018): 51 đạt, 1 được 84 điểm, 2 không chấm vì mất dấu tay. Đem chấm với từ khác (918 lượt): 63 lượt vẫn từ 85 điểm nếu chỉ so động tác, 0 lượt khi có thêm model nhận diện. 5 file webcam thật: 5/5 đạt đúng từ (91 đến 93 điểm). Chưa có dữ liệu người học cố ý ký sai, và chưa có người biết ngôn ngữ ký hiệu chấm đối chiếu.

Thêm từ: cần điểm khớp của clip mẫu trích bằng MediaPipe Holistic web, qua `prepare()`, và vài clip của người khác để canh `limits`.

Thay model: xuất `.keras` sang ONNX bằng tf2onnx (opset 17), đặt vào `model/`, sửa `file` và `labels` trong `model.json`. Nếu đầu vào đổi thì sửa `features.js` và tạo lại fixture. Model có GELU chính xác phải thay bằng `x * 0.5 * (1 + tf.math.erf(x / sqrt(2)))` lúc xuất, vì ONNX không có `Erfc`.

Model là dữ liệu dẫn xuất từ VSL400: thỏa thuận mục 7 cho phép phát hành sau khi đánh giá rủi ro lộ dữ liệu, mục 5 yêu cầu trích dẫn. Model chỉ nhận điểm khớp và trả điểm cho 400 từ, không chứa video.

CSP của trang luyện tập chỉ cần `'self'`: phần WebAssembly chạy trong `worker.js`, không chạy trên trang.

Giấy phép: `@mediapipe/tasks-vision` Apache-2.0, `onnxruntime-web` MIT.
