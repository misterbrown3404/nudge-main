import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { addLocalCalendarDays } from '../schedule.mjs';
import { buildGoalLeaderboard } from '../leaderboard.mjs';

const now = new Date('2026-11-30T12:00:00.000Z');
const owner = { id: 'owner', name: 'Alex', role: 'owner', leaderboard_opt_in: 1 };
const participant = { id: 'participant', name: 'Blair', role: 'participant', leaderboard_opt_in: 1 };
const schedules = [owner, participant].map(member => ({
  user_id: member.id, timezone: 'Africa/Lagos', effective_from: '2026-01-01', effective_to: null, version: 1,
}));

function occurrencesFor(userId, offsets, overrides = {}) {
  return offsets.map((offset, index) => ({
    id: `${userId}-${index}`,
    user_id: userId,
    local_date: addLocalCalendarDays('2026-11-30', -offset),
    exemption_state: overrides[index]?.exemption_state || 'none',
  }));
}

function checkIn(occurrenceId, state, dispute_status = 'none', submitted_at = '2026-11-30T10:00:00.000Z') {
  return { occurrence_id: occurrenceId, state, dispute_status, submitted_at };
}

describe('goal leaderboard calculation', () => {
  it('ranks only opted-in qualifying participants and gives exact ties shared ranks', () => {
    const ownerOccurrences = occurrencesFor(owner.id, [7, 12, 17, 21]);
    const participantOccurrences = occurrencesFor(participant.id, [7, 12, 17, 21]);
    const result = buildGoalLeaderboard({
      members: [owner, participant, { id: 'reviewer', name: 'Reviewer', role: 'reviewer', leaderboard_opt_in: 1 }, { id: 'hidden', name: 'Hidden', role: 'participant', leaderboard_opt_in: 0 }],
      schedules: [...schedules, { user_id: 'reviewer', timezone: 'Africa/Lagos', effective_from: '2026-01-01', version: 1 }],
      occurrences: [...ownerOccurrences, ...participantOccurrences, ...occurrencesFor('hidden', [7, 12, 17, 21])],
      checkIns: [...ownerOccurrences, ...participantOccurrences].map(occurrence => checkIn(occurrence.id, 'confirmed')),
      now,
    });
    assert.equal(result.available, true);
    assert.deepEqual(result.entries.map(entry => ({ name: entry.name, scorePercent: entry.scorePercent, rank: entry.rank })), [
      { name: 'Alex', scorePercent: 100, rank: 1 },
      { name: 'Blair', scorePercent: 100, rank: 1 },
    ]);
    assert.equal(result.entries.some(entry => entry.name === 'Reviewer' || entry.name === 'Hidden'), false);
  });

  it('withholds pending reviews and disputes, counts corrections and no-submission as zero, and excludes exemptions', () => {
    const records = occurrencesFor(owner.id, [7, 10, 14, 17, 21, 24, 25], {
      2: { exemption_state: 'freeze' },
    });
    const result = buildGoalLeaderboard({
      members: [owner, participant],
      schedules,
      occurrences: [...records, ...occurrencesFor(participant.id, [7, 12, 17, 21])],
      checkIns: [
        checkIn(records[0].id, 'confirmed'),
        checkIn(records[1].id, 'confirmed', 'none', '2026-11-30T09:00:00.000Z'),
        checkIn(records[1].id, 'correction_requested'),
        checkIn(records[3].id, 'submitted'),
        checkIn(records[4].id, 'confirmed'),
        checkIn(records[5].id, 'confirmed', 'open'),
        ...occurrencesFor(participant.id, [7, 12, 17, 21]).map(occurrence => checkIn(occurrence.id, 'confirmed')),
      ],
      now,
    });
    const alex = result.entries.find(entry => entry.memberId === owner.id);
    assert.equal(alex.eligibleOccurrences, 4);
    assert.equal(alex.confirmedOccurrences, 2);
    assert.equal(alex.scorePercent, 50);
  });

  it('applies per-timezone maturity and rolling windows, and hides standings until two qualify', () => {
    const records = occurrencesFor(owner.id, [7, 12, 17, 21]);
    const nearBoundary = { ...participant, id: 'tokyo', name: 'Tokyo', leaderboard_opt_in: 1 };
    const tokyoSchedule = { user_id: 'tokyo', timezone: 'Asia/Tokyo', effective_from: '2026-01-01', effective_to: null, version: 1 };
    const tokyoRecords = occurrencesFor('tokyo', [6, 12, 17, 21]);
    const oneQualified = buildGoalLeaderboard({
      members: [owner, participant], schedules, occurrences: records,
      checkIns: records.map(occurrence => checkIn(occurrence.id, 'confirmed')),
      now,
    });
    assert.equal(oneQualified.available, false);
    assert.deepEqual(oneQualified.entries, []);

    const west = { ...participant, id: 'west', name: 'West' };
    const westSchedule = { user_id: 'west', timezone: 'America/Los_Angeles', effective_from: '2026-01-01', effective_to: null, version: 1 };
    const westRecords = occurrencesFor('west', [6, 12, 17, 21]);
    const boundary = buildGoalLeaderboard({
      members: [nearBoundary, owner, west], schedules: [...schedules, tokyoSchedule, westSchedule],
      occurrences: [...records, ...westRecords, ...tokyoRecords],
      checkIns: [...records, ...westRecords, ...tokyoRecords].map(occurrence => checkIn(occurrence.id, 'confirmed')),
      now: new Date('2026-11-30T23:30:00.000Z'),
    });
    assert.equal(boundary.entries.some(entry => entry.memberId === 'tokyo'), true, 'Tokyo has reached its seventh local calendar day');
    assert.equal(boundary.entries.some(entry => entry.memberId === 'west'), false, 'the same occurrence is only six local calendar days old in Los Angeles');
  });
});
