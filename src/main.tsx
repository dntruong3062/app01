import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';
import WidgetApp from './widget/WidgetApp';

function MissingBridge() {
  return (
    <div className="flex h-full items-center justify-center p-8 text-center">
      <div className="card max-w-md p-6">
        <h1 className="text-lg font-semibold text-white">MeetPulse AI cần chạy trong Electron</h1>
        <p className="mt-2 text-sm text-slate-400">
          Không tìm thấy cầu nối IPC (window.meetpulse). Hãy khởi chạy ứng dụng bằng lệnh <code>npm run dev</code>.
        </p>
      </div>
    </div>
  );
}

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Không tìm thấy phần tử #root');
const root = ReactDOM.createRoot(rootElement);
const isWidget = window.location.hash.replace(/^#\/?/, '') === 'widget';

if (!window.meetpulse) {
  root.render(<MissingBridge />);
} else if (isWidget) {
  document.documentElement.classList.add('widget-mode');
  document.title = 'MeetPulse AI - Widget';
  root.render(
    <React.StrictMode>
      <WidgetApp />
    </React.StrictMode>,
  );
} else {
  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}
