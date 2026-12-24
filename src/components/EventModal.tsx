import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  Clock,
  Eye,
  Loader2,
  Lock,
  Repeat,
  SkipForward,
  Trash2,
  X,
} from 'lucide-react';
import { parseISO } from 'date-fns';
import {
  GRID_END_HOUR,
  GRID_START_HOUR,
  SLOT_DURATION_MINUTES,
  doesBlockMatchDay,
  formatTimeShort,
  getIsoDayOfWeek,
  minutesToTimeLabel,
  parseBlockTimeToMinutes,
  timeLabelToMinutes,
  toISODateString,
} from '../lib/timeUtils';
import type {
  EventFormValues,
  EventStatus,
  EventVisibility,
  GroupWeekScheduleBlock,
} from '../types/schedule';
import type { ExceptionPayload } from '../hooks/useEventMutations';

interface EventModalProps {
  open: boolean;
  mode: 'create' | 'edit';
  initialValues: EventFormValues;
  editingBlock?: GroupWeekScheduleBlock | null;
  ownBlocks: GroupWeekScheduleBlock[];
  weekStart: Date;
  isSubmitting: boolean;
  onClose: () => void;
  onSave: (values: EventFormValues, eventId?: string) => Promise<void>;
  onDeleteSeries: (eventId: string) => Promise<void>;
  onSaveException: (payload: ExceptionPayload) => Promise<void>;
}

const WEEKDAY_OPTIONS = [
  { value: 1, label: 'Thứ 2' },
  { value: 2, label: 'Thứ 3' },
  { value: 3, label: 'Thứ 4' },
  { value: 4, label: 'Thứ 5' },
  { value: 5, label: 'Thứ 6' },
  { value: 6, label: 'Thứ 7' },
  { value: 7, label: 'Chủ Nhật' },
];

const STATUS_OPTIONS: { value: EventStatus; label: string; desc: string; activeClass: string }[] = [
  {
    value: 'busy',
    label: 'Bận',
    desc: 'Chắc chắn không rảnh',
    activeClass: 'border-indigo-500 bg-indigo-50 text-indigo-800 ring-1 ring-indigo-500/30',
  },
  {
    value: 'tentative',
    label: 'Tạm dự kiến',
    desc: 'Có thể linh hoạt',
    activeClass: 'border-amber-500 bg-amber-50 text-amber-800 ring-1 ring-amber-500/30',
  },
  {
    value: 'free',
    label: 'Rảnh',
    desc: 'Không tính vào độ bận',
    activeClass: 'border-emerald-500 bg-emerald-50 text-emerald-800 ring-1 ring-emerald-500/30',
  },
];

const TIME_OPTIONS = (() => {
  const list: string[] = [];
  for (let m = GRID_START_HOUR * 60; m <= GRID_END_HOUR * 60; m += SLOT_DURATION_MINUTES) {
    list.push(minutesToTimeLabel(m));
  }
  return list;
})();

type EditScope = 'series' | 'exception';

export function EventModal({
  open,
  mode,
  initialValues,
  editingBlock,
  ownBlocks,
  weekStart,
  isSubmitting,
  onClose,
  onSave,
  onDeleteSeries,
  onSaveException,
}: EventModalProps) {
  const [form, setForm] = useState<EventFormValues>(initialValues);
  const [editScope, setEditScope] = useState<EditScope>('series');
  const [exceptionAction, setExceptionAction] = useState<'skip' | 'override'>('override');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setForm(initialValues);
    setEditScope('series');
    setExceptionAction('override');
    setConfirmDelete(false);
    setLocalError(null);
  }, [open, initialValues]);

  // Tính ngày xảy ra cụ thể trong tuần hiện tại khi sửa lịch lặp để ghi vào event_exceptions
  const occurrenceDateStr = useMemo(() => {
    if (editingBlock?.occurrence_date) return editingBlock.occurrence_date;
    if (editingBlock?.specific_date) return editingBlock.specific_date;
    if (editingBlock?.start_time) {
      const parsed = parseISO(editingBlock.start_time);
      if (!Number.isNaN(parsed.getTime())) return toISODateString(parsed);
    }
    return form.specific_date;
  }, [editingBlock, form.specific_date]);

  // Đồng bộ specific_date khi đổi day_of_week trong chế độ lặp
  const handleDayOfWeekChange = (dow: number) => {
    const nextDate = new Date(weekStart);
    nextDate.setDate(weekStart.getDate() + (dow - 1));
    setForm((prev) => ({
      ...prev,
      day_of_week: dow,
      specific_date: toISODateString(nextDate),
    }));
  };

  const handleSpecificDateChange = (dateStr: string) => {
    const [y, m, d] = dateStr.split('-').map(Number);
    const localDate = new Date(y, (m ?? 1) - 1, d ?? 1);
    setForm((prev) => ({
      ...prev,
      specific_date: dateStr,
      day_of_week: Number.isNaN(localDate.getTime()) ? prev.day_of_week : getIsoDayOfWeek(localDate),
    }));
  };

  // Kiểm tra trùng lịch (conflict) với các block hiện có của chính user trước khi lưu
  const conflictingBlocks = useMemo(() => {
    if (form.status === 'free') return [];
    if (mode === 'edit' && editScope === 'exception' && exceptionAction === 'skip') return [];

    const startMin = timeLabelToMinutes(form.start_time);
    const endMin = timeLabelToMinutes(form.end_time);
    if (endMin <= startMin) return [];

    const targetDateStr =
      mode === 'edit' && editScope === 'exception' ? occurrenceDateStr : form.specific_date;
    const [y, m, d] = targetDateStr.split('-').map(Number);
    const targetDay = new Date(y, (m ?? 1) - 1, d ?? 1);
    if (Number.isNaN(targetDay.getTime())) return [];

    return ownBlocks.filter((block) => {
      if (editingBlock && block.event_id === editingBlock.event_id) return false;
      if (block.status === 'free') return false;
      if (!doesBlockMatchDay(block, targetDay)) return false;
      const bStartMin = parseBlockTimeToMinutes(block.start_time);
      const bEndMin = parseBlockTimeToMinutes(block.end_time);
      if (bStartMin === null || bEndMin === null) return false;
      return startMin < bEndMin && endMin > bStartMin;
    });
  }, [editScope, editingBlock, exceptionAction, form, mode, occurrenceDateStr, ownBlocks]);

  if (!open) return null;

  const isRecurringEdit = mode === 'edit' && Boolean(editingBlock?.is_recurring);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLocalError(null);

    try {
      if (isRecurringEdit && editScope === 'exception' && editingBlock) {
        if (exceptionAction === 'override') {
          const endMinutes = timeLabelToMinutes(form.end_time);
          if (endMinutes > GRID_END_HOUR * 60) {
            setLocalError('Giờ kết thúc không được muộn hơn 22:00.');
            return;
          }
          if (endMinutes <= timeLabelToMinutes(form.start_time)) {
            setLocalError('Giờ kết thúc phải lớn hơn giờ bắt đầu.');
            return;
          }
          await onSaveException({
            eventId: editingBlock.event_id,
            exceptionDate: occurrenceDateStr,
            action: 'override',
            overrideStartTime: form.start_time,
            overrideEndTime: form.end_time,
            overrideTitle: form.title.trim() || undefined,
          });
        } else {
          await onSaveException({
            eventId: editingBlock.event_id,
            exceptionDate: occurrenceDateStr,
            action: 'skip',
          });
        }
        onClose();
        return;
      }

      if (!form.title.trim()) {
        setLocalError('Vui lòng nhập tiêu đề lịch.');
        return;
      }
      const endMinutes = timeLabelToMinutes(form.end_time);
      if (endMinutes > GRID_END_HOUR * 60) {
        setLocalError('Giờ kết thúc không được muộn hơn 22:00.');
        return;
      }
      if (endMinutes <= timeLabelToMinutes(form.start_time)) {
        setLocalError('Giờ kết thúc phải lớn hơn giờ bắt đầu.');
        return;
      }

      await onSave(form, mode === 'edit' ? editingBlock?.event_id : undefined);
      onClose();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Không thể lưu lịch.');
    }
  };

  const handleDeleteAll = async () => {
    if (!editingBlock) return;
    setLocalError(null);
    try {
      await onDeleteSeries(editingBlock.event_id);
      onClose();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Không thể xóa lịch.');
    }
  };

  const handleQuickSkipThisWeek = async () => {
    if (!editingBlock) return;
    setLocalError(null);
    try {
      await onSaveException({
        eventId: editingBlock.event_id,
        exceptionDate: occurrenceDateStr,
        action: 'skip',
      });
      onClose();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Không thể hủy riêng tuần này.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-3 backdrop-blur-[2px] sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="event-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) onClose();
      }}
    >
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
              <CalendarDays className="h-5 w-5" />
            </div>
            <div>
              <h2 id="event-modal-title" className="text-base font-bold text-slate-900">
                {mode === 'create' ? 'Thêm lịch bận mới' : 'Chỉnh sửa lịch bận'}
              </h2>
              <p className="text-xs text-slate-500">
                {mode === 'create'
                  ? 'Thiết lập khung giờ cá nhân trên lưới tuần.'
                  : editingBlock?.is_recurring
                    ? `Sự kiện lặp hàng tuần • Ngày tuần này: ${occurrenceDateStr}`
                    : `Ngày: ${occurrenceDateStr}`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
            aria-label="Đóng"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 px-5 py-4">
          {/* Nếu đang sửa lịch lặp: chọn phạm vi "Toàn bộ chuỗi" vs "Chỉ tuần này" */}
          {isRecurringEdit && (
            <div className="rounded-xl border border-indigo-100 bg-indigo-50/60 p-3">
              <p className="mb-2 text-xs font-semibold text-indigo-900">
                Phạm vi áp dụng thay đổi:
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setEditScope('series')}
                  className={`rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                    editScope === 'series'
                      ? 'border-indigo-500 bg-white text-indigo-700 shadow-sm'
                      : 'border-transparent text-slate-600 hover:bg-white/70'
                  }`}
                >
                  Toàn bộ chuỗi lặp
                </button>
                <button
                  type="button"
                  onClick={() => setEditScope('exception')}
                  className={`rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                    editScope === 'exception'
                      ? 'border-indigo-500 bg-white text-indigo-700 shadow-sm'
                      : 'border-transparent text-slate-600 hover:bg-white/70'
                  }`}
                >
                  Chỉ tuần này ({occurrenceDateStr})
                </button>
              </div>

              {editScope === 'exception' && (
                <div className="mt-2.5 flex gap-2">
                  <button
                    type="button"
                    onClick={() => setExceptionAction('override')}
                    className={`flex-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                      exceptionAction === 'override'
                        ? 'border-amber-400 bg-amber-50 text-amber-900'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    Đổi giờ riêng tuần này
                  </button>
                  <button
                    type="button"
                    onClick={() => setExceptionAction('skip')}
                    className={`flex-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                      exceptionAction === 'skip'
                        ? 'border-rose-400 bg-rose-50 text-rose-800'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    Hủy buổi tuần này
                  </button>
                </div>
              )}
            </div>
          )}

          {localError && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700"
            >
              {localError}
            </div>
          )}

          {/* Cảnh báo trùng lịch */}
          {conflictingBlocks.length > 0 && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <div>
                <p className="font-semibold">
                  Cảnh báo: trùng khung giờ với {conflictingBlocks.length} lịch hiện có của bạn
                </p>
                <ul className="mt-1 space-y-0.5 text-amber-800">
                  {conflictingBlocks.slice(0, 3).map((b) => (
                    <li key={b.event_id}>
                      • <strong>{b.title || 'Lịch bận'}</strong> ({formatTimeShort(b.start_time)} –{' '}
                      {formatTimeShort(b.end_time)})
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {!(isRecurringEdit && editScope === 'exception' && exceptionAction === 'skip') && (
            <>
              {/* Tiêu đề */}
              <div>
                <label
                  htmlFor="event-title"
                  className="mb-1.5 block text-sm font-semibold text-slate-700"
                >
                  Tiêu đề
                </label>
                <input
                  id="event-title"
                  type="text"
                  maxLength={100}
                  value={form.title}
                  onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                  placeholder="VD: Học giải tích, Họp CLB, Đi làm thêm..."
                  className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/15"
                  autoFocus
                  required={!(isRecurringEdit && editScope === 'exception')}
                />
              </div>

              {/* Giờ bắt đầu & kết thúc */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="event-start-time"
                    className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold text-slate-700"
                  >
                    <Clock className="h-3.5 w-3.5 text-slate-400" />
                    Bắt đầu
                  </label>
                  <select
                    id="event-start-time"
                    value={form.start_time}
                    onChange={(e) => setForm((prev) => ({ ...prev, start_time: e.target.value }))}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-medium text-slate-800 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
                  >
                    {TIME_OPTIONS.slice(0, -1).map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="event-end-time"
                    className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold text-slate-700"
                  >
                    <Clock className="h-3.5 w-3.5 text-slate-400" />
                    Kết thúc
                  </label>
                  <select
                    id="event-end-time"
                    value={form.end_time}
                    onChange={(e) => setForm((prev) => ({ ...prev, end_time: e.target.value }))}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-medium text-slate-800 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
                  >
                    {timeLabelToMinutes(form.end_time) > GRID_END_HOUR * 60 && (
                      <option value={form.end_time} disabled>
                        {form.end_time} (lịch hiện tại)
                      </option>
                    )}
                    {TIME_OPTIONS.slice(1).map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                  {timeLabelToMinutes(form.end_time) > GRID_END_HOUR * 60 && (
                    <p className="mt-1 text-[11px] text-amber-700">
                      Chọn giờ kết thúc không muộn hơn 22:00 để lưu chỉnh sửa.
                    </p>
                  )}
                </div>
              </div>

              {!(isRecurringEdit && editScope === 'exception') && (
                <>
                  {/* Lặp hàng tuần vs Ngày cụ thể */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                    <label className="flex cursor-pointer items-center justify-between gap-2">
                      <span className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                        <Repeat className="h-4 w-4 text-indigo-500" />
                        Lặp lại hàng tuần
                      </span>
                      <input
                        type="checkbox"
                        checked={form.is_recurring}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, is_recurring: e.target.checked }))
                        }
                        className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                    </label>

                    <div className="mt-3">
                      {form.is_recurring ? (
                        <div>
                          <label
                            htmlFor="event-dow"
                            className="mb-1 block text-xs font-medium text-slate-500"
                          >
                            Ngày lặp trong tuần
                          </label>
                          <select
                            id="event-dow"
                            value={form.day_of_week}
                            onChange={(e) => handleDayOfWeekChange(Number(e.target.value))}
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-800 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
                          >
                            {WEEKDAY_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label} hàng tuần
                              </option>
                            ))}
                          </select>
                        </div>
                      ) : (
                        <div>
                          <label
                            htmlFor="event-date"
                            className="mb-1 block text-xs font-medium text-slate-500"
                          >
                            Ngày cụ thể
                          </label>
                          <input
                            id="event-date"
                            type="date"
                            value={form.specific_date}
                            onChange={(e) => handleSpecificDateChange(e.target.value)}
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-800 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Trạng thái: busy | tentative | free */}
                  <div>
                    <p className="mb-1.5 text-sm font-semibold text-slate-700">Trạng thái</p>
                    <div className="grid grid-cols-3 gap-2">
                      {STATUS_OPTIONS.map((opt) => {
                        const active = form.status === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => setForm((prev) => ({ ...prev, status: opt.value }))}
                            className={`rounded-xl border px-2.5 py-2 text-left transition ${
                              active
                                ? opt.activeClass
                                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                            }`}
                          >
                            <div className="text-xs font-bold">{opt.label}</div>
                            <div className="mt-0.5 text-[10px] opacity-80">{opt.desc}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Hiển thị: private | group */}
                  <div>
                    <p className="mb-1.5 text-sm font-semibold text-slate-700">Quyền riêng tư</p>
                    <div className="grid grid-cols-2 gap-2">
                      {(
                        [
                          {
                            value: 'private' as EventVisibility,
                            icon: Lock,
                            title: 'Riêng tư',
                            desc: 'Nhóm chỉ thấy "Bận (Riêng tư)"',
                          },
                          {
                            value: 'group' as EventVisibility,
                            icon: Eye,
                            title: 'Hiển thị với nhóm',
                            desc: 'Thành viên nhóm thấy tiêu đề',
                          },
                        ]
                      ).map((opt) => {
                        const Icon = opt.icon;
                        const active = form.visibility === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() =>
                              setForm((prev) => ({ ...prev, visibility: opt.value }))
                            }
                            className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-left transition ${
                              active
                                ? 'border-indigo-500 bg-indigo-50 text-indigo-900 ring-1 ring-indigo-500/20'
                                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                            }`}
                          >
                            <Icon className="mt-0.5 h-4 w-4 shrink-0" />
                            <div>
                              <div className="text-xs font-bold">{opt.title}</div>
                              <div className="text-[10px] opacity-80">{opt.desc}</div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}
            </>
          )}

          {isRecurringEdit && editScope === 'exception' && exceptionAction === 'skip' && (
            <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs text-rose-800">
              <SkipForward className="mt-0.5 h-4 w-4 shrink-0" />
              <p>
                Buổi <strong>{editingBlock?.title || 'lịch lặp'}</strong> sẽ được bỏ qua riêng ngày{' '}
                <strong>{occurrenceDateStr}</strong> (ghi vào bảng <code>event_exceptions</code>).
                Các tuần khác vẫn giữ nguyên lịch lặp gốc.
              </p>
            </div>
          )}

          {/* Footer actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
            <div className="flex items-center gap-1.5">
              {mode === 'edit' && editingBlock && (
                <>
                  {!confirmDelete ? (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      disabled={isSubmitting}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-white px-3 py-2 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {editingBlock.is_recurring ? 'Xóa chuỗi' : 'Xóa'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleDeleteAll}
                      disabled={isSubmitting}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-rose-700 disabled:opacity-50"
                    >
                      {isSubmitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Xác nhận xóa
                    </button>
                  )}

                  {editingBlock.is_recurring && editScope === 'series' && (
                    <button
                      type="button"
                      onClick={handleQuickSkipThisWeek}
                      disabled={isSubmitting}
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-600 transition hover:bg-slate-50"
                      title="Bỏ riêng buổi tuần này"
                    >
                      <SkipForward className="h-3.5 w-3.5" />
                      Hủy tuần này
                    </button>
                  )}
                </>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
                {isRecurringEdit && editScope === 'exception'
                  ? exceptionAction === 'skip'
                    ? 'Hủy buổi tuần này'
                    : 'Lưu giờ tuần này'
                  : mode === 'create'
                    ? 'Lưu lịch bận'
                    : 'Cập nhật'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
