# MeetPulse AI

Trợ lý họp nhóm trên desktop: ghi âm cuộc họp, chép lời tiếng Việt theo thời gian thực, tóm tắt và trích xuất công việc bằng Gemini, đồng thời cảnh báo khi bạn làm việc riêng trong giờ họp.

## Chạy ứng dụng

```bash
npm install
npm run dev        # chạy bản phát triển (Vite + Electron)
npm run typecheck  # kiểm tra TypeScript cho electron/ và src/
npm run build      # typecheck + build ra dist/ và dist-electron/
npm start          # chạy bản đã build
```

Lần đầu mở app, vào **Cài đặt** để dán Gemini API Key (lấy tại https://aistudio.google.com/apikey), hoặc bật **Chế độ Demo** để thử toàn bộ luồng mà không cần key.

## Đóng gói file .exe cho Windows

```bash
npm run dist       # typecheck + build + đóng gói, ra thư mục release/<phiên bản>/
npm run dist:dir   # chỉ tạo thư mục win-unpacked để thử nhanh, không tạo bộ cài
```

Kết quả trong `release/1.0.0/`:

- `MeetPulse-AI-Setup-1.0.0.exe`: bộ cài (tiếng Việt), cài cho người dùng hiện tại nên không cần quyền Admin, có lối tắt Desktop và Start Menu, gỡ được trong Settings > Apps.
- `MeetPulse-AI-1.0.0-Portable.exe`: bản chạy ngay không cần cài, khởi động chậm hơn vài giây vì phải giải nén mỗi lần mở.

Gửi cho người khác: chia sẻ một trong hai file trên (ví dụ qua link OneDrive, Google Drive hoặc GitHub Releases). Không cần gửi thư mục `win-unpacked` hay file `.blockmap`. Mỗi máy tự nhập Gemini API Key riêng trong Cài đặt; dữ liệu và key của từng máy chỉ nằm trên máy đó.

File exe chưa được ký số (code signing), nên lần đầu mở Windows SmartScreen sẽ hiện "Windows protected your PC". Bấm **More info** rồi **Run anyway**. Muốn bỏ cảnh báo này phải mua chứng chỉ ký mã và khai báo trong mục `build.win` của `package.json`.

Phát hành phiên bản mới: tăng `version` trong `package.json` rồi chạy lại `npm run dist`. Cài bản mới đè lên bản cũ sẽ giữ nguyên dữ liệu.

## Cấu trúc

```
electron/            Main process + preload (Node, không dùng native addon)
  main.ts            Vòng đời app, quyền media, desktopCapturer loopback, thông báo
  preload.ts         contextBridge -> window.meetpulse (contextIsolation + sandbox)
  ipcHandlers.ts     Toàn bộ IPC handler, kiểm tra đầu vào
  database.ts        LocalDatabase: file JSON trong userData, ghi nguyên tử, mã hóa API Key bằng safeStorage
  gemini.ts          @google/genai: chép lời audio, phân loại cửa sổ, tạo báo cáo JSON
  mockAi.ts          Kịch bản Demo + bộ phân loại/trích xuất theo quy tắc (offline)
  activeWindow.ts    Cửa sổ đang mở: PowerShell + Win32 (Windows), AppleScript (macOS), xdotool (Linux)
  focusGuardian.ts   Smart Focus Guardian: 2 giây/lần, Tầng 1 rule, Tầng 2 AI có cache, debounce
  meetingSession.ts  Phiên họp: hàng đợi chép lời, bookmark, gọi tên, bản nháp khôi phục, báo cáo
  windows.ts         Cửa sổ chính + widget nổi (alwaysOnTop, frameless, kéo được)
shared/              Kiểu dữ liệu, kênh IPC, mặc định, hàm tiện ích dùng chung
src/                 Renderer React 18 + Tailwind
  lib/recorder.ts    Trộn micro + âm thanh hệ thống (Web Audio), MediaRecorder xoay vòng mỗi N giây
  pages/             Live Meeting, History, Meeting Detail, Action Items, Settings
  widget/            Mini Floating Widget
```

## Dữ liệu

Mọi thứ nằm trong thư mục dữ liệu của ứng dụng (`%APPDATA%\MeetPulse AI` trên Windows):

- `meetpulse-db.json`: cài đặt và các cuộc họp
- `recordings/*.webm`: bản ghi âm đầy đủ của từng cuộc họp
- `session-draft.json`: bản nháp tự lưu trong lúc họp, tự khôi phục nếu app bị tắt đột ngột

## Lưu ý nền tảng

- Thu âm thanh hệ thống (loopback) hoạt động tốt nhất trên Windows. Trên macOS cần cấp quyền Screen Recording và hỗ trợ loopback tùy phiên bản hệ điều hành; nếu không thu được, app tự chuyển sang chỉ dùng micro.
- macOS cần cấp quyền Accessibility để đọc tiêu đề cửa sổ. Linux cần cài `xdotool`.
