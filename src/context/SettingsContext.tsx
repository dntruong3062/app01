import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { AppSettings } from '../../shared/types';
import { api } from '../lib/api';

interface SettingsContextValue {
  settings: AppSettings | null;
  save: (patch: Partial<AppSettings>) => Promise<AppSettings>;
  resetRules: () => Promise<AppSettings>;
  reload: () => Promise<void>;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<AppSettings | null>(null);

  const reload = useCallback(async () => {
    setSettings(await api.settings.get());
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const save = useCallback(async (patch: Partial<AppSettings>) => {
    const next = await api.settings.save(patch);
    setSettings(next);
    return next;
  }, []);

  const resetRules = useCallback(async () => {
    const next = await api.settings.resetRules();
    setSettings(next);
    return next;
  }, []);

  const value = useMemo(() => ({ settings, save, resetRules, reload }), [settings, save, resetRules, reload]);
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings(): SettingsContextValue {
  const context = useContext(SettingsContext);
  if (!context) throw new Error('useSettings must be used inside SettingsProvider');
  return context;
}
