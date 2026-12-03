export function formatDuration(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '0h 0m';
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  if (totalSeconds === 0) return '0h 0m';
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}h ${minutes}m`;
}

// Compact duration used beside feature/country bars in the reference design
// (e.g. "4h", "0h 17m", "45s", or "0h" when zero).
export function formatBarDuration(ms, { showMinutes = true } = {}) {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '0h';
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  if (totalSeconds === 0) return showMinutes ? '0h 0m' : '0h';
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (!showMinutes && hours > 0 && minutes === 0) return `${hours}h`;
  if (hours > 0 && minutes === 0 && !showMinutes) return `${hours}h`;
  if (hours === 0) return `0h ${minutes}m`;
  return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
}

export function formatNumber(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '0';
  return Number(value).toLocaleString();
}

export function formatPercent(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '0%';
  return `${Math.round(Number(value))}%`;
}

export function formatRelativeDay(iso, nowMs = Date.now()) {
  if (!iso) return 'No activity';
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return 'No activity';
  const nowDate = new Date(nowMs);
  const targetDate = new Date(time);
  const startOfToday = Date.UTC(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate());
  const startOfTarget = Date.UTC(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate());
  const diffDays = Math.max(0, Math.round((startOfToday - startOfTarget) / (24 * 60 * 60 * 1000)));
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  return `${diffDays} days ago`;
}

export function getInitials(name) {
  const parts = String(name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'SP';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function formatDateTime(iso, timezone) {
  if (!iso) return 'Not available';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Not available';
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

export function formatDateRange(period) {
  if (!period?.start_date || !period?.end_date_inclusive) return '';
  return `${period.start_date} to ${period.end_date_inclusive}`;
}
