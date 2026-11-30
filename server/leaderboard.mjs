import { addLocalCalendarDays, localDateFor } from './schedule.mjs';

export const leaderboardRules = Object.freeze({
  windowDays: 28,
  maturityDays: 7,
  minimumOccurrences: 4,
  minimumSpanDays: 14,
  minimumQualifyingMembers: 2,
});

function scheduleTimezoneForMember(schedules, userId, now) {
  const memberSchedules = schedules
    .filter(schedule => schedule.user_id === userId)
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from) || Number(b.version) - Number(a.version));
  let latestPastTimezone = null;
  for (const schedule of memberSchedules) {
    let today;
    try { today = localDateFor(now, schedule.timezone); }
    catch { continue; }
    if (schedule.effective_from > today) continue;
    if (!latestPastTimezone) latestPastTimezone = schedule.timezone;
    if (!schedule.effective_to || schedule.effective_to >= today) return schedule.timezone;
  }
  return latestPastTimezone;
}

function latestCheckInByOccurrence(checkIns) {
  const latest = new Map();
  for (const checkIn of checkIns) {
    if (!checkIn.occurrence_id) continue;
    const prior = latest.get(checkIn.occurrence_id);
    const submittedAt = new Date(checkIn.submitted_at).getTime();
    const priorSubmittedAt = prior ? new Date(prior.submitted_at).getTime() : -Infinity;
    if (!prior || submittedAt > priorSubmittedAt ||
        (submittedAt === priorSubmittedAt && String(checkIn.id || '') > String(prior.id || ''))) {
      latest.set(checkIn.occurrence_id, checkIn);
    }
  }
  return latest;
}

function compareScores(a, b) {
  return b.confirmedOccurrences * a.eligibleOccurrences - a.confirmedOccurrences * b.eligibleOccurrences;
}

function sameScore(a, b) {
  return a.confirmedOccurrences * b.eligibleOccurrences === b.confirmedOccurrences * a.eligibleOccurrences;
}

export function buildGoalLeaderboard({ members, schedules, occurrences, checkIns, now = new Date() }) {
  const checkInsByOccurrence = latestCheckInByOccurrence(checkIns);
  const qualified = [];

  for (const member of members) {
    if (!member.leaderboard_opt_in || !['owner', 'participant'].includes(member.role)) continue;
    const timezone = scheduleTimezoneForMember(schedules, member.id, now);
    if (!timezone) continue;
    const today = localDateFor(now, timezone);
    const firstDate = addLocalCalendarDays(today, -(leaderboardRules.windowDays - 1));
    const maturedThrough = addLocalCalendarDays(today, -leaderboardRules.maturityDays);
    const eligibleDates = [];
    let eligibleOccurrences = 0;
    let confirmedOccurrences = 0;

    for (const occurrence of occurrences) {
      if (occurrence.user_id !== member.id || occurrence.exemption_state !== 'none') continue;
      if (occurrence.local_date < firstDate || occurrence.local_date > maturedThrough) continue;
      const checkIn = checkInsByOccurrence.get(occurrence.id);
      if (checkIn && (checkIn.dispute_status === 'open' || checkIn.state === 'submitted')) continue;
      if (checkIn && !['confirmed', 'correction_requested'].includes(checkIn.state)) continue;
      eligibleOccurrences += 1;
      eligibleDates.push(occurrence.local_date);
      if (checkIn?.state === 'confirmed') confirmedOccurrences += 1;
    }

    if (eligibleOccurrences < leaderboardRules.minimumOccurrences) continue;
    eligibleDates.sort();
    const span = (Date.parse(`${eligibleDates.at(-1)}T00:00:00Z`) - Date.parse(`${eligibleDates[0]}T00:00:00Z`)) / 86400000;
    if (span < leaderboardRules.minimumSpanDays) continue;
    qualified.push({
      memberId: member.id,
      name: member.name,
      confirmedOccurrences,
      eligibleOccurrences,
      scorePercent: Math.round((confirmedOccurrences / eligibleOccurrences) * 10000) / 100,
    });
  }

  qualified.sort((a, b) => compareScores(a, b) || a.name.localeCompare(b.name));
  let previous = null;
  for (let index = 0; index < qualified.length; index += 1) {
    const entry = qualified[index];
    entry.rank = previous && sameScore(previous, entry) ? previous.rank : index + 1;
    previous = entry;
  }

  const available = qualified.length >= leaderboardRules.minimumQualifyingMembers;
  return {
    available,
    status: available ? 'available' : 'insufficient_eligible_members',
    requiredQualifyingMembers: leaderboardRules.minimumQualifyingMembers,
    entries: available ? qualified : [],
  };
}
