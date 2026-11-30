import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  addLocalCalendarDays,
  createUpcomingOccurrences,
  getTodayScheduleState,
  parseGoalSchedule,
} from '../schedule.mjs';

describe('goal schedule validation', () => {
  it('normalizes selected weekdays and builds a weekday mask', () => {
    const result = parseGoalSchedule({
      weekdays: [5, 1, 3],
      dueTime: '20:00',
      timezone: 'Africa/Lagos',
      startDate: '2026-11-26',
      endDate: '2026-12-26',
    });
    assert.deepEqual(result.schedule.weekdays, [1, 3, 5]);
    assert.equal(result.schedule.weekdayMask, (1 << 1) | (1 << 3) | (1 << 5));
    assert.equal(result.schedule.startDate, '2026-11-26');
    assert.equal(result.schedule.endDate, '2026-12-26');
  });

  it('rejects invalid weekdays, times, timezones, and schedule date ranges', () => {
    const base = { weekdays: [1], dueTime: '20:00', timezone: 'Africa/Lagos', startDate: '2026-11-26', endDate: '2026-12-26' };
    for (const schedule of [
      { ...base, weekdays: [] },
      { ...base, weekdays: [1, 1] },
      { ...base, weekdays: [7] },
      { ...base, dueTime: '24:00' },
      { ...base, timezone: 'Not/A_Zone' },
      { ...base, startDate: '2026-02-30' },
      { ...base, endDate: '2026-11-25' },
    ]) assert.ok(parseGoalSchedule(schedule).error);
  });
});

describe('weekly occurrence generation', () => {
  const schedule = {
    id: 'schedule-1',
    goalId: 'goal-1',
    userId: 'user-1',
    weekdayMask: (1 << 1) | (1 << 3) | (1 << 5),
    dueTime: '20:00',
    timezone: 'Africa/Lagos',
    effectiveFrom: '2026-11-26',
    endDate: '2026-12-31',
  };

  it('creates timezone-aware, idempotency-ready occurrences only on selected days', () => {
    const occurrences = createUpcomingOccurrences(schedule, new Date('2026-11-26T10:00:00Z'), 7);
    assert.deepEqual(occurrences.map(item => item.localDate), ['2026-11-27', '2026-11-30', '2026-12-02']);
    assert.equal(occurrences[0].dueAtUtc.toISOString(), '2026-11-27T19:00:00.000Z');
    assert.ok(occurrences.every(item => item.scheduleId === 'schedule-1'));
  });

  it('creates occurrences only within the inclusive schedule date range', () => {
    const boundedSchedule = { ...schedule, endDate: '2026-11-30' };
    const occurrences = createUpcomingOccurrences(boundedSchedule, new Date('2026-11-26T10:00:00Z'), 14);
    assert.deepEqual(occurrences.map(item => item.localDate), ['2026-11-27', '2026-11-30']);
  });

  it('advances calendar dates without drifting across month boundaries', () => {
    assert.equal(addLocalCalendarDays('2026-12-31', 1), '2027-01-01');
  });

  it('moves a nonexistent spring-forward cutoff to the first valid local minute', () => {
    const daylightSchedule = {
      ...schedule,
      weekdayMask: 1 << 0,
      dueTime: '02:30',
      timezone: 'America/Los_Angeles',
      effectiveFrom: '2026-03-08',
      endDate: '2026-03-08',
    };
    const [occurrence] = createUpcomingOccurrences(daylightSchedule, new Date('2026-03-08T08:00:00Z'), 1);
    assert.equal(occurrence.dueAtUtc.toISOString(), '2026-03-08T10:00:00.000Z');
  });

  it('uses the later instant for an ambiguous fall-back cutoff', () => {
    const daylightSchedule = {
      ...schedule,
      weekdayMask: 1 << 0,
      dueTime: '01:30',
      timezone: 'America/Los_Angeles',
      effectiveFrom: '2026-11-01',
      endDate: '2026-11-01',
    };
    const [occurrence] = createUpcomingOccurrences(daylightSchedule, new Date('2026-11-01T08:00:00Z'), 1);
    assert.equal(occurrence.dueAtUtc.toISOString(), '2026-11-01T09:30:00.000Z');
  });
});

describe('today schedule states', () => {
  const schedule = { dueTime: '20:00', timezone: 'Africa/Lagos' };
  const occurrence = { id: 'occurrence-1', exemption_state: 'none' };

  it('shows due today before the user-selected local cutoff', () => {
    assert.equal(getTodayScheduleState(schedule, occurrence, [], new Date('2026-11-26T18:59:00Z')).state, 'due_today');
  });

  it('shows past due without recording a miss after the cutoff', () => {
    assert.equal(getTodayScheduleState(schedule, occurrence, [], new Date('2026-11-26T19:00:00Z')).state, 'past_due');
  });

  it('keeps rest days separate from missed or overdue states', () => {
    assert.equal(getTodayScheduleState(schedule, null, [], new Date('2026-11-26T10:00:00Z')).state, 'rest_day');
  });

  it('labels dates outside the inclusive schedule window without recording a miss', () => {
    const boundedSchedule = { ...schedule, effectiveFrom: '2026-11-27', endDate: '2026-11-27' };
    assert.equal(getTodayScheduleState(boundedSchedule, null, [], new Date('2026-11-26T10:00:00Z')).state, 'not_started');
    assert.equal(getTodayScheduleState(boundedSchedule, null, [], new Date('2026-11-28T10:00:00Z')).state, 'ended');
    const checkIn = { state: 'submitted', submitted_at: new Date('2026-11-28T10:00:00Z') };
    const endedState = getTodayScheduleState(boundedSchedule, occurrence, [checkIn], new Date('2026-11-28T10:00:00Z'));
    assert.equal(endedState.state, 'extra_waiting_review');
    assert.equal(endedState.occurrenceId, null);
  });

  it('shows server-recorded review results ahead of a schedule cutoff', () => {
    const checkIn = { state: 'submitted', submitted_at: new Date('2026-11-26T10:00:00Z') };
    assert.equal(getTodayScheduleState(schedule, occurrence, [checkIn], new Date('2026-11-26T19:30:00Z')).state, 'waiting_review');
    assert.equal(getTodayScheduleState(schedule, null, [checkIn], new Date('2026-11-26T10:00:00Z')).state, 'extra_waiting_review');
  });
});
