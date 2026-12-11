import type { ActionItemWithMeeting, Meeting, Priority } from '../../shared/types';
import { formatClock, formatDate, formatDateTime, formatDuration } from './format';

export const PRIORITY_LABEL: Record<Priority, string> = {
  High: 'Cao',
  Medium: 'Trung bình',
  Low: 'Thấp',
};

function stamp(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
}

export function exportFileName(base: string, extension: string): string {
  return `${base}-${stamp()}.${extension}`;
}

function oneLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

export function actionItemsToMarkdown(items: ActionItemWithMeeting[]): string {
  const done = items.filter((item) => item.completed).length;
  const lines: string[] = [
    '# Danh sách công việc - MeetPulse AI',
    '',
    `_Xuất lúc ${formatDateTime(new Date().toISOString())} · Tổng ${items.length} việc · Đã xong ${done} · Còn lại ${items.length - done}_`,
    '',
  ];
  const groups = new Map<string, ActionItemWithMeeting[]>();
  for (const item of items) {
    const group = groups.get(item.meetingId) ?? [];
    group.push(item);
    groups.set(item.meetingId, group);
  }
  for (const group of groups.values()) {
    const first = group[0];
    lines.push(`## ${oneLine(first.meetingTitle)} (${formatDate(first.meetingStartedAt)})`, '');
    for (const item of group) {
      const meta = [
        `Phụ trách: ${oneLine(item.assignee) || 'Chưa phân công'}`,
        `Hạn: ${oneLine(item.deadline) || 'Chưa xác định'}`,
        `Ưu tiên: ${PRIORITY_LABEL[item.priority]}`,
        item.timestamp ? `Mốc: [${item.timestamp}]` : '',
      ].filter(Boolean);
      lines.push(`- [${item.completed ? 'x' : ' '}] **${oneLine(item.task)}** - ${meta.join(' · ')}`);
    }
    lines.push('');
  }
  if (items.length === 0) lines.push('_Không có công việc nào phù hợp bộ lọc._', '');
  return lines.join('\n');
}

function csvCell(value: string): string {
  const text = value.replace(/\r?\n/g, ' ');
  return /[",;\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function actionItemsToCsv(items: ActionItemWithMeeting[]): string {
  const header = ['Cuộc họp', 'Ngày họp', 'Công việc', 'Người phụ trách', 'Hạn chót', 'Ưu tiên', 'Mốc thời gian', 'Trạng thái'];
  const rows = items.map((item) => [
    item.meetingTitle,
    formatDate(item.meetingStartedAt),
    item.task,
    item.assignee,
    item.deadline,
    PRIORITY_LABEL[item.priority],
    item.timestamp,
    item.completed ? 'Đã hoàn thành' : 'Chưa hoàn thành',
  ]);
  // UTF-8 BOM + CRLF so Excel opens Vietnamese text correctly.
  return `﻿${[header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

export function meetingToMarkdown(meeting: Meeting): string {
  const report = meeting.report;
  const lines: string[] = [
    `# Biên bản cuộc họp: ${oneLine(meeting.title)}`,
    '',
    `- **Thời gian:** ${formatDateTime(meeting.startedAt)}`,
    `- **Thời lượng:** ${formatDuration(meeting.durationSec)}`,
    meeting.userName ? `- **Người ghi:** ${meeting.userName}` : '',
    `- **Điểm tập trung:** ${meeting.focusStats.score}% (${meeting.focusStats.distractionCount} lần xao nhãng)`,
    '',
  ].filter((line, index, all) => line !== '' || all[index - 1] !== '');

  if (report) {
    lines.push('## Tóm tắt', '', report.summary || '_Không có._', '');
    const section = (title: string, values: string[]) => {
      lines.push(`## ${title}`, '');
      if (values.length) values.forEach((value) => lines.push(`- ${value}`));
      else lines.push('_Không có._');
      lines.push('');
    };
    section('Điểm thảo luận chính', report.keyPoints);
    section('Quyết định đã chốt', report.decisions);
    section('Vấn đề còn bỏ ngỏ', report.openQuestions);
    lines.push('## Công việc cần làm', '');
    if (report.actionItems.length) {
      lines.push('| Trạng thái | Công việc | Phụ trách | Hạn chót | Ưu tiên | Mốc |', '|---|---|---|---|---|---|');
      for (const item of report.actionItems) {
        const cell = (value: string) => oneLine(value).replace(/\|/g, '\\|');
        lines.push(
          `| ${item.completed ? '✅' : '⬜'} | ${cell(item.task)} | ${cell(item.assignee)} | ${cell(item.deadline)} | ${PRIORITY_LABEL[item.priority]} | ${item.timestamp ? `[${item.timestamp}]` : ''} |`,
        );
      }
    } else {
      lines.push('_Không có._');
    }
    lines.push('');
  } else {
    lines.push('## Báo cáo', '', `_Chưa có báo cáo AI${meeting.reportError ? `: ${meeting.reportError}` : ''}._`, '');
  }

  if (meeting.bookmarks.length) {
    lines.push('## Bookmark', '');
    for (const bookmark of meeting.bookmarks) {
      lines.push(`- [${formatClock(bookmark.offsetSec)}] ${bookmark.note || '(đánh dấu nhanh)'}`);
    }
    lines.push('');
  }

  lines.push('## Bản ghi đầy đủ', '');
  if (meeting.transcript.length) {
    for (const seg of meeting.transcript) {
      lines.push(`**[${formatClock(seg.offsetSec)}]**${seg.bookmarked ? ' ⭐' : ''} ${seg.text}  `);
    }
  } else {
    lines.push('_Không có nội dung chép lời._');
  }
  lines.push('', '---', '_Tạo bởi MeetPulse AI_', '');
  return lines.join('\n');
}

export function transcriptToText(meeting: Pick<Meeting, 'transcript'>): string {
  return meeting.transcript.map((seg) => `[${formatClock(seg.offsetSec)}] ${seg.text}`).join('\n');
}
