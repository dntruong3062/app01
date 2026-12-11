import { useCallback, useEffect, useState } from 'react';
import type { ActionItemWithMeeting, Meeting, MeetingSummary } from '../../shared/types';
import { api, errorMessage } from '../lib/api';

interface Loadable<T> {
  data: T;
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
}

/** Loads data from the main process and reloads it whenever saved meetings change. */
function useLiveQuery<T>(load: () => Promise<T>, initial: T): Loadable<T> {
  const [data, setData] = useState<T>(initial);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setData(await load());
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [load]);

  useEffect(() => {
    void reload();
    return api.meetings.onChanged(() => void reload());
  }, [reload]);

  return { data, loading, error, reload };
}

const EMPTY_SUMMARIES: MeetingSummary[] = [];
const EMPTY_ITEMS: ActionItemWithMeeting[] = [];

export function useMeetingSummaries(): Loadable<MeetingSummary[]> {
  const load = useCallback(() => api.meetings.list(), []);
  return useLiveQuery(load, EMPTY_SUMMARIES);
}

export function useAllActionItems(): Loadable<ActionItemWithMeeting[]> {
  const load = useCallback(() => api.actionItems.listAll(), []);
  return useLiveQuery(load, EMPTY_ITEMS);
}

export function useMeetingDetail(id: string): Loadable<Meeting | null> {
  const load = useCallback(() => api.meetings.get(id), [id]);
  return useLiveQuery<Meeting | null>(load, null);
}
