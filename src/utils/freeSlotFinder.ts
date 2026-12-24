import {
  GRID_END_HOUR,
  doesBlockMatchDay,
  parseBlockTimeToMinutes,
  toISODateString,
} from '../lib/timeUtils';
import type { GroupWeekScheduleBlock } from '../types/schedule';

export interface FreeSlot {
  date: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
  duration_minutes: number;
  available_count: number;
  total_count: number;
}

export function getVietnamNow(): { todayStr: string; nowHm: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const todayStr = `${values.year}-${values.month}-${values.day}`;
  const nowHm = `${values.hour?.padStart(2, '0')}:${values.minute?.padStart(2, '0')}`;
  return { todayStr, nowHm };
}

export function filterFutureFreeSlots(slots: FreeSlot[]): FreeSlot[] {
  const { todayStr, nowHm } = getVietnamNow();
  return slots
    .filter((slot) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(slot.date)) return false;
      if (slot.date < todayStr) return false;
      if (slot.date === todayStr && slot.end_time <= nowHm) return false;
      return true;
    })
    .sort((a, b) =>
      `${a.date} ${a.start_time}`.localeCompare(`${b.date} ${b.start_time}`)
    );
}

function minutesToTime(totalMinutes: number): string {
  const safe = Math.max(0, Math.min(GRID_END_HOUR * 60, totalMinutes));
  return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
}

export function findFreeSlots(params: {
  weekStart: Date;
  events: GroupWeekScheduleBlock[];
  selectedMemberIds: Set<string>;
  startHour?: number;
  endHour?: number;
  minDurationMinutes?: number;
}): FreeSlot[] {
  const {
    weekStart,
    events,
    selectedMemberIds,
    startHour = 6,
    endHour = GRID_END_HOUR,
    minDurationMinutes = 30,
  } = params;

  if (selectedMemberIds.size === 0) return [];

  const gridStart = startHour * 60;
  const gridEnd = Math.min(endHour, GRID_END_HOUR) * 60;
  const step = 30;
  const result: FreeSlot[] = [];

  for (let dayIndex = 0; dayIndex < 7; dayIndex += 1) {
    const day = new Date(weekStart);
    day.setHours(12, 0, 0, 0);
    day.setDate(weekStart.getDate() + dayIndex);
    const date = toISODateString(day);
    const dayOfWeek = day.getDay() === 0 ? 7 : day.getDay();

    for (let start = gridStart; start < gridEnd;) {
      const next = start + step;
      let available = 0;

      for (const memberId of selectedMemberIds) {
        const isBusy = events.some((event) => {
          if (event.user_id !== memberId) return false;
          if (event.status !== 'busy' && event.status !== 'tentative') return false;

          if (!doesBlockMatchDay(event, day)) return false;

          const eventStart = parseBlockTimeToMinutes(event.start_time);
          const eventEnd = parseBlockTimeToMinutes(event.end_time);
          if (eventStart === null || eventEnd === null) return false;
          return eventStart < next && eventEnd > start;
        });
        if (!isBusy) available += 1;
      }

      let end = next;
      while (end < gridEnd) {
        let continuedAvailable = 0;
        for (const memberId of selectedMemberIds) {
          const isBusy = events.some((event) => {
            if (event.user_id !== memberId) return false;
            if (event.status !== 'busy' && event.status !== 'tentative') return false;
            if (!doesBlockMatchDay(event, day)) return false;
            const eventStart = parseBlockTimeToMinutes(event.start_time);
            const eventEnd = parseBlockTimeToMinutes(event.end_time);
            return eventStart !== null && eventEnd !== null &&
              eventStart < end + step && eventEnd > end;
          });
          if (!isBusy) continuedAvailable += 1;
        }
        if (continuedAvailable !== available) break;
        end += step;
      }

      if (end - start >= minDurationMinutes && available > 0) {
        result.push({
          date,
          day_of_week: dayOfWeek,
          start_time: minutesToTime(start),
          end_time: minutesToTime(end),
          duration_minutes: end - start,
          available_count: available,
          total_count: selectedMemberIds.size,
        });
      }
      start = end;
    }
  }

  return filterFutureFreeSlots(result);
}
