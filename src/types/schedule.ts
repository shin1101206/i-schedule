export type GroupRole = 'owner' | 'admin' | 'member';

export type ScheduleMode = 'group' | 'personal';

export type EventStatus = 'busy' | 'tentative' | 'free';

export type EventVisibility = 'group' | 'private';

export interface Profile {
  id: string;
  display_name: string | null;
  avatar_url: string | null;
  color_hex: string | null;
  timezone: string | null;
  created_at?: string;
}

export interface Group {
  id: string;
  name: string;
  invite_code: string;
  created_by: string;
  created_at: string;
}

export interface GroupMember {
  group_id: string;
  user_id: string;
  role: GroupRole;
  joined_at: string;
  profile: Profile | null;
}

export interface GroupWithRole extends Group {
  role: GroupRole;
}

/**
 * Bản ghi trả về từ RPC `get_group_week_schedule(p_group_id, p_week_start)`.
 * Lưu ý bảo mật: Với lịch của thành viên khác, backend masking sẽ trả `title = null`
 * hoặc `display_title = 'Bận (Riêng tư)'`. Frontend tuyệt đối không truy vấn thẳng
 * `schedule_events` để đọc title của người khác.
 */
export interface GroupWeekScheduleBlock {
  event_id: string;
  id?: string;
  user_id: string;
  display_name: string;
  start_time: string;
  end_time: string;
  is_own: boolean;
  /** Chỉ có giá trị khi `is_own = true` hoặc `visibility = 'group'`; luôn null/ẩn với lịch private người khác. */
  title: string | null;
  /** Nhãn đã che từ RPC nếu backend trả về (VD: 'Bận (Riêng tư)'). */
  display_title?: string | null;
  status?: EventStatus;
  visibility?: EventVisibility;
  is_recurring?: boolean;
  day_of_week?: number | null;
  specific_date?: string | null;
  /** Ngày xảy ra do RPC tuần trả về (yyyy-MM-dd), có thể được dùng thay cho occurrence_date/specific_date. */
  event_date?: string | null;
  /** Ngày gốc xảy ra trong tuần hiện tại (yyyy-MM-dd), dùng khi tạo event_exceptions. */
  occurrence_date?: string | null;
  color?: string | null;
}

export interface EventFormValues {
  title: string;
  status: EventStatus;
  visibility: EventVisibility;
  is_recurring: boolean;
  /** 1 = Thứ 2 ... 7 = Chủ Nhật (dùng khi is_recurring = true) */
  day_of_week: number;
  /** yyyy-MM-dd (dùng khi is_recurring = false) */
  specific_date: string;
  /** HH:mm */
  start_time: string;
  /** HH:mm */
  end_time: string;
}

export interface FreeSlotRecommendation {
  id: string;
  dayIndex: number;
  day: Date;
  dayLabel: string;
  dateLabel: string;
  startMinutes: number;
  endMinutes: number;
  startLabel: string;
  endLabel: string;
  durationMinutes: number;
  freeCount: number;
  totalSelected: number;
  score: number;
}

export interface JoinGroupResult {
  group_id: string;
  name?: string;
  invite_code?: string;
  role?: GroupRole;
}

export interface TimeSlot {
  index: number;
  label: string;
  hour: number;
  minute: number;
  minutesFromMidnight: number;
  isHourStart: boolean;
}

export interface HeatmapStyle {
  bgClass: string;
  borderClass: string;
  textClass: string;
  label: string;
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  message: string;
}

export interface AIParseRequest {
  text: string;
  current_date: string;
  timezone?: string;
}

export interface AIParseItem {
  title: string;
  visibility: EventVisibility;
  status: EventStatus;
  is_recurring: boolean;
  day_of_week: number | null;
  specific_date: string | null;
  start_time: string;
  end_time: string;
  confidence: number;
}

export interface AIParseResponse {
  items: AIParseItem[];
  warnings: string[];
  clarification_needed: string | null;
}

export interface PlanSuggestion {
  label: string;
  date: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
  reason: string;
  agenda_hint: string;
}

export interface PlanSuggestResponse {
  plans: PlanSuggestion[];
  note: string | null;
}
