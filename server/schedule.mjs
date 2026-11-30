import { randomUUID } from 'node:crypto';

const weekdayNumbers = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function isCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1000 || year > 9999) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function parseGoalSchedule(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'Add a weekly schedule.' };
  const { weekdays, dueTime, timezone, startDate, endDate } = input;
  if (!Array.isArray(weekdays) || weekdays.length < 1 || weekdays.length > 7 ||
      weekdays.some(day => !Number.isInteger(day) || day < 0 || day > 6) ||
      new Set(weekdays).size !== weekdays.length) {
    return { error: 'Choose one or more different days of the week.' };
  }
  if (typeof dueTime !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(dueTime)) {
    return { error: 'Choose a valid local check-in time.' };
  }
  if (typeof timezone !== 'string' || timezone.length > 80) return { error: 'Choose a valid timezone.' };
  try { new Intl.DateTimeFormat('en', { timeZone: timezone }); }
  catch { return { error: 'Choose a valid timezone.' }; }
  const normalizedEndDate = endDate === null || endDate === '' ? null : endDate;
  if (!isCalendarDate(startDate) || (normalizedEndDate !== null && !isCalendarDate(normalizedEndDate))) {
    return { error: 'Choose a valid schedule start and end date.' };
  }
  if (normalizedEndDate && normalizedEndDate < startDate) return { error: 'Schedule end date must be on or after its start date.' };

  const normalizedDays = [...weekdays].sort((a, b) => a - b);
  return {
    schedule: {
      weekdays: normalizedDays,
      weekdayMask: normalizedDays.reduce((mask, day) => mask | (1 << day), 0),
      dueTime,
      timezone,
      startDate,
      endDate: normalizedEndDate,
    },
  };
}

function zonedParts(date, timezone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date).map(part => [part.type, part.value]));
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: weekdayNumbers[parts.weekday],
    time: `${parts.hour}:${parts.minute}`,
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

export function addLocalCalendarDays(localDate, days) {
  const [year, month, day] = localDate.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days, 12))
    .toISOString()
    .slice(0, 10);
}

function localDateTimeToUtc(localDate, localTime, timezone) {
  const [year, month, day] = localDate.split('-').map(Number);
  const [hour, minute] = localTime.split(':').map(Number);
  const target = Date.UTC(year, month - 1, day, hour, minute);
  const offsets = new Set();

  for (const hours of [-36, -24, -12, 0, 12, 24, 36]) {
    const instant = target + hours * 60 * 60 * 1000;
    const local = zonedParts(new Date(instant), timezone);
    const representedAsUtc = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
    offsets.add(representedAsUtc - Math.floor(instant / 60000) * 60000);
  }

  for (let minuteOffset = 0; minuteOffset <= 180; minuteOffset += 1) {
    const adjustedTarget = target + minuteOffset * 60000;
    const candidates = [...offsets]
      .map(offset => adjustedTarget - offset)
      .filter(instant => {
        const local = zonedParts(new Date(instant), timezone);
        const expected = new Date(adjustedTarget);
        return local.year === expected.getUTCFullYear() &&
          local.month === expected.getUTCMonth() + 1 &&
          local.day === expected.getUTCDate() &&
          local.hour === expected.getUTCHours() &&
          local.minute === expected.getUTCMinutes();
      });

    if (candidates.length) {
      // On a repeated DST hour, use the later instant so the displayed local cutoff is honored.
      return new Date(Math.max(...candidates));
    }
  }
  throw new RangeError('Could not resolve the scheduled local time in its timezone.');
}

export function createUpcomingOccurrences(schedule, now = new Date(), days = 14) {
  const today = zonedParts(now, schedule.timezone).date;
  const start = schedule.effectiveFrom > today ? schedule.effectiveFrom : today;
  const occurrences = [];
  for (let offset = 0; offset < days; offset += 1) {
    const localDate = addLocalCalendarDays(today, offset);
    if (schedule.endDate && localDate > schedule.endDate) break;
    if (localDate < start) continue;
    const [year, month, day] = localDate.split('-').map(Number);
    const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    if (!(schedule.weekdayMask & (1 << weekday))) continue;
    occurrences.push({
      id: randomUUID(),
      scheduleId: schedule.id,
      goalId: schedule.goalId,
      userId: schedule.userId,
      localDate,
      dueAtUtc: localDateTimeToUtc(localDate, schedule.dueTime, schedule.timezone),
      timezone: schedule.timezone,
    });
  }
  return occurrences;
}

function localSubmissionDate(submittedAt, timezone) {
  const date = submittedAt instanceof Date ? submittedAt : new Date(submittedAt);
  if (Number.isNaN(date.getTime())) return null;
  return zonedParts(date, timezone).date;
}

export function getTodayScheduleState(schedule, occurrence, checkIns, now = new Date(), goalStatus = 'active') {
  if (!schedule) return null;
  const localNow = zonedParts(now, schedule.timezone);
  const inDateRange = (!schedule.effectiveFrom || localNow.date >= schedule.effectiveFrom) &&
    (!schedule.endDate || localNow.date <= schedule.endDate);
  const scheduledOccurrence = inDateRange ? occurrence : null;
  const todayCheckIns = checkIns
    .filter(checkIn => localSubmissionDate(checkIn.submitted_at, schedule.timezone) === localNow.date)
    .sort((left, right) => new Date(right.submitted_at).getTime() - new Date(left.submitted_at).getTime());
  const latest = todayCheckIns[0];
  const isScheduledToday = Boolean(scheduledOccurrence);

  if (latest) {
    const prefix = isScheduledToday ? '' : 'extra_';
    const state = latest.state === 'confirmed'
      ? `${prefix}confirmed`
      : latest.state === 'correction_requested'
        ? `${prefix}correction_requested`
        : `${prefix}waiting_review`;
    return { state, occurrenceId: scheduledOccurrence?.id || null, localDate: localNow.date };
  }
  if (goalStatus === 'paused') return { state: 'paused', occurrenceId: scheduledOccurrence?.id || null, localDate: localNow.date };
  if (schedule.effectiveFrom && localNow.date < schedule.effectiveFrom) return { state: 'not_started', occurrenceId: null, localDate: localNow.date };
  if (schedule.endDate && localNow.date > schedule.endDate) return { state: 'ended', occurrenceId: null, localDate: localNow.date };
  if (!scheduledOccurrence) return { state: 'rest_day', occurrenceId: null, localDate: localNow.date };
  if (scheduledOccurrence.exemption_state !== 'none') return { state: 'exempt', occurrenceId: scheduledOccurrence.id, localDate: localNow.date };
  return {
    state: localNow.time >= schedule.dueTime ? 'past_due' : 'due_today',
    occurrenceId: scheduledOccurrence.id,
    localDate: localNow.date,
  };
}

export function localDateFor(date, timezone) {
  return zonedParts(date instanceof Date ? date : new Date(date), timezone).date;
}
