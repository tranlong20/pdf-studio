# PDF Studio

Ứng dụng PDF chạy offline cho **macOS Intel** và **Windows**, dựng bằng Tauri + JavaScript (bản cài khoảng 35–40 MB, phần lớn là dữ liệu OCR và font).
Mọi xử lý diễn ra trên máy bạn, không upload file đi đâu.

## Tính năng

| Nhóm | Công cụ |
|---|---|
| Cơ bản | Ghép, Tách (theo khoảng / từng trang / mỗi N trang), Xoay, Xóa trang, **Xóa trang trắng**, Sắp xếp/trích trang, **Nhiều trang trên một tờ (N-up)**, Ảnh → PDF, PDF → Ảnh (PNG/JPG, tới 300 DPI) |
| Chuyển đổi | **PDF → Văn bản (.txt)**, **Văn bản/Markdown → PDF**, **Trích ảnh JPEG nhúng**, **PDF trắng đen**, **PDF → Word** (.docx chỉnh sửa được; trang scan tự OCR), **OCR** (PDF scan/ảnh → PDF tìm kiếm được hoặc .txt, chạy offline, **tick chọn nhiều ngôn ngữ cùng lúc**: Việt, Anh, Pháp, Đức, Tây Ban Nha, Nga, Trung giản/phồn thể, Nhật, Hàn) |
| Chỉnh sửa | Watermark chữ, Đánh số trang, **Đánh số Bates** (đủ tiếng Việt có dấu nhờ font Noto Sans nhúng), **Đóng dấu ảnh/logo**, **Cắt lề (Crop)**, **Sửa/Xóa metadata**, **Làm phẳng form**, **Xóa chú thích** |
| Tối ưu | Nén PDF: **Nhẹ** (giữ chữ/vector) hoặc **Mạnh** (chuyển trang thành ảnh JPEG, giảm 80–90% với file nhiều ảnh) |
| Flipbook | Xem PDF dạng sách lật 3D, xuất thành 1 file HTML mở được trên mọi trình duyệt |
| Bảo mật & Ký | Đặt mật khẩu (AES-256) + giới hạn quyền, Mở khóa, Ký PDF bằng chữ ký vẽ tay, **Che thông tin (Redact)**: tìm chữ tự động hoặc kéo chuột vẽ vùng che, che vĩnh viễn |

Chưa có (so với SmartPDF / Stirling-PDF): PDF → Excel/PowerPoint/HTML, Word/PowerPoint/HTML/URL → PDF (cần LibreOffice hoặc trình duyệt headless), chú thích/vẽ/thêm chữ trực tiếp lên trang, so sánh hai PDF, chữ ký số bằng chứng chỉ, PDF/A, sửa file hỏng, tách tự động theo trang phân cách, đổi tên tự động, pipeline/API chạy hàng loạt.

## Chạy thử nhanh (không cần Rust)

```bash
npm install
npm run dev        # mở http://localhost:1420 trên trình duyệt
npm test           # chạy 35 test cho phần lõi xử lý PDF
```

## Build app desktop

### Cách 1 — Build trên Mac Intel của bạn

1. Cài Xcode Command Line Tools: `xcode-select --install`
2. Cài Rust: `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`
3. Cài Node.js 20+ (https://nodejs.org)
4. Trong thư mục dự án:
   ```bash
   npm install
   npm run tauri build
   ```
5. File `.dmg` nằm ở `src-tauri/target/release/bundle/dmg/`.

App chưa được ký (code sign) nên lần đầu mở macOS sẽ chặn: bấm chuột phải vào app → **Open** → **Open**.
Nếu vẫn báo "đã hỏng": `xattr -cr "/Applications/PDF Studio.app"`.

### Cách 2 — Build cả Mac Intel và Windows bằng GitHub Actions

1. Đẩy dự án lên một repo GitHub.
2. Vào tab **Actions → Build desktop apps → Run workflow** (hoặc push tag `v0.1.0`).
3. Tải `.dmg` (Mac Intel) và `.exe` / `.msi` (Windows) ở phần Artifacts.

Windows SmartScreen có thể cảnh báo vì app chưa ký: **More info → Run anyway**.

## Cấu trúc

```
src/lib/pdfcore.js   Xử lý PDF thuần JS (pdf-lib) — có test trong test/run.mjs
src/lib/pdf2doc.js   Dựng đoạn văn từ vị trí chữ + xuất .docx
src/lib/ocr.js       OCR offline bằng tesseract.js (dữ liệu trong public/ocr)
scripts/copy-assets.mjs  Chép font + dữ liệu OCR vào public/
src/lib/render.js    Render trang bằng pdf.js (nén mạnh, PDF→ảnh, flipbook, xem trước khi ký)
src/lib/io.js        Mở/lưu file (hộp thoại hệ thống trong Tauri, tải xuống thường trên trình duyệt)
src/main.js          Giao diện + danh sách công cụ (thêm công cụ mới = thêm 1 object vào TOOLS)
src-tauri/           Vỏ desktop (Rust, chỉ ~10 dòng)
```

## Giới hạn cần biết

- **OCR** không chính xác tuyệt đối: chữ mờ, nghiêng hoặc font lạ có thể sai chữ/dấu (ví dụ "VIỆT NAM" đọc thành "VIỆT NAN"), nên luôn đọc lại. Scan 200–300 DPI cho kết quả tốt nhất.
- **PDF → Word** dựng lại tiêu đề, đoạn văn và căn giữa từ vị trí chữ; **bảng, cột chữ và hình ảnh không được giữ nguyên**. Trang scan phải qua OCR nên có thể sai chữ.
- **OCR nhiều ngôn ngữ:** chỉ tick những ngôn ngữ thật sự có trong tài liệu. Ngôn ngữ không được tick sẽ ra chữ rác (ví dụ tiếng Nga đọc bằng bộ tiếng Việt ra "o6po noxxajnoBaTb"); tick càng nhiều càng chậm và dễ nhầm. Tick cả Trung giản thể lẫn phồn thể thì chữ phồn thể thường bị đọc thành giản thể — chỉ tick đúng loại cần. Thêm/bớt ngôn ngữ: sửa `scripts/ocr-langs.json` và cài gói `@tesseract.js-data/<mã>` tương ứng.
- Dữ liệu OCR (10 ngôn ngữ) và font làm bản cài đặt nặng thêm khoảng 25 MB; chúng được chép tự động từ `node_modules` vào `public/` khi chạy `npm run dev` / `build` / `test`.
- Nén "Mạnh" làm mất khả năng chọn/copy chữ trong PDF. Với PDF toàn chữ, nén "Nhẹ" thường giảm rất ít.
- Ký PDF là chữ ký dạng hình ảnh, không phải chữ ký số có chứng thư.
- Các công cụ nạp cả file vào RAM nên PDF vài trăm MB sẽ chậm.
- **Che thông tin (Redact):** trang có vùng che được chuyển thành ảnh nên chữ gốc bị xóa thật; trang không che giữ nguyên. Tìm tự động chỉ thấy chữ có lớp chữ (không đọc được chữ nằm trong ảnh scan — hãy chạy OCR trước hoặc kéo chuột vẽ tay) và bỏ qua chữ nghiêng chéo (app sẽ cảnh báo). Luôn xem lại từng trang trước khi lưu. Đã đối chiếu từng điểm ảnh trên trang thường và trang xoay 90°, nhưng hãy kiểm tra file kết quả với tài liệu quan trọng. Bookmark và form của file gốc không được giữ.
- **Xóa trang / Xóa chú thích / Che thông tin** dựng lại file mới nên dữ liệu đã xóa không còn nằm sót trong file.
- **Cắt lề (Crop)** chỉ ẩn phần bị cắt khỏi vùng hiển thị, nội dung vẫn còn trong file — không dùng để che thông tin nhạy cảm, hãy dùng Redact.
- **PDF trắng đen** và **Nén Mạnh** chuyển trang thành ảnh nên mất khả năng chọn/copy chữ.
- **Trích ảnh** chỉ lấy ảnh JPEG nhúng nguyên bản; ảnh dạng khác chưa hỗ trợ.
- Văn bản/Markdown → PDF chỉ dựng định dạng cơ bản (tiêu đề #, gạch đầu dòng); không có bảng, ảnh, code block.
