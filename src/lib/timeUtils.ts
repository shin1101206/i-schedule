import {
  addDays,
  differenceInMinutes,
  format,
  isSameDay,
  isToday,
  parseISO,
  startOfDay,
  startOfWeek,
} from 'date-fns';
import { vi } from 'date-fns/locale';
import type { FreeSlotRecommendation, GroupWeekScheduleBlock, HeatmapStyle, TimeSlot } from '../types/schedule';

export const GRID_START_HOUR = 6;
export const GRID_END_HOUR = 22;
export const SLOT_DURATION_MINUTES = 30;
export const TOTAL_GRID_MINUTES = (GRID_END_HOUR - GRID_START_HOUR) * 60;

/**
 * Lấy ngày Thứ 2 đầu tuần (weekStartsOn = 1).
 */
export function getWeekStart(date: Date = new Date()): Date {
  return startOfDay(startOfWeek(date, { weekStartsOn: 1 }));
}

/**
 * Trả về mảng 7 ngày từ Thứ 2 đến Chủ Nhật.
 */
export function getWeekDays(weekStart: Date): Date[] {
  const monday = getWeekStart(weekStart);
  return Array.from({ length: 7 }, (_, index) => addDays(monday, index));
}

/**
 * Chuyển ngày sang chuỗi yyyy-MM-dd dùng làm tham số RPC và query key.
 */
export function toISODateString(date: Date): string {
  return format(date, 'yyyy-MM-dd');
}

/**
 * Nhãn khoảng tuần hiển thị trên TopBar (VD: "21/12 – 27/12/2026").
 */
export function formatWeekRangeLabel(weekStart: Date): string {
  const monday = getWeekStart(weekStart);
  const sunday = addDays(monday, 6);
  if (monday.getFullYear() === sunday.getFullYear()) {
    return `${format(monday, 'dd/MM', { locale: vi })} – ${format(sunday, 'dd/MM/yyyy', { locale: vi })}`;
  }
  return `${format(monday, 'dd/MM/yyyy', { locale: vi })} – ${format(sunday, 'dd/MM/yyyy', { locale: vi })}`;
}

const WEEKDAY_SHORT_LABELS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'] as const;

export function getDayHeaderMeta(date: Date, dayIndex: number) {
  return {
    shortLabel: WEEKDAY_SHORT_LABELS[dayIndex] ?? format(date, 'EEE', { locale: vi }),
    dateLabel: format(date, 'dd/MM'),
    isToday: isToday(date),
  };
}

/**
 * Sinh các khung giờ 30 phút từ 06:00 đến 22:00 (mỗi phần tử là mốc bắt đầu của 1 ô 30 phút,
 * dừng ở 21:30 để phủ trọn khoảng 06:00–22:00 = 32 slot).
 */
export function generateTimeSlots(
  startHour: number = GRID_START_HOUR,
  endHour: number = GRID_END_HOUR,
  stepMinutes: number = SLOT_DURATION_MINUTES
): TimeSlot[] {
  const slots: TimeSlot[] = [];
  const startTotal = startHour * 60;
  const endTotal = endHour * 60;
  let index = 0;

  for (let minutes = startTotal; minutes < endTotal; minutes += stepMinutes) {
    const hour = Math.floor(minutes / 60);
    const minute = minutes % 60;
    slots.push({
      index,
      label: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
      hour,
      minute,
      minutesFromMidnight: minutes,
      isHourStart: minute === 0,
    });
    index += 1;
  }

  return slots;
}

/**
 * Ánh xạ tỷ lệ % bận (0 -> 100) sang style màu heatmap 4 mức:
 * Xanh nhạt (0% - tất cả rảnh) -> Vàng (ít bận) -> Cam (khá bận) -> Đỏ (rất bận).
 */
export function getHeatmapStyle(busyPercent: number): HeatmapStyle {
  const clamped = Math.max(0, Math.min(100, busyPercent));

  if (clamped === 0) {
    return {
       bgClass: 'bg-slate-50 hover:bg-slate-100',
       borderClass: 'border-slate-200',
       textClass: 'text-slate-500',
      label: 'Tất cả rảnh',
    };
  }
  if (clamped <= 40) {
    return {
      bgClass: 'bg-amber-100/90 hover:bg-amber-200/90',
      borderClass: 'border-amber-200',
      textClass: 'text-amber-800',
      label: 'Ít bận',
    };
  }
  if (clamped <= 75) {
    return {
      bgClass: 'bg-orange-200/85 hover:bg-orange-300/85',
      borderClass: 'border-orange-300',
      textClass: 'text-orange-900',
      label: 'Khá bận',
    };
  }
  return {
    bgClass: 'bg-rose-200/95 hover:bg-rose-300/90',
    borderClass: 'border-rose-300',
    textClass: 'text-rose-900',
    label: 'Rất bận',
  };
}

/**
 * Định dạng số phút tính từ 00:00 sang chuỗi HH:mm.
 */
export function minutesToTimeLabel(totalMinutes: number): string {
  const safe = Math.max(0, Math.min(24 * 60, totalMinutes));
  const hour = Math.floor(safe / 60);
  const minute = safe % 60;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/**
 * Chuyển chuỗi HH:mm sang số phút từ 00:00.
 */
export function timeLabelToMinutes(timeLabel: string): number {
  const match = timeLabel.trim().match(/^([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/);
  if (!match) return 0;
  const h = Number.parseInt(match[1], 10);
  const m = Number.parseInt(match[2], 10);
  return h * 60 + m;
}

/**
 * Ghép ngày và giờ địa phương thành chuỗi local, không tạo/định dạng timestamp UTC.
 */
export function buildLocalDateTimeIso(dateStr: string, timeStr: string): string {
  const normalized = /^([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(timeStr.trim());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !normalized) {
    throw new Error('Định dạng ngày hoặc giờ không hợp lệ.');
  }
  return `${dateStr}T${normalized[1].padStart(2, '0')}:${normalized[2]}:00`;
}

/**
 * Lấy day_of_week theo chuẩn 1 = Thứ 2 ... 7 = Chủ Nhật.
 */
export function getIsoDayOfWeek(date: Date): number {
  const jsDay = date.getDay(); // 0 = CN, 1 = T2 ... 6 = T7
  return jsDay === 0 ? 7 : jsDay;
}

/**
 * Tính nhãn hiển thị đã được che riêng tư cho 1 block.
 */
export function getMaskedBlockTitle(block: GroupWeekScheduleBlock): string {
  if (block.is_own) {
    return block.title?.trim() || 'Lịch bận';
  }
  if (block.display_title?.trim()) {
    return block.display_title.trim();
  }
  if (block.visibility === 'group' && block.title?.trim()) {
    return block.title.trim();
  }
  return 'Bận (Riêng tư)';
}

/**
 * Tìm Top 3 khung giờ rảnh tốt nhất trong tuần (liên tục >= 60 phút, ưu tiên đủ thành viên
 * được chọn và ưu tiên giờ thuận tiện 08:00–22:00).
 */
export function findTopFreeSlots(params: {
  weekDays: Date[];
  timeSlots: TimeSlot[];
  blocks: GroupWeekScheduleBlock[];
  selectedUserIds: Set<string>;
  minDurationMinutes?: number;
  limit?: number;
}): FreeSlotRecommendation[] {
  const {
    weekDays,
    timeSlots,
    blocks,
    selectedUserIds,
    minDurationMinutes = 60,
    limit = 3,
  } = params;

  const totalSelected = selectedUserIds.size;
  if (totalSelected === 0) return [];

  const relevantBlocks = blocks.filter(
    (b) =>
      selectedUserIds.has(b.user_id) &&
      (b.status === 'busy' || b.status === 'tentative')
  );

  const candidates: FreeSlotRecommendation[] = [];

  for (let dayIndex = 0; dayIndex < weekDays.length; dayIndex += 1) {
    const day = weekDays[dayIndex];
    const header = getDayHeaderMeta(day, dayIndex);

    // Đếm số thành viên rảnh ở từng slot 30 phút
    const slotFreeCounts = timeSlots.map((slot) => {
      const busyIds = new Set<string>();
      for (const block of relevantBlocks) {
        if (doesBlockCoverSlot(block.start_time, block.end_time, day, slot.minutesFromMidnight, block)) {
          busyIds.add(block.user_id);
        }
      }
      return Math.max(0, totalSelected - busyIds.size);
    });

    // Gom các đoạn liên tục theo cùng mức số người rảnh (ưu tiên 100% rảnh trước)
    let startIdx = 0;
    while (startIdx < timeSlots.length) {
      const targetFree = slotFreeCounts[startIdx];
      let endIdx = startIdx;
      while (
        endIdx + 1 < timeSlots.length &&
        slotFreeCounts[endIdx + 1] === targetFree
      ) {
        endIdx += 1;
      }

      const startMinutes = timeSlots[startIdx].minutesFromMidnight;
      const endMinutes = timeSlots[endIdx].minutesFromMidnight + SLOT_DURATION_MINUTES;
      const durationMinutes = endMinutes - startMinutes;

      if (durationMinutes >= minDurationMinutes && targetFree > 0) {
        // Điểm ưu tiên:
        // 1. Đủ 100% thành viên rảnh -> thưởng điểm rất lớn
        // 2. Tỷ lệ người rảnh
        // 3. Khung giờ đẹp (08:00–21:30) tránh sáng sớm/quá khuya
        // 4. Độ dài hợp lý (tối đa thưởng cho ~180 phút để không thiên lệch ngày trống cả ngày)
        const allFreeBonus = targetFree === totalSelected ? 1000 : 0;
        const ratioScore = (targetFree / totalSelected) * 500;
        const pleasantStart = startMinutes >= 8 * 60 && startMinutes <= 20 * 60 ? 80 : 0;
        const pleasantEnd = endMinutes <= 22 * 60 ? 40 : 0;
        const afternoonBonus = startMinutes >= 13 * 60 + 30 && startMinutes <= 19 * 60 ? 25 : 0;
        const durationScore = Math.min(durationMinutes, 180) * 0.4;

        // Nếu khoảng quá dài (vd cả ngày), đề xuất gọn khung bắt đầu đẹp nhất (>= 60 phút)
        candidates.push({
          id: `${dayIndex}-${startMinutes}-${endMinutes}`,
          dayIndex,
          day,
          dayLabel: header.shortLabel,
          dateLabel: header.dateLabel,
          startMinutes,
          endMinutes,
          startLabel: minutesToTimeLabel(startMinutes),
          endLabel: minutesToTimeLabel(endMinutes),
          durationMinutes,
          freeCount: targetFree,
          totalSelected,
          score: allFreeBonus + ratioScore + pleasantStart + pleasantEnd + afternoonBonus + durationScore,
        });
      }

      startIdx = endIdx + 1;
    }
  }

  candidates.sort((a, b) => b.score - a.score || b.durationMinutes - a.durationMinutes);

  // Chọn đa dạng theo ngày trước (tối đa 1 khoảng/ngày nếu còn lựa chọn khác) để Top 3 hữu ích hơn
  const picked: FreeSlotRecommendation[] = [];
  const usedDays = new Set<number>();

  for (const item of candidates) {
    if (picked.length >= limit) break;
    if (!usedDays.has(item.dayIndex)) {
      picked.push(item);
      usedDays.add(item.dayIndex);
    }
  }
  if (picked.length < limit) {
    for (const item of candidates) {
      if (picked.length >= limit) break;
      if (!picked.some((p) => p.id === item.id)) {
        picked.push(item);
      }
    }
  }

  return picked;
}

const PURE_TIME_REGEX = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;

/**
 * Chuẩn hóa chuỗi giờ sang định dạng PostgreSQL `time`: "HH:mm:ss" theo giờ địa phương
 * (Asia/Ho_Chi_Minh). Tuyệt đối KHÔNG gọi `.toISOString()` cho cột `time`.
 */
export function normalizeTimeHHmmss(timeStr: string): string {
  const trimmed = timeStr.trim();
  const match = trimmed.match(PURE_TIME_REGEX);
  if (!match) {
    throw new Error(`Định dạng giờ không hợp lệ: "${timeStr}". Cần dạng HH:mm hoặc HH:mm:ss.`);
  }
  const hour = Number.parseInt(match[1], 10);
  const minute = Number.parseInt(match[2], 10);
  const second = match[3] ? Number.parseInt(match[3], 10) : 0;

  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
    throw new Error(`Giá trị giờ nằm ngoài phạm vi hợp lệ: "${timeStr}".`);
  }

  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}`;
}

/**
 * Trích xuất số phút tính từ 00:00 từ cả chuỗi `time` ("15:30:00") lẫn ISO timestamp.
 */
export function parseBlockTimeToMinutes(value: string): number | null {
  const trimmed = value.trim();
  const pureMatch = trimmed.match(PURE_TIME_REGEX);
  if (pureMatch) {
    const h = Number.parseInt(pureMatch[1], 10);
    const m = Number.parseInt(pureMatch[2], 10);
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) return h * 60 + m;
    return null;
  }
  const parsed = parseISO(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.getHours() * 60 + parsed.getMinutes();
}

/**
 * Kiểm tra block (dạng `time` hoặc ISO timestamp) có thuộc ngày `day` hay không.
 */
export function doesBlockMatchDay(
  block: {
    start_time: string;
    end_time: string;
    is_recurring?: boolean;
    day_of_week?: number | null;
    specific_date?: string | null;
    occurrence_date?: string | null;
    event_date?: string | null;
  },
  day: Date
): boolean {
  const dayStr = toISODateString(day);
  if (block.event_date && /^\d{4}-\d{2}-\d{2}/.test(block.event_date)) {
    return block.event_date.slice(0, 10) === dayStr;
  }
  if (block.occurrence_date) return block.occurrence_date === dayStr;
  if (block.is_recurring && typeof block.day_of_week === 'number') {
    return block.day_of_week === getIsoDayOfWeek(day);
  }
  if (block.specific_date) return block.specific_date === dayStr;

  // Fallback nếu RPC trả về ISO timestamp thay vì kiểu `time` thuần
  if (!PURE_TIME_REGEX.test(block.start_time.trim())) {
    const start = parseISO(block.start_time);
    const end = parseISO(block.end_time);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return false;
    const dayStart = startOfDay(day);
    const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60_000);
    return isSameDay(start, day) || isSameDay(end, day) || (start < dayStart && end >= dayEnd);
  }
  return false;
}

/**
 * Tính vị trí phần trăm (top, height) của 1 event block trong khung giờ 06:00–22:00.
 * Hỗ trợ cả định dạng PostgreSQL `time` ("15:30:00") lẫn ISO timestamp.
 */
export function getBlockPositionForDay(
  startValue: string,
  endValue: string,
  day: Date,
  blockMeta?: {
    is_recurring?: boolean;
    day_of_week?: number | null;
    specific_date?: string | null;
    occurrence_date?: string | null;
    event_date?: string | null;
  }
): { topPercent: number; heightPercent: number } | null {
  if (PURE_TIME_REGEX.test(startValue.trim())) {
    if (blockMeta && !doesBlockMatchDay({ start_time: startValue, end_time: endValue, ...blockMeta }, day)) {
      return null;
    }
    const startMin = parseBlockTimeToMinutes(startValue);
    const endMin = parseBlockTimeToMinutes(endValue);
    if (startMin === null || endMin === null || endMin <= startMin) return null;

    const gridStartMin = GRID_START_HOUR * 60;
    const gridEndMin = GRID_END_HOUR * 60;
    if (endMin <= gridStartMin || startMin >= gridEndMin) return null;

    const clampedStart = Math.max(startMin, gridStartMin);
    const clampedEnd = Math.min(endMin, gridEndMin);
    const offsetMinutes = clampedStart - gridStartMin;
    const durationMinutes = Math.max(15, clampedEnd - clampedStart);

    const topPercent = Math.max(
      0,
      Math.min(100, (offsetMinutes / TOTAL_GRID_MINUTES) * 100)
    );
    const heightPercent = Math.max(
      0,
      Math.min(100 - topPercent, (durationMinutes / TOTAL_GRID_MINUTES) * 100)
    );
    return { topPercent, heightPercent };
  }

  const start = parseISO(startValue);
  const end = parseISO(endValue);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return null;
  }

  const dayStart = startOfDay(day);
  const gridStart = new Date(dayStart);
  gridStart.setHours(GRID_START_HOUR, 0, 0, 0);
  const gridEnd = new Date(dayStart);
  gridEnd.setHours(GRID_END_HOUR, 0, 0, 0);

  if (end <= gridStart || start >= gridEnd) {
    return null;
  }

  if (!isSameDay(start, day) && !isSameDay(end, day) && !(start < dayStart && end > gridEnd)) {
    return null;
  }

  const clampedStart = start < gridStart ? gridStart : start;
  const clampedEnd = end > gridEnd ? gridEnd : end;

  const offsetMinutes = differenceInMinutes(clampedStart, gridStart);
  const durationMinutes = Math.max(15, differenceInMinutes(clampedEnd, clampedStart));

  const topPercent = Math.max(
    0,
    Math.min(100, (offsetMinutes / TOTAL_GRID_MINUTES) * 100)
  );
  const heightPercent = Math.max(
    0,
    Math.min(100 - topPercent, (durationMinutes / TOTAL_GRID_MINUTES) * 100)
  );

  return { topPercent, heightPercent };
}

/**
 * Kiểm tra 1 event block có phủ slot 30 phút cụ thể của 1 ngày không.
 * Hỗ trợ cả định dạng `time` thuần ("15:30:00") lẫn ISO timestamp.
 */
export function doesBlockCoverSlot(
  startValue: string,
  endValue: string,
  day: Date,
  slotMinutesFromMidnight: number,
  blockMeta?: {
    is_recurring?: boolean;
    day_of_week?: number | null;
    specific_date?: string | null;
    occurrence_date?: string | null;
    event_date?: string | null;
  }
): boolean {
  if (PURE_TIME_REGEX.test(startValue.trim())) {
    if (blockMeta && !doesBlockMatchDay({ start_time: startValue, end_time: endValue, ...blockMeta }, day)) {
      return false;
    }
    const startMin = parseBlockTimeToMinutes(startValue);
    const endMin = parseBlockTimeToMinutes(endValue);
    if (startMin === null || endMin === null || endMin <= startMin) return false;
    const slotEnd = slotMinutesFromMidnight + SLOT_DURATION_MINUTES;
    return startMin < slotEnd && endMin > slotMinutesFromMidnight;
  }

  const start = parseISO(startValue);
  const end = parseISO(endValue);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return false;
  }

  const slotStart = startOfDay(day);
  slotStart.setMinutes(slotMinutesFromMidnight);
  const slotEnd = new Date(slotStart.getTime() + SLOT_DURATION_MINUTES * 60_000);

  return start < slotEnd && end > slotStart;
}

/**
 * Định dạng hiển thị giờ ngắn "HH:mm" cho cả kiểu `time` ("15:30:00") và ISO timestamp.
 */
export function formatTimeShort(value: string): string {
  const trimmed = value.trim();
  const pureMatch = trimmed.match(PURE_TIME_REGEX);
  if (pureMatch) {
    return `${pureMatch[1].padStart(2, '0')}:${pureMatch[2]}`;
  }
  const date = parseISO(trimmed);
  if (Number.isNaN(date.getTime())) return '';
  return format(date, 'HH:mm');
}
