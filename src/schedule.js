// GitHub cron runs in UTC, but the brief should land at 07:17 Paris time all
// year. The workflow fires at both 05:17 and 06:17 UTC; each run checks which of
// the two is 07:17 in Paris today and the other one exits without posting.
// Deciding by the cron that fired (not the clock) keeps it right when GitHub
// starts a run late.

const PARIS_HOUR = 7;

// Paris' offset from UTC in hours on that day: 1 in winter, 2 in summer.
export function parisOffset(date) {
  const hour = Number(date.toLocaleString('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23' }));
  return (hour - date.getUTCHours() + 24) % 24;
}

/**
 * Should a run started by `schedule` (the cron string, empty for manual runs)
 * post? Only the daily crons are filtered; anything else always runs.
 */
export function isPostingTime(schedule, now = new Date()) {
  const m = String(schedule ?? '').trim().match(/^(\d+) (\d+) \* \* \*$/);
  if (!m) return true;
  return Number(m[2]) === PARIS_HOUR - parisOffset(now);
}
