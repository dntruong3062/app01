import { useCallback, useEffect, useState, type ReactElement } from 'react';
import type { AppTab } from '../shared/types';
import { ConfirmProvider } from './context/ConfirmContext';
import { MeetingProvider } from './context/MeetingContext';
import { SettingsProvider } from './context/SettingsContext';
import { ToastProvider } from './context/ToastContext';
import { api } from './lib/api';
import { Sidebar } from './components/Sidebar';
import { ActionItemsPage } from './pages/ActionItems';
import { HistoryPage } from './pages/History';
import { LiveMeetingPage } from './pages/LiveMeeting';
import { MeetingDetailPage } from './pages/MeetingDetail';
import { SettingsPage } from './pages/Settings';

interface Route {
  tab: AppTab;
  meetingId?: string;
}

function Shell() {
  const [route, setRoute] = useState<Route>({ tab: 'live' });

  const navigate = useCallback((tab: AppTab) => setRoute({ tab }), []);
  const openMeeting = useCallback((meetingId: string) => setRoute({ tab: 'history', meetingId }), []);

  // Clicking an OS notification asks the window to show a specific page.
  useEffect(() => api.app.onNavigate((target) => setRoute({ tab: target.tab, meetingId: target.meetingId })), []);

  const renderPage = (): ReactElement => {
    switch (route.tab) {
      case 'history':
        return route.meetingId ? (
        <MeetingDetailPage key={route.meetingId} meetingId={route.meetingId} onBack={() => navigate('history')} />
        ) : (
          <HistoryPage onOpenMeeting={openMeeting} onStartMeeting={() => navigate('live')} />
        );
      case 'actions':
        return <ActionItemsPage onOpenMeeting={openMeeting} />;
      case 'settings':
        return <SettingsPage />;
      case 'live':
      default:
        return <LiveMeetingPage onNavigateSettings={() => navigate('settings')} />;
    }
  };

  return (
    <MeetingProvider onMeetingSaved={openMeeting}>
      <div className="flex h-full">
        <Sidebar active={route.tab} onNavigate={navigate} />
        <main className="min-w-0 flex-1 overflow-hidden">{renderPage()}</main>
      </div>
    </MeetingProvider>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <ConfirmProvider>
        <SettingsProvider>
          <Shell />
        </SettingsProvider>
      </ConfirmProvider>
    </ToastProvider>
  );
}
