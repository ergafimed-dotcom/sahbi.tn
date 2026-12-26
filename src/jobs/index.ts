/** Durable jobs: reminder-style scheduled work executed by a protected tick. */

export {
  jobTraceId,
  runDueJobs,
  type DueJob,
  type JobExecutionResult,
  type JobExecutor,
  type JobRunSummary,
  type JobStore,
} from "./runner";
export {
  createReminderExecutor,
  reminderMessageText,
  type ReminderCommitment,
  type ReminderContext,
  type ReminderSentRecord,
} from "./reminder-executor";
export {
  createBackgroundExecutor,
  enqueueBackgroundTask,
  MESSAGES_RETENTION_LIMIT,
  type BackgroundContext,
} from "./background-executor";
export { trimMessagesPerUser, MESSAGES_RETENTION_KEEP } from "./retention";
export { createSupabaseJobStore } from "./supabase-store";
export { createTaskWithReminder, type CreateTaskInput, type CreatedTask } from "./tasks";
export {
  describeRecurrence,
  formatLocalTime,
  nextOccurrence,
  nextOccurrenceDetail,
  normalizeRecurrenceRule,
  prepareRuleForCreation,
  MIN_RECURRENCE_MINUTES,
  WEEKDAY_LABELS,
  type DailyTime,
  type NextOccurrenceDetail,
  type RecurrenceRule,
} from "./recurrence";
export {
  findCityInText,
  nextPrayerOccurrence,
  PRAYER_LABELS,
  PRAYER_NAMES,
  prayerTimesForDate,
  resolveCity,
  TUNISIA_CITIES,
  type PrayerName,
} from "./prayer-times";
export {
  cancelAllRecurringTasks,
  cancelRecurringTasks,
  createRecurringExecutor,
  createRecurringTask,
  enqueueRecurringOccurrence,
  listRecurringTasks,
  recurrenceReminderText,
  type CancelRecurringInput,
  type CreateRecurringTaskInput,
  type CreatedRecurringTask,
  type RecurringContext,
  type RecurringSentRecord,
  type RecurringTask,
} from "./recurring-tasks";
export {
  createReminderSender,
  isWhatsAppSessionWindowError,
  isWithinSessionWindow,
  SESSION_WINDOW_MS,
  type ReminderSender,
  type ReminderSenderConfig,
} from "./reminder-delivery";
export {
  combineReminderTexts,
  createReminderBatchExecutor,
  type ReminderBatchContext,
} from "./reminder-batch";
export {
  composeCheckIn,
  createFollowUpExecutor,
  estimateNextDelayMs,
  FOLLOW_UP_FIRST_DELAY_MS,
  FOLLOW_UP_MAX_CYCLES,
  FOLLOW_UP_QUICK_DELAY_MS,
  FOLLOW_UP_NORMAL_DELAY_MS,
  FOLLOW_UP_SLOW_DELAY_MS,
  type FollowUpContext,
  type FollowUpProgress,
  type FollowUpTarget,
  type FollowUpTargetState,
} from "./follow-up";
export {
  cancelFollowUpJobs,
  createFollowUpScheduleNext,
  FOLLOW_UP_MAX_TICK_MINUTES,
  FOLLOW_UP_TICK_ENV,
  followUpTickMinutes,
  scheduleFollowUp,
  type FollowUpJobInsert,
  type ScheduleFollowUpDeps,
  type ScheduleFollowUpInput,
  type ScheduleFollowUpResult,
} from "./follow-up-queue";
export {
  createFollowUpTargetReader,
  mapCommitmentRow,
  mapJobRow,
  type FollowUpCommitmentRowState,
  type FollowUpJobRowState,
  type FollowUpTargetSource,
} from "./follow-up-store";
