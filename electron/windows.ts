import path from 'node:path';
import { BrowserWindow, screen, shell } from 'electron';
import { EVENTS } from '../shared/ipc';

export interface WindowManagerOptions {
  devServerUrl: string | undefined;
  rendererDist: string;
  preloadPath: string;
  /** Asked before the main window closes; return false to keep it open. */
  confirmClose: (window: BrowserWindow) => boolean;
}

const WIDGET_SIZE = { width: 380, height: 112 };

function isSafeExternalUrl(url: string): boolean {
  return /^https?:\/\//i.test(url) || /^mailto:/i.test(url);
}

export class WindowManager {
  main: BrowserWindow | null = null;
  widget: BrowserWindow | null = null;
  private widgetPosition: { x: number; y: number } | null = null;

  constructor(private readonly options: WindowManagerOptions) {}

  private secureWebPreferences(): Electron.WebPreferences {
    return {
      preload: this.options.preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      // Recording timers must keep running while the window is minimised or hidden.
      backgroundThrottling: false,
    };
  }

  private load(window: BrowserWindow, hash?: string): void {
    const { devServerUrl, rendererDist } = this.options;
    if (devServerUrl) {
      void window.loadURL(hash ? `${devServerUrl}#${hash}` : devServerUrl);
    } else {
      void window.loadFile(path.join(rendererDist, 'index.html'), hash ? { hash } : undefined);
    }
  }

  private hardenNavigation(window: BrowserWindow): void {
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (isSafeExternalUrl(url)) void shell.openExternal(url);
      return { action: 'deny' };
    });
    window.webContents.on('will-navigate', (event, url) => {
      const devUrl = this.options.devServerUrl;
      const allowed = devUrl ? url.startsWith(devUrl) : url.startsWith('file://');
      if (!allowed) {
        event.preventDefault();
        if (isSafeExternalUrl(url)) void shell.openExternal(url);
      }
    });
  }

  createMainWindow(): BrowserWindow {
    const window = new BrowserWindow({
      width: 1320,
      height: 860,
      minWidth: 1040,
      minHeight: 680,
      show: false,
      title: 'MeetPulse AI',
      backgroundColor: '#0b0f17',
      autoHideMenuBar: true,
      webPreferences: this.secureWebPreferences(),
    });
    this.hardenNavigation(window);
    window.once('ready-to-show', () => window.show());
    window.on('close', (event) => {
      if (!this.options.confirmClose(window)) event.preventDefault();
    });
    window.on('closed', () => {
      this.main = null;
      if (this.widget && !this.widget.isDestroyed()) this.widget.destroy();
      this.widget = null;
    });
    if (this.options.devServerUrl) {
      window.webContents.on('before-input-event', (_event, input) => {
        if (input.type === 'keyDown' && input.key === 'F12') window.webContents.toggleDevTools();
      });
    }
    this.load(window);
    this.main = window;
    return window;
  }

  showMain(): void {
    const window = this.main ?? this.createMainWindow();
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }

  private createWidget(): BrowserWindow {
    const workArea = screen.getPrimaryDisplay().workArea;
    const position = this.widgetPosition ?? {
      x: workArea.x + workArea.width - WIDGET_SIZE.width - 24,
      y: workArea.y + 24,
    };
    const window = new BrowserWindow({
      ...WIDGET_SIZE,
      ...position,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      title: 'MeetPulse AI - Widget',
      webPreferences: this.secureWebPreferences(),
    });
    window.setAlwaysOnTop(true, 'screen-saver');
    if (process.platform === 'darwin') window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    this.hardenNavigation(window);
    window.on('moved', () => {
      const [x, y] = window.getPosition();
      this.widgetPosition = { x, y };
    });
    window.on('show', () => this.broadcast(EVENTS.widgetVisibility, true));
    window.on('hide', () => this.broadcast(EVENTS.widgetVisibility, false));
    window.on('closed', () => {
      this.widget = null;
      this.broadcast(EVENTS.widgetVisibility, false);
    });
    this.load(window, 'widget');
    this.widget = window;
    return window;
  }

  setWidgetVisible(visible: boolean): boolean {
    if (!visible) {
      if (this.widget && !this.widget.isDestroyed()) this.widget.hide();
      return false;
    }
    const widget = this.widget && !this.widget.isDestroyed() ? this.widget : this.createWidget();
    if (widget.webContents.isLoading()) {
      widget.once('ready-to-show', () => widget.showInactive());
    } else {
      widget.showInactive();
    }
    return true;
  }

  isWidgetVisible(): boolean {
    return Boolean(this.widget && !this.widget.isDestroyed() && this.widget.isVisible());
  }

  /** Sends an event to every open renderer window (main window and widget). */
  broadcast(channel: string, payload?: unknown): void {
    for (const window of [this.main, this.widget]) {
      if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) {
        window.webContents.send(channel, payload);
      }
    }
  }

  sendToMain(channel: string, payload?: unknown): void {
    const window = this.main;
    if (window && !window.isDestroyed()) window.webContents.send(channel, payload);
  }
}
