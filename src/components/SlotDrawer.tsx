import {
  CheckCircle2,
  Clock,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Trash2,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { getMaskedBlockTitle } from '../lib/timeUtils';
import type { GroupMember, GroupWeekScheduleBlock } from '../types/schedule';

export interface SelectedSlotDetail {
  day: Date;
  dateStr: string;
  dayLabel: string;
  dateLabel: string;
  startTime: string;
  endTime: string;
  freeMembers: GroupMember[];
  busyMembers: {
    member: GroupMember;
    blocks: GroupWeekScheduleBlock[];
  }[];
  isCurrentUserBusy: boolean;
}

interface SlotDrawerProps {
  detail: SelectedSlotDetail | null;
  currentUserId: string | undefined;
  currentUserName: string;
  isQuickMarking: boolean;
  isDeleting: boolean;
  isSkippingOccurrence: boolean;
  onClose: () => void;
  onQuickMarkBusy: (detail: SelectedSlotDetail) => Promise<void>;
  onOpenCustomModal: (detail: SelectedSlotDetail) => void;
  onOpenEditModal: (block: GroupWeekScheduleBlock) => void;
  onDeleteEvent: (eventId: string) => Promise<void>;
  onSkipRecurringOccurrence: (eventId: string, exceptionDate: string) => Promise<void>;
}

function getMemberName(member: GroupMember, currentUserId?: string): string {
  const base = member.profile?.display_name?.trim() || 'Thành viên';
  return member.user_id === currentUserId ? `${base} (Bạn)` : base;
}

export function SlotDrawer({
  detail,
  currentUserId,
  currentUserName,
  isQuickMarking,
  isDeleting,
  isSkippingOccurrence,
  onClose,
  onQuickMarkBusy,
  onOpenCustomModal,
  onOpenEditModal,
  onDeleteEvent,
  onSkipRecurringOccurrence,
}: SlotDrawerProps) {
  const [confirmDeleteEventId, setConfirmDeleteEventId] = useState<string | null>(null);
  if (!detail) return null;

  const totalCount = detail.freeMembers.length + detail.busyMembers.length;
  const normalizedCurrentName = currentUserName.trim().toLowerCase();
  const isOwnBlock = (block: GroupWeekScheduleBlock) => {
    if (block.user_id && currentUserId) return block.user_id === currentUserId;
    if (block.is_own) return true;
    const fallbackName = (block.display_name || '').trim().toLowerCase();
    return Boolean(normalizedCurrentName && fallbackName && fallbackName === normalizedCurrentName);
  };
  const getEventId = (block: GroupWeekScheduleBlock) => block.id || block.event_id;
  const ownBlocks = detail.busyMembers
    .filter(({ member }) =>
      member.user_id === currentUserId ||
      (member.profile?.display_name?.trim().toLowerCase() === normalizedCurrentName)
    )
    .flatMap(({ blocks }) =>
      blocks.filter(isOwnBlock)
    );

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-slate-900/35 backdrop-blur-[1px] sm:items-stretch sm:justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Chi tiết khung giờ"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[82vh] w-full flex-col rounded-t-2xl bg-white shadow-2xl sm:h-full sm:max-h-none sm:w-[390px] sm:rounded-none sm:rounded-l-2xl">
        {/* Handle bar cho mobile */}
        <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-slate-200 sm:hidden" />

        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-100 px-5 py-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-indigo-600">
              Chi tiết khung giờ
            </p>
            <h3 className="mt-0.5 text-lg font-bold text-slate-900">
              {detail.dayLabel}, {detail.dateLabel}
            </h3>
            <p className="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
              <Clock className="h-3.5 w-3.5 text-slate-500" />
              {detail.startTime} – {detail.endTime}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
            aria-label="Đóng ngăn chi tiết"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Thống kê nhanh */}
        <div className="grid grid-cols-2 gap-2.5 border-b border-slate-100 bg-slate-50/70 px-5 py-3">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2">
            <div className="text-[11px] font-medium text-emerald-700">Đang rảnh</div>
            <div className="text-lg font-bold text-emerald-800">
              {detail.freeMembers.length}
              <span className="text-xs font-medium opacity-70"> / {totalCount}</span>
            </div>
          </div>
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2">
            <div className="text-[11px] font-medium text-rose-700">Đang bận</div>
            <div className="text-lg font-bold text-rose-800">
              {detail.busyMembers.length}
              <span className="text-xs font-medium opacity-70"> / {totalCount}</span>
            </div>
          </div>
        </div>

        {/* Nội dung cuộn */}
        <div className="schedule-scroll flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {/* Danh sách RẢNH */}
          <section>
            <h4 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-emerald-700">
              <UserCheck className="h-4 w-4" />
              Rảnh ({detail.freeMembers.length})
            </h4>
            {detail.freeMembers.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-200 px-3 py-2.5 text-xs text-slate-400">
                Không có thành viên nào rảnh trong khung giờ này.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {detail.freeMembers.map((member) => (
                  <li
                    key={member.user_id}
                    className="flex items-center gap-2.5 rounded-xl border border-emerald-100 bg-emerald-50/50 px-3 py-2 text-sm text-emerald-900"
                  >
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                    <span className="truncate font-medium">
                      {getMemberName(member, currentUserId)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Danh sách BẬN */}
          <section>
            <h4 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-rose-700">
              <UserX className="h-4 w-4" />
              Bận ({detail.busyMembers.length})
            </h4>
            {detail.busyMembers.length === 0 ? (
              <p className="rounded-xl border border-dashed border-emerald-200 bg-emerald-50/30 px-3 py-2.5 text-xs text-emerald-700">
                Tất cả thành viên đang lọc đều rảnh vào giờ này!
              </p>
            ) : (
              <ul className="space-y-2">
                {detail.busyMembers.map(({ member, blocks }) => (
                  <li
                    key={member.user_id}
                    className="rounded-xl border border-rose-100 bg-rose-50/40 px-3 py-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold text-slate-900">
                        {getMemberName(member, currentUserId)}
                      </span>
                      {blocks.some((b) => b.status === 'tentative') && (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                          Tạm dự kiến
                        </span>
                      )}
                    </div>
                    <div className="mt-1 space-y-1">
                      {blocks.map((block) => {
                        const displayTitle = getMaskedBlockTitle(block);
                        const isMaskedPrivate =
                          !block.is_own &&
                          block.visibility !== 'group' &&
                          displayTitle.toLowerCase().includes('riêng tư');
                        return (
                          <div
                            key={`${getEventId(block)}-${block.start_time}`}
                            className="flex items-center gap-1.5 rounded-lg text-xs text-slate-600"
                          >
                            {isMaskedPrivate && (
                              <Lock className="h-3 w-3 shrink-0 text-slate-400" />
                            )}
                            <span className="truncate">{displayTitle}</span>
                            {isOwnBlock(block) && (
                              <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    onClose();
                                    onOpenEditModal(block);
                                  }}
                                  className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-white px-2 py-1 text-[10px] font-semibold text-indigo-700 hover:bg-indigo-50"
                                >
                                  <Pencil className="h-3 w-3" />
                                  Chỉnh sửa
                                </button>
                                {confirmDeleteEventId === getEventId(block) ? (
                                  block.is_recurring ? (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void onSkipRecurringOccurrence(
                                            getEventId(block),
                                            block.occurrence_date ?? block.event_date ?? detail.dateStr
                                          ).finally(() => setConfirmDeleteEventId(null))
                                        }
                                        disabled={isSkippingOccurrence}
                                        className="rounded-md border border-amber-200 bg-amber-50 px-1.5 py-1 text-[10px] font-semibold text-amber-800 disabled:opacity-60"
                                      >
                                        Hủy ngày này
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void onDeleteEvent(getEventId(block)).finally(() =>
                                            setConfirmDeleteEventId(null)
                                          )
                                        }
                                        disabled={isDeleting}
                                        className="rounded-md border border-rose-200 bg-rose-50 px-1.5 py-1 text-[10px] font-semibold text-rose-700 disabled:opacity-60"
                                      >
                                        Hủy cả chuỗi
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteEventId(null)}
                                        className="px-1 py-1 text-[10px] text-slate-400"
                                      >
                                        Hủy
                                      </button>
                                    </>
                                  ) : (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void onDeleteEvent(getEventId(block)).finally(() =>
                                            setConfirmDeleteEventId(null)
                                          )
                                        }
                                        disabled={isDeleting}
                                        className="rounded-md bg-rose-600 px-2 py-1 text-[10px] font-semibold text-white disabled:opacity-60"
                                      >
                                        Xác nhận
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteEventId(null)}
                                        className="px-1 py-1 text-[10px] text-slate-400"
                                      >
                                        Hủy
                                      </button>
                                    </>
                                  )
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteEventId(getEventId(block))}
                                    className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-white px-2 py-1 text-[10px] font-semibold text-rose-700 transition hover:bg-rose-50"
                                    aria-label="Hủy lịch"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                    Hủy lịch
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {/* Footer action: Đánh dấu bận nhanh */}
        <div className="space-y-2 border-t border-slate-100 bg-white px-5 py-4">
          {!detail.isCurrentUserBusy && (
            <button
              type="button"
              onClick={() => void onQuickMarkBusy(detail)}
              disabled={isQuickMarking}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isQuickMarking ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plus className="h-4 w-4" />
              )}
              Đánh dấu bận nhanh ({detail.startTime} – {detail.endTime})
            </button>
          )}
          {ownBlocks.map((block) => {
            const exceptionDate =
              block.occurrence_date ?? block.event_date ?? detail.dateStr;
            const confirming = confirmDeleteEventId === getEventId(block);
            return (
              <div
                key={`footer-${getEventId(block)}`}
                className="rounded-xl border border-slate-200 bg-slate-50 p-2"
              >
                {confirming ? (
                  <div className="space-y-1.5">
                    {block.is_recurring ? (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            void onSkipRecurringOccurrence(getEventId(block), exceptionDate)
                              .finally(() => setConfirmDeleteEventId(null))
                          }
                          disabled={isSkippingOccurrence}
                          className="w-full rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 disabled:opacity-60"
                        >
                          Hủy ngày này
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void onDeleteEvent(getEventId(block))
                              .finally(() => setConfirmDeleteEventId(null))
                          }
                          disabled={isDeleting}
                          className="w-full rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 disabled:opacity-60"
                        >
                          Hủy cả chuỗi
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          void onDeleteEvent(getEventId(block))
                            .finally(() => setConfirmDeleteEventId(null))
                        }
                        disabled={isDeleting}
                        className="w-full rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-60"
                      >
                        Xác nhận hủy lịch
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteEventId(null)}
                      className="w-full rounded-lg px-3 py-1.5 text-xs font-medium text-slate-500 hover:bg-white"
                    >
                      Không hủy
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteEventId(getEventId(block))}
                    className="flex w-full items-center justify-center gap-2 rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Hủy lịch của tôi ở khung này
                  </button>
                )}
              </div>
            );
          })}
          <button
            type="button"
            onClick={() => onOpenCustomModal(detail)}
            className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-50"
          >
            Thêm lịch chi tiết tại giờ này...
          </button>
        </div>
      </div>
    </div>
  );
}
