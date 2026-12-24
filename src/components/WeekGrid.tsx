import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  Check,
  Lock,
  Plus,
  RefreshCw,
  Repeat,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  EventFormValues,
  FreeSlotRecommendation,
  GroupMember,
  GroupWeekScheduleBlock,
  ScheduleMode,
  PlanSuggestion,
} from '../types/schedule';
import {
  GRID_END_HOUR,
  GRID_START_HOUR,
  SLOT_DURATION_MINUTES,
  TOTAL_GRID_MINUTES,
  doesBlockCoverSlot,
  doesBlockMatchDay,
  findTopFreeSlots,
  formatTimeShort,
  generateTimeSlots,
  getBlockPositionForDay,
  getDayHeaderMeta,
  getHeatmapStyle,
  getIsoDayOfWeek,
  getWeekDays,
  getMaskedBlockTitle,
  minutesToTimeLabel,
  parseBlockTimeToMinutes,
  toISODateString,
} from '../lib/timeUtils';
import type { SelectedSlotDetail } from './SlotDrawer';

interface WeekGridProps {
  weekStart: Date;
  mode: ScheduleMode;
  blocks: GroupWeekScheduleBlock[];
  members: GroupMember[];
  currentUserId: string | undefined;
  userDisplayName: string;
  isLoading: boolean;
  isFetching: boolean;
  error: string | null;
  onRetry: () => void;
  onOpenCreateModal: (initial: EventFormValues) => void;
  onOpenEditModal: (block: GroupWeekScheduleBlock) => void;
  onSelectHeatmapSlot: (detail: SelectedSlotDetail) => void;
  onDeleteEvent: (eventId: string) => Promise<void>;
  onSkipRecurringOccurrence: (eventId: string, exceptionDate: string) => Promise<void>;
  isDeleting: boolean;
  isSkippingOccurrence: boolean;
  previewPlan: PlanSuggestion | null;
}

const HEATMAP_LEGEND = [
  { percent: 0, label: 'Rảnh (0%)' },
  { percent: 30, label: 'Ít bận (≤40%)' },
  { percent: 60, label: 'Khá bận (≤75%)' },
  { percent: 90, label: 'Rất bận (>75%)' },
];

const clampPercent = (value: number) => Math.max(0, Math.min(100, value));

interface DragState {
  dayIndex: number;
  startSlotIndex: number;
  currentSlotIndex: number;
}

export function WeekGrid({
  weekStart,
  mode,
  blocks,
  members,
  currentUserId,
  userDisplayName,
  isLoading,
  isFetching,
  error,
  onRetry,
  onOpenCreateModal,
  onOpenEditModal,
  onSelectHeatmapSlot,
  onDeleteEvent,
  onSkipRecurringOccurrence,
  isDeleting,
  isSkippingOccurrence,
  previewPlan,
}: WeekGridProps) {
  const weekDays = useMemo(() => getWeekDays(weekStart), [weekStart]);
  const timeSlots = useMemo(() => generateTimeSlots(), []);
  const [currentTime, setCurrentTime] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setCurrentTime(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // Bộ lọc thành viên cho chế độ Heatmap nhóm
  const [selectedMemberIds, setSelectedMemberIds] = useState<Set<string>>(() => new Set());
  const prevMemberIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const nextAllIds = new Set(members.map((m) => m.user_id));
    setSelectedMemberIds((prev) => {
      if (prev.size === 0) return nextAllIds;
      const merged = new Set<string>();
      for (const id of prev) {
        if (nextAllIds.has(id)) merged.add(id);
      }
      // Tự động thêm thành viên mới gia nhập nhóm
      for (const id of nextAllIds) {
        if (!prevMemberIdsRef.current.has(id)) merged.add(id);
      }
      return merged.size > 0 ? merged : nextAllIds;
    });
    prevMemberIdsRef.current = nextAllIds;
  }, [members]);

  const activeMembers = useMemo(
    () => members.filter((m) => selectedMemberIds.has(m.user_id)),
    [members, selectedMemberIds]
  );

  const totalSelectedMembers = Math.max(activeMembers.length, 1);

  const toggleMember = (userId: string) => {
    setSelectedMemberIds((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) {
        if (next.size <= 1) return prev; // Luôn giữ ít nhất 1 thành viên để tính heatmap
        next.delete(userId);
      } else {
        next.add(userId);
      }
      return next;
    });
  };

  const selectAllMembers = () => {
    setSelectedMemberIds(new Set(members.map((m) => m.user_id)));
  };

  // Trạng thái drag-to-select trên chế độ "Lịch của tôi"
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [confirmDeleteEventId, setConfirmDeleteEventId] = useState<string | null>(null);
  const dragStateRef = useRef<DragState | null>(null);
  dragStateRef.current = dragState;

  // Vùng gợi ý đang được tô sáng khi bấm Top 3 khung giờ rảnh
  const [highlightedRecId, setHighlightedRecId] = useState<string | null>(null);
  const [highlightedRange, setHighlightedRange] = useState<{
    dayIndex: number;
    startMinutes: number;
    endMinutes: number;
  } | null>(null);

  useEffect(() => {
    setHighlightedRecId(null);
    setHighlightedRange(null);
  }, [weekStart, mode, selectedMemberIds]);

  const commitDragSelection = useCallback(
    (state: DragState) => {
      const day = weekDays[state.dayIndex];
      if (!day) return;
      const minIdx = Math.min(state.startSlotIndex, state.currentSlotIndex);
      const maxIdx = Math.max(state.startSlotIndex, state.currentSlotIndex);
      const startMinutes = timeSlots[minIdx].minutesFromMidnight;
      // Nếu chỉ click 1 ô -> mặc định 60 phút (không vượt 22:00); nếu kéo -> đúng khoảng đã kéo
      const endMinutes =
        minIdx === maxIdx
          ? Math.min(GRID_END_HOUR * 60, startMinutes + 60)
          : Math.min(GRID_END_HOUR * 60, timeSlots[maxIdx].minutesFromMidnight + SLOT_DURATION_MINUTES);

      onOpenCreateModal({
        title: '',
        status: 'busy',
        visibility: 'private',
        is_recurring: false,
        day_of_week: getIsoDayOfWeek(day),
        specific_date: toISODateString(day),
        start_time: minutesToTimeLabel(startMinutes),
        end_time: minutesToTimeLabel(endMinutes),
      });
    },
    [onOpenCreateModal, timeSlots, weekDays]
  );

  useEffect(() => {
    if (!dragState) return;
    const handlePointerUp = () => {
      const current = dragStateRef.current;
      setDragState(null);
      if (current) {
        commitDragSelection(current);
      }
    };
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [commitDragSelection, dragState]);

  const displayedOwnBlocks = useMemo(() => blocks.filter((b) => b.is_own), [blocks]);
  const groupedEventBlocksByDay = useMemo(() => {
    return weekDays.map((day) => {
      const candidates = blocks
        .filter((block) =>
          selectedMemberIds.has(block.user_id) &&
          block.status !== 'free' &&
          doesBlockMatchDay(block, day)
        )
        .map((block) => {
          const start = parseBlockTimeToMinutes(block.start_time);
          const end = parseBlockTimeToMinutes(block.end_time);
          return start !== null && end !== null && end > start
            ? { block, start, end }
            : null;
        })
        .filter((item): item is { block: GroupWeekScheduleBlock; start: number; end: number } =>
          Boolean(item)
        )
        .sort((a, b) => a.start - b.start || a.end - b.end);

      const clusters: Array<{
        start: number;
        end: number;
        attendees: Array<{ block: GroupWeekScheduleBlock; displayName: string; displayTitle: string }>;
      }> = [];

      for (const candidate of candidates) {
        const cluster = [...clusters].reverse().find(
          (item) => candidate.start < item.end && candidate.end > item.start
        );
        const attendee = {
          block: candidate.block,
          displayName:
            candidate.block.display_name?.trim() ||
            'Thành viên',
          displayTitle: getMaskedBlockTitle(candidate.block),
        };

        if (!cluster) {
          clusters.push({
            start: candidate.start,
            end: candidate.end,
            attendees: [attendee],
          });
        } else {
          cluster.start = Math.max(6 * 60, Math.min(cluster.start, candidate.start));
          cluster.end = Math.max(cluster.end, candidate.end);
          if (!cluster.attendees.some((item) => item.block.user_id === candidate.block.user_id)) {
            cluster.attendees.push(attendee);
          }
        }
      }

      return clusters;
    });
  }, [blocks, selectedMemberIds, weekDays]);

  // Tính ma trận Heatmap 4 mức theo tập thành viên đang được lọc
  const heatmapMatrix = useMemo(() => {
    if (mode !== 'group') return null;
    const filteredIds = selectedMemberIds;
    const busyBlocks = blocks.filter(
      (b) =>
        filteredIds.has(b.user_id) &&
        (b.status === 'busy' || b.status === 'tentative')
    );

    return weekDays.map((day) =>
      timeSlots.map((slot) => {
        const busyByUser = new Map<string, GroupWeekScheduleBlock[]>();
        for (const block of busyBlocks) {
          if (doesBlockCoverSlot(block.start_time, block.end_time, day, slot.minutesFromMidnight, block)) {
            const list = busyByUser.get(block.user_id) ?? [];
            list.push(block);
            busyByUser.set(block.user_id, list);
          }
        }
        const busyCount = busyByUser.size;
        const busyPercent = Math.round((busyCount / totalSelectedMembers) * 100);
        return {
          busyCount,
          busyPercent,
          busyByUser,
        };
      })
    );
  }, [blocks, mode, selectedMemberIds, timeSlots, totalSelectedMembers, weekDays]);

  useEffect(() => {
    if (mode !== 'group' || !heatmapMatrix || isLoading) return;

    const slotsOccupied = heatmapMatrix.reduce(
      (sum, daySlots) =>
        sum + daySlots.reduce((daySum, slot) => daySum + (slot.busyCount > 0 ? 1 : 0), 0),
      0
    );

    if (blocks.length > 0 && slotsOccupied === 0) {
      console.debug('[WeekGrid] Events loaded but no slots occupied', {
        events: blocks.length,
        selectedUsers: selectedMemberIds.size,
        week: weekDays.map((day) => toISODateString(day)),
        sample: blocks.slice(0, 5).map((block) => ({
          event_date: block.event_date,
          occurrence_date: block.occurrence_date,
          specific_date: block.specific_date,
          is_recurring: block.is_recurring,
          day_of_week: block.day_of_week,
          start_time: block.start_time,
          end_time: block.end_time,
          status: block.status,
          user_id: block.user_id,
        })),
      });
    }
  }, [blocks, heatmapMatrix, isLoading, mode, selectedMemberIds, weekDays]);

  // Tính Top 3 khung giờ rảnh nhất tuần (>= 60 phút liên tục)
  const topFreeSlots = useMemo<FreeSlotRecommendation[]>(() => {
    if (mode !== 'group' || isLoading) return [];
    return findTopFreeSlots({
      weekDays,
      timeSlots,
      blocks,
      selectedUserIds: selectedMemberIds,
      minDurationMinutes: 60,
      limit: 3,
    });
  }, [blocks, isLoading, mode, selectedMemberIds, timeSlots, weekDays]);

  const openSlotDetail = (dayIndex: number, slotIndex: number) => {
    const cell = heatmapMatrix?.[dayIndex]?.[slotIndex];
    const day = weekDays[dayIndex];
    const slot = timeSlots[slotIndex];
    if (!cell || !day || !slot) return;

    const meta = getDayHeaderMeta(day, dayIndex);
    const freeMembers: GroupMember[] = [];
    const busyMembers: { member: GroupMember; blocks: GroupWeekScheduleBlock[] }[] = [];

    for (const member of activeMembers) {
      const memberBlocks = cell.busyByUser.get(member.user_id);
      if (memberBlocks && memberBlocks.length > 0) {
        busyMembers.push({ member, blocks: memberBlocks });
      } else {
        freeMembers.push(member);
      }
    }

    const isCurrentUserBusy = Boolean(
      currentUserId &&
        blocks.some(
          (b) =>
            b.user_id === currentUserId &&
            b.status !== 'free' &&
            doesBlockCoverSlot(b.start_time, b.end_time, day, slot.minutesFromMidnight, b)
        )
    );

    onSelectHeatmapSlot({
      day,
      dateStr: toISODateString(day),
      dayLabel: meta.shortLabel,
      dateLabel: meta.dateLabel,
      startTime: slot.label,
      endTime: minutesToTimeLabel(slot.minutesFromMidnight + SLOT_DURATION_MINUTES),
      freeMembers,
      busyMembers,
      isCurrentUserBusy,
    });
  };

  const openSlotRangeDetailForCluster = (
    dayIndex: number,
    startMinutes: number,
    endMinutes: number
  ) => {
    const day = weekDays[dayIndex];
    if (!day) return;
    const meta = getDayHeaderMeta(day, dayIndex);
    const busyMembers: { member: GroupMember; blocks: GroupWeekScheduleBlock[] }[] = [];
    const freeMembers: GroupMember[] = [];

    for (const member of activeMembers) {
      const overlapping = blocks.filter((block) => {
        if (block.user_id !== member.user_id || block.status === 'free') return false;
        if (!doesBlockMatchDay(block, day)) return false;
        const blockStart = parseBlockTimeToMinutes(block.start_time);
        const blockEnd = parseBlockTimeToMinutes(block.end_time);
        return blockStart !== null &&
          blockEnd !== null &&
          blockStart < endMinutes &&
          blockEnd > startMinutes;
      });
      if (overlapping.length > 0) {
        busyMembers.push({ member, blocks: overlapping });
      } else {
        freeMembers.push(member);
      }
    }

    onSelectHeatmapSlot({
      day,
      dateStr: toISODateString(day),
      dayLabel: meta.shortLabel,
      dateLabel: meta.dateLabel,
      startTime: minutesToTimeLabel(startMinutes),
      endTime: minutesToTimeLabel(endMinutes),
      freeMembers,
      busyMembers,
      isCurrentUserBusy: Boolean(
        currentUserId && busyMembers.some((item) => item.member.user_id === currentUserId)
      ),
    });
  };

  const handleClickRecommendation = (rec: FreeSlotRecommendation) => {
    setHighlightedRecId(rec.id);
    setHighlightedRange({
      dayIndex: rec.dayIndex,
      startMinutes: rec.startMinutes,
      endMinutes: rec.endMinutes,
    });

    const startSlotIdx = timeSlots.findIndex((s) => s.minutesFromMidnight === rec.startMinutes);
    if (startSlotIdx >= 0) {
      const day = weekDays[rec.dayIndex];
      const meta = getDayHeaderMeta(day, rec.dayIndex);
      const busyMembers: { member: GroupMember; blocks: GroupWeekScheduleBlock[] }[] = [];
      const freeMembers: GroupMember[] = [];

      for (const member of activeMembers) {
        const overlapping = blocks.filter((b) => {
          if (b.user_id !== member.user_id || b.status === 'free') return false;
          if (!doesBlockMatchDay(b, day)) return false;
          const bStartMin = parseBlockTimeToMinutes(b.start_time);
          const bEndMin = parseBlockTimeToMinutes(b.end_time);
          if (bStartMin === null || bEndMin === null) return false;
          return bStartMin < rec.endMinutes && bEndMin > rec.startMinutes;
        });
        if (overlapping.length > 0) {
          busyMembers.push({ member, blocks: overlapping });
        } else {
          freeMembers.push(member);
        }
      }

      const isCurrentUserBusy = Boolean(
        currentUserId && busyMembers.some((item) => item.member.user_id === currentUserId)
      );

      onSelectHeatmapSlot({
        day,
        dateStr: toISODateString(day),
        dayLabel: meta.shortLabel,
        dateLabel: meta.dateLabel,
        startTime: rec.startLabel,
        endTime: rec.endLabel,
        freeMembers,
        busyMembers,
        isCurrentUserBusy,
      });
    }
  };

  const allSelected = selectedMemberIds.size === members.length;

  return (
    <div className="flex h-full min-h-0 gap-3 overflow-hidden">
      <aside className="w-64 shrink-0 flex flex-col gap-3 overflow-y-auto pr-0.5">
        {mode === 'group' && (
          <>
          <div className="shrink-0 rounded-xl border border-slate-200/80 bg-white px-3 py-2.5 shadow-xs">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700">
                <Users className="h-3.5 w-3.5 text-indigo-600" />
                Lọc thành viên ({activeMembers.length}/{members.length})
              </span>
              {!allSelected && (
                <button
                  type="button"
                  onClick={selectAllMembers}
                  className="text-[11px] font-semibold text-indigo-600 transition hover:text-indigo-800"
                >
                  Chọn tất cả
                </button>
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              {members.map((member) => {
                const selected = selectedMemberIds.has(member.user_id);
                const isMe = member.user_id === currentUserId;
                const name =
                  member.profile?.display_name?.trim() || (isMe ? userDisplayName : 'Thành viên');
                const memberColor =
                  member.profile?.color_hex?.trim() ||
                  (isMe ? '#4f46e5' : '#64748b');
                return (
                  <button
                    key={member.user_id}
                    type="button"
                    onClick={() => toggleMember(member.user_id)}
                    className={`inline-flex w-full items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                      selected
                        ? isMe
                          ? 'border-indigo-300 bg-indigo-50 text-indigo-800'
                          : 'border-emerald-300 bg-emerald-50 text-emerald-800'
                        : 'border-slate-200 bg-slate-50 text-slate-400 hover:bg-slate-100'
                    }`}
                  >
                    <span
                      className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border border-white shadow-sm ring-1 ring-slate-200"
                      style={{ backgroundColor: memberColor, opacity: selected ? 1 : 0.35 }}
                    >
                      {selected && <Check className="h-2.5 w-2.5 text-white stroke-[3]" />}
                    </span>
                    <span>
                      {name}
                      {isMe ? ' (Bạn)' : ''}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Panel Top 3 khung giờ rảnh nhất tuần */}
          <div className="rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5 shadow-xs">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-bold text-slate-800">
              <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
              Top 3 khung giờ rảnh nhất tuần (≥ 60 phút)
            </div>
            {isLoading ? (
              <div className="grid grid-cols-1 gap-1.5">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-12 animate-pulse rounded-lg bg-emerald-100/70" />
                ))}
              </div>
            ) : topFreeSlots.length === 0 ? (
              <p className="text-xs text-slate-500">
                Chưa tìm được khoảng trống liên tục ≥ 60 phút cho tập thành viên đang lọc.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-1.5">
                {topFreeSlots.map((rec, idx) => {
                  const isActive = highlightedRecId === rec.id;
                  const allFree = rec.freeCount === rec.totalSelected;
                  return (
                    <button
                      key={rec.id}
                      type="button"
                      onClick={() => handleClickRecommendation(rec)}
                      className={`rounded-lg border px-2.5 py-1.5 text-left transition ${
                        isActive
                          ? 'border-emerald-500 bg-white shadow-sm ring-2 ring-emerald-500/25'
                          : 'border-emerald-200/80 bg-white/90 hover:border-emerald-400 hover:bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-bold text-slate-900">
                          #{idx + 1} • {rec.dayLabel} {rec.dateLabel}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                            allFree
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {rec.freeCount}/{rec.totalSelected} rảnh
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] font-medium tabular-nums text-emerald-700">
                        {rec.startLabel} – {rec.endLabel}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          </>
        )}

        <div className="shrink-0 rounded-xl border border-slate-200/80 bg-white px-3 py-2.5 text-xs text-slate-600 shadow-xs">
          {isFetching && !isLoading && (
            <div className="mb-2 inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600">
              <RefreshCw className="h-3 w-3 animate-spin" />
              Đang đồng bộ...
            </div>
          )}
          {mode === 'group' ? (
            <>
              <span className="font-semibold text-slate-700">Mức độ bận</span>
              <div className="mt-2 flex flex-col gap-2">
                {HEATMAP_LEGEND.map((item) => {
                  const style = getHeatmapStyle(item.percent);
                  return (
                    <span key={item.percent} className="inline-flex items-center gap-2">
                      <span className={`h-3 w-3 rounded border ${style.bgClass} ${style.borderClass}`} />
                      <span>{item.label}</span>
                    </span>
                  );
                })}
              </div>
            </>
          ) : (
            <span className="inline-flex items-start gap-1.5">
              <Plus className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-600" />
              Nhấn hoặc kéo thả lưới để thêm lịch. Nhấn khối lịch để sửa hoặc tạo ngoại lệ.
            </span>
          )}
        </div>
      </aside>

      <main className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-hidden">

      {/* Lỗi RPC */}
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 shadow-sm ring-1 ring-rose-200 transition hover:bg-rose-100"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Thử lại
          </button>
        </div>
      )}

      {/* Trạng thái rỗng nhẹ */}
      {!isLoading &&
        !error &&
        (mode === 'group' ? blocks.length === 0 : displayedOwnBlocks.length === 0) && (
          <div className="flex items-center gap-2 rounded-xl border border-dashed border-slate-300 bg-white/85 px-4 py-2 text-xs text-slate-500">
            <CalendarClock className="h-4 w-4 text-slate-400" />
            <span>
              {mode === 'group'
                ? 'Tuần này chưa có lịch bận nào trong nhóm — toàn bộ ô đang ở trạng thái rảnh.'
                : 'Tuần này bạn chưa có lịch bận nào. Hãy nhấn hoặc kéo chuột trên lưới để tạo lịch đầu tiên.'}
            </span>
          </div>
        )}

      {/* Khung lưới chính T2 - CN */}
      <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-xs">
        <div className="schedule-scroll flex h-full min-h-0 flex-col overflow-x-auto overflow-y-hidden">
          <div className={`flex h-full min-h-0 min-w-[780px] flex-col ${dragState ? 'select-none' : ''}`}>
            {/* Header T2 -> CN */}
            <div className="shrink-0 grid grid-cols-[64px_repeat(7,minmax(0,1fr))] border-b border-slate-200 bg-slate-50/90">
              <div className="flex items-center justify-center border-r border-slate-200 px-1 py-1.5 text-[10px] font-medium text-slate-400">
                Giờ
              </div>
              {weekDays.map((day, dayIndex) => {
                const meta = getDayHeaderMeta(day, dayIndex);
                return (
                  <div
                    key={toISODateString(day)}
                    className={`flex flex-col items-center justify-center border-r border-slate-200 px-1 py-1.5 last:border-r-0 ${
                      meta.isToday ? 'bg-indigo-50/40' : ''
                    }`}
                  >
                    <span
                      className={`text-[11px] font-bold leading-tight ${
                        meta.isToday ? 'text-indigo-700' : 'text-slate-700'
                      }`}
                    >
                      {meta.shortLabel}
                    </span>
                    <span
                      className={`mt-0.5 rounded-full px-1.5 py-0 text-[10px] font-medium leading-4 ${
                        meta.isToday ? 'bg-indigo-600 text-white' : 'text-slate-500'
                      }`}
                    >
                      {meta.dateLabel}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Thân lưới 06:00 -> 22:00 */}
            <div className="relative min-h-0 flex-1 grid grid-cols-[64px_repeat(7,minmax(0,1fr))]">
              {/* Cột trục giờ */}
              <div className="relative grid min-h-0 grid-rows-[repeat(32,minmax(0,1fr))] border-r border-slate-200 bg-slate-50/50">
                {timeSlots.map((slot) => (
                  <div
                    key={slot.index}
                    className={`flex min-h-0 items-start justify-end pr-1.5 text-[10px] leading-none tabular-nums ${
                      slot.isHourStart
                        ? 'border-t border-slate-200/80 font-medium text-slate-500 first:border-t-0'
                        : 'border-t border-dashed border-slate-100 text-transparent'
                    }`}
                  >
                    <span className="-translate-y-1">{slot.isHourStart ? slot.label : ''}</span>
                  </div>
                ))}
                <span className="absolute bottom-0 right-2 translate-y-1/2 bg-slate-50/80 text-[10px] font-medium tabular-nums text-slate-400">
                  {`${String(GRID_END_HOUR).padStart(2, '0')}:00`}
                </span>
              </div>

              {/* 7 cột ngày */}
              {weekDays.map((day, dayIndex) => {
                const meta = getDayHeaderMeta(day, dayIndex);
                const isDraggingThisDay = dragState?.dayIndex === dayIndex;
                const dragMinIdx = isDraggingThisDay
                  ? Math.min(dragState.startSlotIndex, dragState.currentSlotIndex)
                  : -1;
                const dragMaxIdx = isDraggingThisDay
                  ? Math.max(dragState.startSlotIndex, dragState.currentSlotIndex)
                  : -1;

                const isHighlightedDay =
                  mode === 'group' && highlightedRange?.dayIndex === dayIndex;

                return (
                  <div
                    key={toISODateString(day)}
                    className={`relative grid min-h-0 grid-rows-[repeat(32,minmax(0,1fr))] border-r border-slate-200 last:border-r-0 ${
                      meta.isToday ? 'bg-indigo-50/40' : 'bg-white'
                    }`}
                  >
                    {/* Các ô 30 phút */}
                    {timeSlots.map((slot) => {
                      const isSelectedByDrag =
                        mode === 'personal' &&
                        isDraggingThisDay &&
                        slot.index >= dragMinIdx &&
                        slot.index <= dragMaxIdx;

                      return (
                        <button
                          key={slot.index}
                          type="button"
                          onClick={() => {
                            if (mode === 'group') {
                              openSlotDetail(dayIndex, slot.index);
                            }
                          }}
                          onPointerDown={(e) => {
                            if (mode !== 'personal' || e.button !== 0) return;
                            e.preventDefault();
                            setDragState({
                              dayIndex,
                              startSlotIndex: slot.index,
                              currentSlotIndex: slot.index,
                            });
                          }}
                          onPointerEnter={() => {
                            if (mode !== 'personal') return;
                            setDragState((prev) => {
                              if (!prev || prev.dayIndex !== dayIndex) return prev;
                              if (prev.currentSlotIndex === slot.index) return prev;
                              return { ...prev, currentSlotIndex: slot.index };
                            });
                          }}
                          className={`flex w-full items-center justify-center px-1 text-[10px] transition ${
                            slot.isHourStart
                              ? 'border-t border-slate-200/80 first:border-t-0'
                              : 'border-t border-dashed border-slate-100'
                          } ${
                            mode === 'personal'
                              ? isSelectedByDrag
                                ? 'bg-indigo-200/70'
                                : 'cursor-crosshair hover:bg-indigo-50/60'
                              : 'bg-white hover:bg-slate-50'
                          }`}
                          aria-label={`${meta.shortLabel} ${meta.dateLabel} ${slot.label}`}
                        >
                        </button>
                      );
                    })}

                    {/* Khung preview trực quan khi đang kéo chọn trong chế độ Lịch của tôi */}
                    {mode === 'personal' && isDraggingThisDay && (
                      <div
                        className="pointer-events-none absolute left-1 right-1 z-10 flex items-start justify-center rounded-lg border-2 border-dashed border-indigo-500 bg-indigo-500/15 pt-1"
                        style={{
                          top: `${(dragMinIdx / timeSlots.length) * 100}%`,
                          height: `${((dragMaxIdx - dragMinIdx + 1) / timeSlots.length) * 100}%`,
                        }}
                      >
                        <span className="rounded bg-indigo-600 px-1.5 py-0.5 text-[10px] font-bold text-white shadow-sm">
                          {timeSlots[dragMinIdx].label} –{' '}
                          {minutesToTimeLabel(
                            dragMinIdx === dragMaxIdx
                              ? Math.min(GRID_END_HOUR * 60, timeSlots[dragMinIdx].minutesFromMidnight + 60)
                              : timeSlots[dragMaxIdx].minutesFromMidnight + SLOT_DURATION_MINUTES
                          )}
                        </span>
                      </div>
                    )}

                    {/* Tô sáng khoảng gợi ý Top 3 trên chế độ Heatmap */}
                    {isHighlightedDay && highlightedRange && !isLoading && (
                      <div
                        className="pointer-events-none absolute left-0.5 right-0.5 z-10 rounded-lg border-2 border-emerald-500 bg-emerald-400/10 ring-2 ring-emerald-500/20"
                        style={{
                          top: `${clampPercent(((highlightedRange.startMinutes - GRID_START_HOUR * 60) / TOTAL_GRID_MINUTES) * 100)}%`,
                          height: `${clampPercent(((highlightedRange.endMinutes - highlightedRange.startMinutes) / TOTAL_GRID_MINUTES) * 100)}%`,
                        }}
                      />
                    )}

                    {previewPlan &&
                      previewPlan.date === toISODateString(day) &&
                      (() => {
                        const start = parseBlockTimeToMinutes(`${previewPlan.start_time}:00`);
                        const end = parseBlockTimeToMinutes(`${previewPlan.end_time}:00`);
                        if (start === null || end === null || end <= start) return null;
                        const gridStart = GRID_START_HOUR * 60;
                        const gridEnd = GRID_END_HOUR * 60;
                        const clampedStart = Math.max(start, gridStart);
                        const clampedEnd = Math.min(end, gridEnd);
                        if (clampedEnd <= clampedStart) return null;
                        return (
                          <div
                            className="pointer-events-none absolute left-1 right-1 z-[25] rounded-lg border-2 border-dashed border-violet-600 bg-violet-400/15 px-2 py-1 shadow-sm"
                            style={{
                              top: `${clampPercent((clampedStart - gridStart) / TOTAL_GRID_MINUTES * 100)}%`,
                              height: `${clampPercent((clampedEnd - clampedStart) / TOTAL_GRID_MINUTES * 100)}%`,
                            }}
                          >
                            <span className="text-[10px] font-bold text-violet-800">
                              Xem trước • {previewPlan.start_time}–{previewPlan.end_time}
                            </span>
                          </div>
                        );
                      })()}

                    {meta.isToday &&
                      (() => {
                        const nowMinutes =
                          currentTime.getHours() * 60 + currentTime.getMinutes();
                        if (nowMinutes < 6 * 60 || nowMinutes > GRID_END_HOUR * 60) return null;
                        return (
                          <div
                            className="pointer-events-none absolute left-0 right-0 z-30 border-t border-rose-500"
                            style={{
                              top: `${clampPercent((nowMinutes - GRID_START_HOUR * 60) / TOTAL_GRID_MINUTES * 100)}%`,
                            }}
                          >
                            <span className="absolute left-0 top-0 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-rose-500 shadow-sm" />
                          </div>
                        );
                      })()}

                    {/* Skeleton loading */}
                    {isLoading && (
                      <div className="pointer-events-none absolute inset-0 flex flex-col gap-3 p-2">
                        {dayIndex % 2 === 0 ? (
                          <>
                            <div className="mt-10 h-16 animate-pulse rounded-lg bg-slate-200/70" />
                            <div className="mt-14 h-24 animate-pulse rounded-lg bg-slate-200/60" />
                          </>
                        ) : (
                          <>
                            <div className="mt-24 h-20 animate-pulse rounded-lg bg-slate-200/70" />
                            <div className="mt-8 h-12 animate-pulse rounded-lg bg-slate-200/60" />
                          </>
                        )}
                      </div>
                    )}

                    {/* WeekEventBlock: giữ nền riêng của sự kiện, không heatmap */}
                    {!isLoading &&
                      mode === 'group' &&
                      groupedEventBlocksByDay[dayIndex]?.map((cluster, clusterIndex) => {
                        const gridStart = GRID_START_HOUR * 60;
                        const gridEnd = GRID_END_HOUR * 60;
                        const clampedStart = Math.max(gridStart, cluster.start);
                        const clampedEnd = Math.min(gridEnd, cluster.end);
                        if (clampedEnd <= clampedStart) return null;

                        const topPercent = clampPercent(
                          ((clampedStart - gridStart) / TOTAL_GRID_MINUTES) * 100
                        );
                        const heightPercent = clampPercent(
                          Math.min(
                            100 - topPercent,
                            ((clampedEnd - clampedStart) / TOTAL_GRID_MINUTES) * 100
                          )
                        );
                        const extendsPastGrid = cluster.end > gridEnd;
                        const primaryBlock = cluster.attendees[0]?.block;
                        if (!primaryBlock) return null;

                        return (
                          <button
                            key={`event-cluster-${dayIndex}-${clusterIndex}-${primaryBlock.event_id}`}
                            type="button"
                            onClick={() => openSlotRangeDetailForCluster(dayIndex, cluster.start, cluster.end)}
                            className={`absolute left-1 right-1 z-10 overflow-hidden rounded-lg border px-1 py-0 text-left shadow-sm transition ${
                              primaryBlock.status === 'tentative'
                                ? 'border-amber-400 border-dashed bg-amber-50/95 text-amber-950 hover:bg-amber-100'
                                : 'border-indigo-300 bg-indigo-100/95 text-indigo-950 hover:bg-indigo-200/90'
                            }`}
                            style={{
                              top: `${topPercent}%`,
                              height: `${heightPercent}%`,
                            }}
                            title={`${minutesToTimeLabel(cluster.start)}–${minutesToTimeLabel(cluster.end)}`}
                          >
                            {cluster.attendees.length >= 2 ? (
                              <div className="grid h-full grid-cols-2 gap-1">
                                {cluster.attendees.slice(0, 2).map((attendee, attendeeIndex) => (
                                  <div
                                    key={`${attendee.block.event_id}-${attendeeIndex}`}
                                    className="min-w-0 border-l border-indigo-900/10 px-1"
                                  >
                                    <p className="truncate text-[9px] font-bold leading-[9px]">
                                      {attendee.displayName}
                                    </p>
                                    <p className="truncate text-[8px] font-semibold leading-[8px] opacity-90">
                                      {attendee.displayTitle}
                                    </p>
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <div className="flex h-full min-w-0 flex-col justify-center">
                                <p className="truncate text-[9px] font-bold leading-[9px]">
                                  {cluster.attendees[0].displayName}
                                </p>
                                <p className="truncate text-[8px] font-semibold leading-[8px] opacity-90">
                                  {cluster.attendees[0].displayTitle}
                                </p>
                              </div>
                            )}
                            {extendsPastGrid && (
                              <span className="absolute bottom-0 right-0 z-20 rounded bg-white/90 px-0.5 text-[8px] font-semibold leading-[9px]">
                                đến {minutesToTimeLabel(cluster.end)}
                              </span>
                            )}
                          </button>
                        );
                      })}

                    {/* Lớp các block lịch của bản thân (chế độ Lịch của tôi) */}
                    {!isLoading &&
                      mode === 'personal' &&
                      displayedOwnBlocks.map((block) => {
                        const pos = getBlockPositionForDay(block.start_time, block.end_time, day, block);
                        if (!pos) return null;
                        const blockEndMinutes = parseBlockTimeToMinutes(block.end_time);
                        const extendsPastGrid =
                          blockEndMinutes !== null && blockEndMinutes > GRID_END_HOUR * 60;

                        const statusStyle =
                          block.status === 'tentative'
                            ? 'border-amber-400 border-dashed bg-amber-50/95 text-amber-950 hover:bg-amber-100'
                            : block.status === 'free'
                              ? 'border-emerald-300 bg-emerald-50/90 text-emerald-900 hover:bg-emerald-100'
                              : 'border-indigo-300 bg-indigo-100/95 text-indigo-950 hover:bg-indigo-200/90';

                        const exceptionDate =
                          block.occurrence_date ?? block.event_date ?? toISODateString(day);
                        return (
                          <div
                            key={`${block.event_id}-${dayIndex}-${block.start_time}`}
                            className={`group absolute left-1 right-1 z-10 overflow-visible rounded-lg border px-1 py-0 text-left shadow-sm transition ${statusStyle}`}
                            style={{
                              top: `${pos.topPercent}%`,
                              height: `${pos.heightPercent}%`,
                            }}
                            onPointerDown={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setConfirmDeleteEventId((current) =>
                                  current === block.event_id ? null : block.event_id
                                );
                              }}
                              className="h-full w-full overflow-hidden pr-4 text-left"
                              title={`${block.title ?? 'Lịch bận'} (${formatTimeShort(block.start_time)} – ${formatTimeShort(block.end_time)}) — Nhấn để xem hoặc hủy lịch`}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <p className="truncate text-[9px] font-bold leading-[9px]">
                                  {block.title ?? 'Lịch bận'}
                                </p>
                                <div className="flex shrink-0 items-center gap-0.5 opacity-65">
                                  {block.is_recurring && <Repeat className="h-2.5 w-2.5" />}
                                  {block.visibility === 'private' && (
                                    <Lock className="h-2.5 w-2.5" />
                                  )}
                                </div>
                              </div>
                              <p className="truncate text-[8px] leading-[8px] opacity-80">
                                {formatTimeShort(block.start_time)} –{' '}
                                {extendsPastGrid
                                  ? `${String(GRID_END_HOUR).padStart(2, '0')}:00`
                                  : formatTimeShort(block.end_time)}
                                {extendsPastGrid && (
                                  <span className="ml-0.5 text-[8px] font-semibold">
                                    · đến {formatTimeShort(block.end_time)}
                                  </span>
                                )}
                              </p>
                            </button>

                            {block.is_own && block.user_id === currentUserId && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setConfirmDeleteEventId((current) =>
                                    current === block.event_id ? null : block.event_id
                                  );
                                }}
                                className="absolute right-1 top-1 rounded-md p-1 text-slate-500 transition hover:bg-rose-50 hover:text-rose-600"
                                aria-label="Xóa lịch"
                                title="Xóa lịch"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}

                            {confirmDeleteEventId === block.event_id && (
                              <div
                                className="absolute right-0 top-full z-50 mt-1 min-w-[210px] rounded-xl border border-slate-200 bg-white p-2 shadow-xl"
                                onPointerDown={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmDeleteEventId(null);
                                    onOpenEditModal(block);
                                  }}
                                  className="mb-1 w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-left text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                                >
                                  Sửa lịch
                                </button>
                                {block.is_recurring ? (
                                  <div className="space-y-1">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void onSkipRecurringOccurrence(block.event_id, exceptionDate).finally(() =>
                                          setConfirmDeleteEventId(null)
                                        )
                                      }
                                      disabled={isSkippingOccurrence}
                                      className="w-full rounded-lg border border-amber-200 bg-amber-50 px-2 py-1.5 text-left text-[11px] font-semibold text-amber-800"
                                    >
                                      Chỉ xóa ngày này
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void onDeleteEvent(block.event_id).finally(() =>
                                          setConfirmDeleteEventId(null)
                                        )
                                      }
                                      disabled={isDeleting}
                                      className="w-full rounded-lg border border-rose-200 bg-rose-50 px-2 py-1.5 text-left text-[11px] font-semibold text-rose-700"
                                    >
                                      Xóa toàn bộ chuỗi lặp
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void onDeleteEvent(block.event_id).finally(() =>
                                        setConfirmDeleteEventId(null)
                                      )
                                    }
                                    disabled={isDeleting}
                                    className="w-full rounded-lg bg-rose-600 px-2 py-1.5 text-[11px] font-semibold text-white"
                                  >
                                    Xác nhận xóa
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteEventId(null)}
                                  className="mt-1 w-full rounded-lg px-2 py-1 text-[11px] text-slate-500 hover:bg-slate-50"
                                >
                                  Hủy
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
      </main>
    </div>
  );
}
