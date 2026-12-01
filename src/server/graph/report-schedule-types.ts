export interface ReportScheduleConfig {
  enabled: boolean
  frequency: 'weekly' | 'monthly'
  /** 0 (Sunday) through 6 (Saturday); defaults to 1 (Monday) */
  dayOfWeek: number
  /** 1 through 28; defaults to 1 */
  dayOfMonth: number
  /** 0 through 23 UTC; defaults to 8 (08:00 UTC) */
  hourUtc: number
  frameworkFocus: 'unified' | 'cis' | 'nist'
  includeTechnicalAppendix: boolean
  includePassedControls: boolean
  preparedFor: string
  archiveToR2: boolean
  lastRunAt: number | null
  lastRunStatus: 'success' | 'error' | null
  lastRunSummary: string | null
  lastR2Key: string | null
}

export const DEFAULT_REPORT_SCHEDULE: ReportScheduleConfig = {
  enabled: false,
  frequency: 'weekly',
  dayOfWeek: 1,
  dayOfMonth: 1,
  hourUtc: 8,
  frameworkFocus: 'unified',
  includeTechnicalAppendix: true,
  includePassedControls: false,
  preparedFor: '',
  archiveToR2: true,
  lastRunAt: null,
  lastRunStatus: null,
  lastRunSummary: null,
  lastR2Key: null,
}

const WEEKLY_MIN_INTERVAL_MS = 20 * 60 * 60 * 1000
const MONTHLY_MIN_INTERVAL_MS = 20 * 24 * 60 * 60 * 1000

/**
 * Determines whether a recurring executive report schedule is due to execute
 * at `nowMs`, enforcing a 2-hour matching window and minimum cooldown period
 * so repeated 15-minute Cron ticks never send duplicate reports.
 */
export function isReportScheduleDue(
  schedule: ReportScheduleConfig,
  nowMs: number = Date.now(),
): boolean {
  if (!schedule.enabled) return false

  const now = new Date(nowMs)
  const utcHour = now.getUTCHours()

  // Allow target hour and the following hour (+2h grace window)
  const targetHour = Math.min(Math.max(Math.trunc(schedule.hourUtc), 0), 23)
  const hourDiff = (utcHour - targetHour + 24) % 24
  if (hourDiff > 1) {
    return false
  }

  if (schedule.frequency === 'weekly') {
    const targetDow = Math.min(Math.max(Math.trunc(schedule.dayOfWeek), 0), 6)
    if (now.getUTCDay() !== targetDow) {
      return false
    }
    if (
      schedule.lastRunAt &&
      nowMs - schedule.lastRunAt < WEEKLY_MIN_INTERVAL_MS
    ) {
      return false
    }
    return true
  }

  const targetDom = Math.min(Math.max(Math.trunc(schedule.dayOfMonth), 1), 28)
  if (now.getUTCDate() !== targetDom) {
    return false
  }
  if (
    schedule.lastRunAt &&
    nowMs - schedule.lastRunAt < MONTHLY_MIN_INTERVAL_MS
  ) {
    return false
  }
  return true
}
