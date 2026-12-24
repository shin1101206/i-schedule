import { useMemo, useState } from 'react';
import { AlertCircle, CalendarClock, Lock, RefreshCw } from 'lucide-react';
import type { GroupMember, GroupWeekScheduleBlock, ScheduleMode } from '../types/schedule';
import {
  GRID_END_HOUR,
  doesBlockCoverSlot,
  formatTimeShort,
  generateTimeSlots,
  getBlockPositionForDay,
  getDayHeaderMeta,
  getHeatmapStyle,
  getWeekDays,
  parseBlockTimeToMinutes,
  toISODateString,
} from '../lib/timeUtils';

interface WeekGridSkeletonProps {
  weekStart: Date;
  mode: ScheduleMode;
  blocks: GroupWeekScheduleBlock[];
  members: GroupMember[];
  isLoading: boolean;
  isFetching: boolean;
  error: string | null;
  onRetry: () => void;
}

const SLOT_ROW_HEIGHT_PX = 28;
const HEATMAP_LEGEND = [0, 25, 50, 75, 100];

export function WeekGridSkeleton({
  weekStart,
  mode,
  blocks,
  members,
  isLoading,
  isFetching,
  error,
  onRetry,
}: WeekGridSkeletonProps) {
  const [selectedSlotInfo, setSelectedSlotInfo] = useState<{
    dayLabel: string;
    timeLabel: string;
    busyNames: string[];
    ownTitles: string[];
  } | null>(null);

  const weekDays = useMemo(() => getWeekDays(weekStart), [weekStart]);
  const timeSlots = useMemo(() => generateTimeSlots(), []);
  const gridHeightPx = timeSlots.length * SLOT_ROW_HEIGHT_PX;

  const displayedBlocks = useMemo(
    () => (mode === 'personal' ? blocks.filter((b) => b.is_own) : blocks),
    [blocks, mode]
  );

  const totalMembers = Math.max(members.length, 1);

  // Tính nhanh ma trận heatmap cho chế độ nhóm
  const heatmapMatrix = useMemo(() => {
    if (mode !== 'group') return null;
    return weekDays.map((day) =>
      timeSlots.map((slot) => {
        const busyUserIds = new Set<string>();
        const busyNames = new Set<string>();
        const ownTitles: string[] = [];

        for (const block of blocks) {
          if (doesBlockCoverSlot(block.start_time, block.end_time, day, slot.minutesFromMidnight)) {
            busyUserIds.add(block.user_id);
            busyNames.add(block.display_name || (block.is_own ? 'Bạn' : 'Thành viên'));
            if (block.is_own && block.title) {
              ownTitles.push(block.title);
            }
          }
        }

        const busyCount = busyUserIds.size;
        const busyPercent = Math.round((busyCount / totalMembers) * 100);

        return {
          busyCount,
          busyPercent,
          busyNames: Array.from(busyNames),
          ownTitles,
        };
      })
    );
  }, [blocks, mode, timeSlots, totalMembers, weekDays]);

  return (
    <div className="flex flex-col gap-3">
      {/* Thanh trạng thái phụ / chú giải heatmap */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs text-slate-600 shadow-sm">
        <div className="flex flex-wrap items-center gap-3">
          {mode === 'group' ? (
            <>
              <span className="font-semibold text-slate-700">Mức độ bận:</span>
              <div className="flex flex-wrap items-center gap-2">
                {HEATMAP_LEGEND.map((percent) => {
                  const style = getHeatmapStyle(percent);
                  return (
                    <span key={percent} className="inline-flex items-center gap-1">
                      <span
                        className={`h-3.5 w-3.5 rounded border ${style.bgClass} ${style.borderClass}`}
                      />
                      <span className="text-slate-500">{percent === 0 ? 'Rảnh' : `${percent}%`}</span>
                    </span>
                  );
                })}
              </div>
            </>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-slate-600">
              <Lock className="h-3.5 w-3.5 text-indigo-500" />
              Chế độ cá nhân hiển thị tiêu đề lịch của riêng bạn (đọc từ RPC đã lọc quyền).
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {isFetching && !isLoading && (
            <span className="inline-flex items-center gap-1 text-indigo-600">
              <RefreshCw className="h-3 w-3 animate-spin" />
              Đang cập nhật...
            </span>
          )}
          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">
            06:00 – 22:00 • Khung 30 phút
          </span>
        </div>
      </div>

      {/* Banner lỗi nếu RPC thất bại */}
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

      {/* Trạng thái rỗng nhẹ phía trên lưới (vẫn giữ lưới sẵn sàng cho Bước 3) */}
      {!isLoading && !error && displayedBlocks.length === 0 && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-dashed border-slate-300 bg-white/80 px-4 py-2.5 text-xs text-slate-500">
          <div className="flex items-center gap-2">
            <CalendarClock className="h-4 w-4 text-slate-400" />
            <span>
              {mode === 'group'
                ? 'Tuần này chưa có lịch bận nào trong nhóm.'
                : 'Tuần này bạn chưa có lịch bận nào.'}{' '}
              Khung lưới đã sẵn sàng cho thao tác thêm/sửa lịch ở Bước 3.
            </span>
          </div>
        </div>
      )}

      {/* Chi tiết nhanh ô vừa bấm (chế độ nhóm) */}
      {mode === 'group' && selectedSlotInfo && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-100 bg-indigo-50/70 px-4 py-2 text-xs text-indigo-900">
          <div>
            <span className="font-semibold">
              {selectedSlotInfo.dayLabel} • {selectedSlotInfo.timeLabel}:
            </span>{' '}
            {selectedSlotInfo.busyNames.length === 0 ? (
              <span className="text-emerald-700 font-medium">Tất cả thành viên đều rảnh.</span>
            ) : (
              <span>
                Bận ({selectedSlotInfo.busyNames.length}/{totalMembers}):{' '}
                <strong>{selectedSlotInfo.busyNames.join(', ')}</strong>
                {selectedSlotInfo.ownTitles.length > 0 && (
                  <span className="ml-2 text-indigo-700">
                    (Của bạn: {selectedSlotInfo.ownTitles.join(', ')})
                  </span>
                )}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setSelectedSlotInfo(null)}
            className="font-medium text-indigo-600 hover:text-indigo-800"
          >
            Đóng
          </button>
        </div>
      )}

      {/* Khung lưới chính T2 - CN */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="schedule-scroll overflow-x-auto">
          <div className="min-w-[780px]">
            {/* Header ngày T2 -> CN */}
            <div className="grid grid-cols-[64px_repeat(7,minmax(0,1fr))] border-b border-slate-200 bg-slate-50/90">
              <div className="flex items-center justify-center border-r border-slate-200 px-2 py-2.5 text-[11px] font-medium text-slate-400">
                Giờ
              </div>
              {weekDays.map((day, dayIndex) => {
                const meta = getDayHeaderMeta(day, dayIndex);
                return (
                  <div
                    key={toISODateString(day)}
                    className={`flex flex-col items-center justify-center border-r border-slate-200 px-2 py-2.5 last:border-r-0 ${
                      meta.isToday ? 'bg-indigo-50/80' : ''
                    }`}
                  >
                    <span
                      className={`text-xs font-bold ${
                        meta.isToday ? 'text-indigo-700' : 'text-slate-700'
                      }`}
                    >
                      {meta.shortLabel}
                    </span>
                    <span
                      className={`mt-0.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${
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
            <div
              className="relative grid grid-cols-[64px_repeat(7,minmax(0,1fr))]"
              style={{ height: `${gridHeightPx}px` }}
            >
              {/* Cột trục giờ */}
              <div className="relative border-r border-slate-200 bg-slate-50/50">
                {timeSlots.map((slot) => (
                  <div
                    key={slot.index}
                    className={`flex items-start justify-end pr-2 text-[11px] tabular-nums ${
                      slot.isHourStart
                        ? 'border-t border-slate-200/80 font-medium text-slate-500 first:border-t-0'
                        : 'border-t border-dashed border-slate-100 text-transparent'
                    }`}
                    style={{ height: `${SLOT_ROW_HEIGHT_PX}px` }}
                  >
                    <span className="-translate-y-2">{slot.isHourStart ? slot.label : ''}</span>
                  </div>
                ))}
                <span className="absolute bottom-0 right-2 translate-y-1/2 bg-slate-50/80 text-[10px] font-medium tabular-nums text-slate-400">
                  {`${String(GRID_END_HOUR).padStart(2, '0')}:00`}
                </span>
              </div>

              {/* 7 cột ngày */}
              {weekDays.map((day, dayIndex) => {
                const meta = getDayHeaderMeta(day, dayIndex);
                return (
                  <div
                    key={toISODateString(day)}
                    className={`relative border-r border-slate-200 last:border-r-0 ${
                      meta.isToday ? 'bg-indigo-50/20' : ''
                    }`}
                  >
                    {/* Các ô 30 phút */}
                    {timeSlots.map((slot) => {
                      const cell = heatmapMatrix?.[dayIndex]?.[slot.index];
                      const style =
                        mode === 'group' && cell && !isLoading
                          ? getHeatmapStyle(cell.busyPercent)
                          : null;

                      return (
                        <button
                          key={slot.index}
                          type="button"
                          onClick={() => {
                            if (mode === 'group' && cell) {
                              setSelectedSlotInfo({
                                dayLabel: `${meta.shortLabel} (${meta.dateLabel})`,
                                timeLabel: slot.label,
                                busyNames: cell.busyNames,
                                ownTitles: cell.ownTitles,
                              });
                            }
                          }}
                          className={`group flex w-full items-center justify-center px-1 text-[10px] transition ${
                            slot.isHourStart
                              ? 'border-t border-slate-200/80 first:border-t-0'
                              : 'border-t border-dashed border-slate-100'
                          } ${style ? `${style.bgClass} ${style.textClass}` : 'hover:bg-slate-50'}`}
                          style={{ height: `${SLOT_ROW_HEIGHT_PX}px` }}
                          aria-label={`${meta.shortLabel} ${meta.dateLabel} ${slot.label}`}
                        >
                          {mode === 'group' && cell && cell.busyCount > 0 && !isLoading && (
                            <span className="truncate font-semibold opacity-90">
                              {cell.busyCount}/{totalMembers}
                            </span>
                          )}
                        </button>
                      );
                    })}

                    {/* Lớp skeleton khi đang tải */}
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

                    {/* Lớp hiển thị các block lịch của bản thân (chế độ Lịch của tôi) */}
                    {!isLoading &&
                      mode === 'personal' &&
                      displayedBlocks.map((block) => {
                        const pos = getBlockPositionForDay(block.start_time, block.end_time, day);
                        if (!pos) return null;
                        const blockEndMinutes = parseBlockTimeToMinutes(block.end_time);
                        const extendsPastGrid =
                          blockEndMinutes !== null && blockEndMinutes > GRID_END_HOUR * 60;

                        return (
                          <div
                            key={`${block.event_id}-${dayIndex}`}
                            className="absolute left-1 right-1 overflow-hidden rounded-lg border border-indigo-300 bg-indigo-100/95 px-2 py-1 text-indigo-950 shadow-sm"
                            style={{
                              top: `${pos.topPercent}%`,
                              height: `${pos.heightPercent}%`,
                              minHeight: '22px',
                            }}
                            title={`${block.title ?? 'Lịch bận'} (${formatTimeShort(block.start_time)} – ${formatTimeShort(block.end_time)})`}
                          >
                            <p className="truncate text-[11px] font-semibold leading-tight">
                              {block.title ?? 'Lịch bận'}
                            </p>
                            <p className="truncate text-[10px] text-indigo-700">
                              {formatTimeShort(block.start_time)} –{' '}
                              {extendsPastGrid
                                ? `${String(GRID_END_HOUR).padStart(2, '0')}:00`
                                : formatTimeShort(block.end_time)}
                              {extendsPastGrid && (
                                <span className="ml-1 text-[9px] font-semibold">
                                  · đến {formatTimeShort(block.end_time)}
                                </span>
                              )}
                            </p>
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
    </div>
  );
}
