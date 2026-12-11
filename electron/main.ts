import path from 'node:path';
import {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  Menu,
  Notification,
  session,
  type MenuItemConstructorOptions,
} from 'electron';
import { EVENTS } from '../shared/ipc';
import type { AppNotice, FocusAlert, NavigateTarget } from '../shared/types';
import { createId, formatClock } from '../shared/text';
import { createActiveWindowReader } from './activeWindow';
import { LocalDatabase } from './database';
import { FocusGuardian } from './focusGuardian';
import { friendlyError, GeminiService } from './gemini';
import { registerIpcHandlers } from './ipcHandlers';
import { MeetingSessionManager } from './meetingSession';
import { WindowManager } from './windows';

const DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL;
const RENDERER_DIST = path.join(__dirname, '../dist');
const PRELOAD_PATH = path.join(__dirname, 'preload.js');

const MEDIA_PERMISSIONS = new Set(['media', 'display-capture', 'notifications', 'clipboard-sanitized-write', 'fullscreen']);

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function buildMacMenu(): Menu {
  const template: MenuItemConstructorOptions[] = [
    { role: 'appMenu' },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'togglefullscreen' }],
    },
    { role: 'windowMenu' },
  ];
  return Menu.buildFromTemplate(template);
}

/** Grants microphone/screen permissions to our own pages and routes getDisplayMedia to system-audio loopback. */
function configureMedia(): void {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(MEDIA_PERMISSIONS.has(permission));
  });
  ses.setPermissionCheckHandler((_webContents, permission) => MEDIA_PERMISSIONS.has(permission));
  ses.setDisplayMediaRequestHandler(
    (_request, callback) => {
      desktopCapturer
        .getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
        .then((sources) => {
          const screenSource = sources[0];
          if (!screenSource) {
            callback({});
            return;
          }
          // Loopback captures everything the speakers play (Zoom, Meet, Teams…). Linux has no loopback support.
          if (process.platform === 'linux') callback({ video: screenSource });
          else callback({ video: screenSource, audio: 'loopback' });
        })
        .catch((error: unknown) => {
          console.error('[media] desktopCapturer failed:', error);
          callback({});
        });
    },
    { useSystemPicker: false },
  );
}

function bootstrap(): void {
  let allowQuit = false;
  const liveNotifications = new Set<Notification>();

  if (process.platform === 'win32') app.setAppUserModelId(app.isPackaged ? 'com.meetpulse.ai' : process.execPath);
  Menu.setApplicationMenu(process.platform === 'darwin' ? buildMacMenu() : null);

  const userData = app.getPath('userData');
  const recordingsDir = path.join(userData, 'recordings');
  const db = new LocalDatabase(userData);
  const gemini = new GeminiService();
  const reader = createActiveWindowReader();

  // The session manager is created after the window manager, so close confirmation reads it lazily.
  let sessions: MeetingSessionManager | null = null;

  const windows = new WindowManager({
    devServerUrl: DEV_SERVER_URL,
    rendererDist: RENDERER_DIST,
    preloadPath: PRELOAD_PATH,
    confirmClose: (window: BrowserWindow) => {
      const current = sessions;
      if (allowQuit || !current || !current.isActive()) return true;
      const choice = dialog.showMessageBoxSync(window, {
        type: 'warning',
        buttons: ['Ở lại', 'Thoát (giữ bản nháp)'],
        defaultId: 0,
        cancelId: 0,
        title: 'Cuộc họp đang ghi âm',
        message: 'Cuộc họp vẫn đang được ghi âm.',
        detail:
          'Nếu thoát bây giờ, transcript hiện có sẽ được lưu thành bản nháp và tự khôi phục vào Lịch sử ở lần mở sau (chưa có báo cáo AI).',
      });
      if (choice === 1) {
        current.flushDraft();
        allowQuit = true;
        return true;
      }
      return false;
    },
  });

  const sendNotice = (notice: Omit<AppNotice, 'id'>) => {
    windows.sendToMain(EVENTS.notice, { ...notice, id: createId() } satisfies AppNotice);
  };

  const showOsNotification = (title: string, body: string, urgent: boolean, target: NavigateTarget) => {
    if (!Notification.isSupported()) return;
    const notification = new Notification({
      title,
      body,
      urgency: urgent ? 'critical' : 'normal',
      timeoutType: urgent ? 'never' : 'default',
      silent: false,
    });
    liveNotifications.add(notification);
    const release = () => liveNotifications.delete(notification);
    notification.on('click', () => {
      windows.showMain();
      windows.sendToMain(EVENTS.navigate, target);
      release();
    });
    notification.on('close', release);
    notification.show();
  };

  const broadcastAlert = (alert: Omit<FocusAlert, 'id' | 'at'>) => {
    windows.broadcast(EVENTS.focusAlert, { ...alert, id: createId(), at: Date.now() } satisfies FocusAlert);
  };

  const guardian = new FocusGuardian({
    reader,
    getSettings: () => db.getSettings(),
    canUseAi: () => {
      const settings = db.getSettings();
      return !settings.mockMode && Boolean(settings.apiKey);
    },
    classifyWithAi: (topic, processName, windowTitle) => {
      const settings = db.getSettings();
      return gemini.classifyWindow({ apiKey: settings.apiKey, model: settings.model, topic, processName, windowTitle });
    },
    onStatus: (status) => windows.broadcast(EVENTS.focusStatus, status),
    onAlert: (alert) => {
      const settings = db.getSettings();
      const where = truncate(alert.windowTitle || alert.processName || 'một cửa sổ khác', 90);
      const title = alert.reminder ? '⏰ Bạn vẫn đang làm việc riêng' : '⚠️ Quay lại cuộc họp nhé!';
      const message = `Bạn đã ở "${where}" khoảng ${alert.offTaskSec} giây. Lý do: ${alert.reason}.`;
      if (settings.notificationsEnabled) showOsNotification(title, message, false, { tab: 'live' });
      broadcastAlert({ kind: 'off-task', title, message });
    },
    onAiError: (message) => {
      sendNotice({
        kind: 'warning',
        title: 'AI phân loại cửa sổ đang lỗi',
        message: `${friendlyError(new Error(message))} Tạm dùng bộ phân loại dự phòng theo từ khóa.`,
      });
    },
  });

  const manager = new MeetingSessionManager({
    db,
    gemini,
    guardian,
    recordingsDir,
    broadcastSession: (live) => windows.broadcast(EVENTS.session, live),
    notice: sendNotice,
    onNameMention: (mention, live) => {
      const settings = db.getSettings();
      const title = `🔔 Có người vừa gọi tên bạn (${mention.matchedName})!`;
      const message = `[${formatClock(mention.offsetSec)}] "${truncate(mention.text, 200)}" - Quay lại cuộc họp "${truncate(live.title, 60)}" ngay.`;
      if (settings.notificationsEnabled) showOsNotification(title, message, true, { tab: 'live' });
      broadcastAlert({ kind: 'name-mention', title, message });
      windows.main?.flashFrame(true);
    },
    onMeetingsChanged: () => windows.broadcast(EVENTS.meetingsChanged),
    onSessionStarted: () => {
      if (db.getSettings().autoShowWidget) windows.setWidgetVisible(true);
    },
    onSessionEnded: () => {
      windows.setWidgetVisible(false);
      windows.main?.flashFrame(false);
    },
  });
  sessions = manager;

  const recovered = manager.recoverDraft();

  configureMedia();
  registerIpcHandlers({ db, gemini, windows, guardian, sessions: manager, recordingsDir, devServerUrl: DEV_SERVER_URL });

  const mainWindow = windows.createMainWindow();
  if (recovered) {
    mainWindow.webContents.once('did-finish-load', () => {
      sendNotice({
        kind: 'warning',
        title: 'Đã khôi phục cuộc họp bị gián đoạn',
        message: `"${recovered.title}" đã được lưu vào Lịch sử. Mở cuộc họp và bấm "Tạo lại báo cáo" để tổng hợp.`,
      });
    });
  }

  app.on('second-instance', () => windows.showMain());

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) windows.createMainWindow();
  });

  app.on('before-quit', () => {
    manager.flushDraft();
  });

  app.on('will-quit', () => {
    guardian.stop();
    reader.dispose();
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('window-all-closed', () => {
    app.quit();
  });
  app
    .whenReady()
    .then(bootstrap)
    .catch((error: unknown) => {
      console.error('[main] Failed to start MeetPulse AI:', error);
      dialog.showErrorBox('MeetPulse AI không khởi động được', error instanceof Error ? error.message : String(error));
      app.quit();
    });
}
