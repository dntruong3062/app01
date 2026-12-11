// IPC channel names. Kept in one place so main and preload can never drift apart.

export const IPC = {
  settingsGet: 'settings:get',
  settingsSave: 'settings:save',
  settingsResetRules: 'settings:reset-rules',
  settingsTestConnection: 'settings:test-connection',

  meetingStart: 'meeting:start',
  meetingGetSession: 'meeting:get-session',
  meetingSendChunk: 'meeting:send-chunk',
  meetingAppendRecording: 'meeting:append-recording',
  meetingAddBookmark: 'meeting:add-bookmark',
  meetingRemoveBookmark: 'meeting:remove-bookmark',
  meetingUpdateSegment: 'meeting:update-segment',
  meetingFinalize: 'meeting:finalize',
  meetingCancel: 'meeting:cancel',
  meetingRequestStop: 'meeting:request-stop',
  meetingSimulateDistraction: 'meeting:simulate-distraction',
  meetingSimulateMention: 'meeting:simulate-mention',

  focusGetStatus: 'focus:get-status',

  meetingsList: 'meetings:list',
  meetingsGet: 'meetings:get',
  meetingsUpdate: 'meetings:update',
  meetingsUpdateSegment: 'meetings:update-segment',
  meetingsRemove: 'meetings:remove',
  meetingsRegenerateReport: 'meetings:regenerate-report',
  meetingsReadRecording: 'meetings:read-recording',
  meetingsShowRecording: 'meetings:show-recording',

  actionItemsListAll: 'action-items:list-all',
  actionItemsUpdate: 'action-items:update',
  actionItemsAdd: 'action-items:add',
  actionItemsRemove: 'action-items:remove',

  filesSaveText: 'files:save-text',
  filesShowInFolder: 'files:show-in-folder',

  widgetSetVisible: 'widget:set-visible',
  widgetIsVisible: 'widget:is-visible',

  appGetInfo: 'app:get-info',
  appShowMain: 'app:show-main',
  appOpenDataFolder: 'app:open-data-folder',
  appEnsureMediaAccess: 'app:ensure-media-access',
} as const;

/** Events pushed from the main process to renderer windows. */
export const EVENTS = {
  session: 'event:session',
  stopRequested: 'event:stop-requested',
  focusStatus: 'event:focus-status',
  focusAlert: 'event:focus-alert',
  meetingsChanged: 'event:meetings-changed',
  widgetVisibility: 'event:widget-visibility',
  notice: 'event:notice',
  navigate: 'event:navigate',
} as const;
