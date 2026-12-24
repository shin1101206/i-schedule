import { useMemo, useState, type FormEvent } from 'react';
import { addDays } from 'date-fns';
import {
  AlertTriangle,
  Check,
  Eye,
  HelpCircle,
  Loader2,
  Lock,
  Repeat,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { getSupabaseClient } from '../lib/supabase';
import { translateSupabaseError } from '../lib/errorMessages';
import {
  doesBlockMatchDay,
  formatTimeShort,
  getIsoDayOfWeek,
  parseBlockTimeToMinutes,
  timeLabelToMinutes,
  toISODateString,
} from '../lib/timeUtils';
import type {
  AIParseItem,
  AIParseResponse,
  EventStatus,
  EventVisibility,
  GroupWeekScheduleBlock,
} from '../types/schedule';

interface AIQuickBarProps {
  weekStart: Date;
  ownBlocks: GroupWeekScheduleBlock[];
  isSaving: boolean;
  onConfirmSave: (items: AIParseItem[]) => Promise<number>;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
  onOpenPlanner?: () => void;
  value?: string;
  onChange?: (value: string) => void;
  onAnalyze?: (value: string) => void | Promise<void>;
  onSuggestPlan?: () => void;
}

const MAX_LENGTH = 300;

const WEEKDAY_OPTIONS = [
  { value: 1, label: 'Thứ 2' },
  { value: 2, label: 'Thứ 3' },
  { value: 3, label: 'Thứ 4' },
  { value: 4, label: 'Thứ 5' },
  { value: 5, label: 'Thứ 6' },
  { value: 6, label: 'Thứ 7' },
  { value: 7, label: 'Chủ Nhật' },
];

function resolveDateForDraft(item: AIParseItem, weekStart: Date): string {
  if (item.specific_date && /^\d{4}-\d{2}-\d{2}$/.test(item.specific_date)) {
    return item.specific_date;
  }
  const dow = item.day_of_week && item.day_of_week >= 1 && item.day_of_week <= 7
    ? item.day_of_week
    : getIsoDayOfWeek(weekStart);
  return toISODateString(addDays(weekStart, dow - 1));
}

function getVietnamDateString(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function getConfidenceBadge(confidence: number): { label: string; className: string } {
  if (confidence >= 0.8) {
    return { label: `Tin cậy ${Math.round(confidence * 100)}%`, className: 'bg-emerald-100 text-emerald-800' };
  }
  if (confidence >= 0.55) {
    return { label: `Khá chắc ${Math.round(confidence * 100)}%`, className: 'bg-amber-100 text-amber-800' };
  }
  return { label: `Cần xem lại ${Math.round(confidence * 100)}%`, className: 'bg-rose-100 text-rose-800' };
}

function findConflictsForItem(
  item: AIParseItem,
  ownBlocks: GroupWeekScheduleBlock[],
  weekStart: Date
): GroupWeekScheduleBlock[] {
  if (item.status === 'free') return [];
  const startMin = timeLabelToMinutes(item.start_time);
  const endMin = timeLabelToMinutes(item.end_time);
  if (endMin <= startMin) return [];

  const targetDateStr = resolveDateForDraft(item, weekStart);
  const [y, m, d] = targetDateStr.split('-').map(Number);
  const targetDay = new Date(y, (m ?? 1) - 1, d ?? 1);
  if (Number.isNaN(targetDay.getTime())) return [];

  return ownBlocks.filter((block) => {
    if (block.status === 'free') return false;
    if (!doesBlockMatchDay(block, targetDay)) return false;
    const bStartMin = parseBlockTimeToMinutes(block.start_time);
    const bEndMin = parseBlockTimeToMinutes(block.end_time);
    if (bStartMin === null || bEndMin === null) return false;
    return startMin < bEndMin && endMin > bStartMin;
  });
}

export function AIQuickBar({
  weekStart,
  ownBlocks,
  isSaving,
  onConfirmSave,
  onNotify,
  onOpenPlanner,
  value,
  onChange,
  onAnalyze,
  onSuggestPlan,
}: AIQuickBarProps) {
  const [internalText, setInternalText] = useState('');
  const text = value ?? internalText;
  const [isParsing, setIsParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [draftItems, setDraftItems] = useState<AIParseItem[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [clarification, setClarification] = useState<string | null>(null);

  const conflictsByIndex = useMemo(
    () => draftItems.map((item) => findConflictsForItem(item, ownBlocks, weekStart)),
    [draftItems, ownBlocks, weekStart]
  );

  const hasInvalidItem = useMemo(
    () =>
      draftItems.some(
        (item) =>
          !item.title.trim() ||
          timeLabelToMinutes(item.end_time) <= timeLabelToMinutes(item.start_time)
      ),
    [draftItems]
  );

  const clearDraft = () => {
    setDraftItems([]);
    setWarnings([]);
    setClarification(null);
    setParseError(null);
  };

  const handleParse = async (event?: FormEvent<HTMLFormElement>, overrideText?: string) => {
    event?.preventDefault();
    const promptText = (overrideText ?? text).trim();
    if (!promptText) {
      setParseError('Vui lòng nhập câu mô tả lịch bận.');
      return;
    }
    if (promptText.length > MAX_LENGTH) {
      setParseError(`Nội dung tối đa ${MAX_LENGTH} ký tự.`);
      return;
    }
    if (onAnalyze) {
      setIsParsing(true);
      setParseError(null);
      try {
        await onAnalyze(promptText);
      } catch (err) {
        setParseError(err instanceof Error ? err.message : 'Không thể phân tích AI.');
      } finally {
        setIsParsing(false);
      }
      return;
    }

    setIsParsing(true);
    setParseError(null);
    setClarification(null);
    setWarnings([]);

    try {
      const client = getSupabaseClient();
      const timezone = 'Asia/Ho_Chi_Minh';

      const { data, error } = await client.functions.invoke<AIParseResponse>(
        'smooth-responder',
        {
          body: {
            text: promptText,
            current_date: getVietnamDateString(),
            timezone,
          },
        }
      );

      if (error) {
        let detailedMessage: string | null = null;
        if (error && typeof error === 'object' && 'context' in error) {
          const ctx = (error as { context?: unknown }).context;
          if (ctx instanceof Response) {
            try {
              const payload = (await ctx.json()) as { error?: unknown };
              if (typeof payload.error === 'string' && payload.error.trim()) {
                detailedMessage = payload.error.trim();
              }
            } catch {
              // Bỏ qua nếu body không phải JSON
            }
          }
        }
        throw new Error(
          detailedMessage ??
            translateSupabaseError(
              error,
              'Không gọi được Edge Function smooth-responder. Kiểm tra deploy và GROQ_API_KEY.'
            )
        );
      }

      const rawItems = Array.isArray(data?.items) ? data.items : [];
      const normalizedItems = rawItems.map((item) => {
        if (item.is_recurring) {
          return {
            ...item,
            day_of_week:
              typeof item.day_of_week === 'number' &&
              item.day_of_week >= 1 &&
              item.day_of_week <= 7
                ? item.day_of_week
                : 1,
            specific_date: null,
          };
        }
        const resolvedDate = resolveDateForDraft(item, weekStart);
        return {
          ...item,
          day_of_week: null,
          specific_date: resolvedDate,
        };
      });

      setDraftItems(normalizedItems);
      setWarnings(Array.isArray(data?.warnings) ? data.warnings : []);
      setClarification(data?.clarification_needed ?? null);

      if (normalizedItems.length === 0 && !data?.clarification_needed) {
        setParseError('Chưa nhận diện được lịch cụ thể. Hãy thử ghi rõ thứ và khung giờ.');
      }
    } catch (err) {
      setParseError(
        err instanceof Error ? err.message : 'Không thể phân tích câu tiếng Việt lúc này.'
      );
    } finally {
      setIsParsing(false);
    }
  };

  const updateDraftItem = (index: number, patch: Partial<AIParseItem>) => {
    setDraftItems((prev) =>
      prev.map((item, idx) => {
        if (idx !== index) return item;
        const merged = { ...item, ...patch };
        if (typeof patch.is_recurring === 'boolean') {
          if (patch.is_recurring) {
            merged.day_of_week =
              typeof merged.day_of_week === 'number' &&
              merged.day_of_week >= 1 &&
              merged.day_of_week <= 7
                ? merged.day_of_week
                : getIsoDayOfWeek(weekStart);
            merged.specific_date = null;
          } else {
            merged.specific_date = resolveDateForDraft(
              { ...merged, is_recurring: false },
              weekStart
            );
            merged.day_of_week = null;
          }
        }
        if (patch.day_of_week && merged.is_recurring) {
          merged.day_of_week = patch.day_of_week;
          merged.specific_date = null;
        }
        if (patch.specific_date && !merged.is_recurring) {
          merged.specific_date = patch.specific_date;
          merged.day_of_week = null;
        }
        return merged;
      })
    );
  };

  const removeDraftItem = (index: number) => {
    setDraftItems((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleSaveConfirmed = async () => {
    if (draftItems.length === 0 || hasInvalidItem) return;
    try {
      const prepared = draftItems.map((item) => {
        if (item.is_recurring) {
          return {
            ...item,
            day_of_week: item.day_of_week ?? 1,
            specific_date: null,
          };
        }
        return {
          ...item,
          day_of_week: null,
          specific_date: resolveDateForDraft(item, weekStart),
        };
      });
      const count = await onConfirmSave(prepared);
      onNotify('success', `Đã lưu ${count} lịch bận từ AI.`);
      setInternalText('');
      clearDraft();
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Không thể lưu lịch từ AI.');
    }
  };

  return (
    <section className="shrink-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 shadow-none">
      {/* Thanh nhập nhanh tiếng Việt */}
      <form onSubmit={handleParse} className="flex items-center gap-2">
        <div className="relative flex-1">
          <input
            type="text"
            maxLength={MAX_LENGTH}
            value={text}
            onChange={(e) => {
              setInternalText(e.target.value);
              onChange?.(e.target.value);
            }}
            placeholder='Nhập lịch:'
            className="h-9 w-full rounded-md border border-slate-200 bg-slate-50/70 px-3 pr-12 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-slate-400 focus:bg-white"
            disabled={isParsing || isSaving}
            aria-label="Nhập câu tiếng Việt mô tả lịch"
          />
          <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] tabular-nums text-slate-400">
            {text.length}/{MAX_LENGTH}
          </span>
        </div>

        <button
          type="submit"
          disabled={isParsing || isSaving || !text.trim()}
          className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-md bg-slate-800 px-3 text-sm font-semibold text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isParsing ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Send className="h-4 w-4" />
          )}
          Thêm
        </button>
        {(onSuggestPlan || onOpenPlanner) && (
          <button
            type="button"
            onClick={onSuggestPlan ?? onOpenPlanner}
            className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 text-sm font-medium text-slate-600 transition hover:bg-slate-50"
          >
            <Sparkles className="h-4 w-4" />
            Gợi ý
          </button>
        )}
      </form>

      {/* Lỗi gọi API / validate */}
      {parseError && (
        <div
          role="alert"
          className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"
        >
          <span>{parseError}</span>
          <button
            type="button"
            onClick={() => setParseError(null)}
            className="text-rose-500 hover:text-rose-700"
            aria-label="Đóng lỗi"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Câu hỏi làm rõ (clarification_needed) */}
      {clarification && (
        <div
          role="status"
          className="mt-2.5 flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs text-sky-900"
        >
          <HelpCircle className="mt-0.5 h-4 w-4 shrink-0 text-sky-600" />
          <div className="flex-1">
            <span className="font-semibold">Cần làm rõ thêm: </span>
            {clarification}
          </div>
        </div>
      )}

      {/* Cảnh báo chung từ AI */}
      {warnings.length > 0 && (
        <div className="mt-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-900">
          {warnings.map((w, idx) => (
            <div key={idx} className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      {/* Confirm Card(s) */}
      {draftItems.length > 0 && (
        <div className="mt-2 max-h-[38vh] space-y-2.5 overflow-y-auto rounded-xl border border-indigo-200 bg-white p-3 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wide text-indigo-700">
                Xác nhận {draftItems.length} lịch trước khi lưu
              </h3>
              <p className="text-[11px] text-slate-500">
                Chỉnh nhanh ngày, giờ, quyền riêng tư hoặc lặp lại trước khi bấm xác nhận.
              </p>
            </div>
            <button
              type="button"
              onClick={clearDraft}
              disabled={isSaving}
              className="rounded-lg px-2 py-1 text-xs font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-700"
            >
              Hủy bản nháp
            </button>
          </div>

          <div className="space-y-2">
            {draftItems.map((item, idx) => {
              const conflicts = conflictsByIndex[idx] ?? [];
              const badge = getConfidenceBadge(item.confidence);
              const badRange =
                timeLabelToMinutes(item.end_time) <= timeLabelToMinutes(item.start_time);

              return (
                <div
                  key={idx}
                  className={`rounded-xl border p-3 transition ${
                    badRange
                      ? 'border-rose-300 bg-rose-50/40'
                      : conflicts.length > 0
                        ? 'border-amber-300 bg-amber-50/35'
                        : 'border-slate-200 bg-slate-50/40'
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={item.title}
                      onChange={(e) => updateDraftItem(idx, { title: e.target.value })}
                      className="min-w-[180px] flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-semibold text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
                      placeholder="Tiêu đề lịch"
                    />
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${badge.className}`}>
                      {badge.label}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeDraftItem(idx)}
                      className="rounded-lg p-1 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                      aria-label="Xóa mục này"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                    {/* Lặp lại */}
                    <button
                      type="button"
                      onClick={() => updateDraftItem(idx, { is_recurring: !item.is_recurring })}
                      className={`inline-flex items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-semibold transition ${
                        item.is_recurring
                          ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <Repeat className="h-3.5 w-3.5" />
                      {item.is_recurring ? 'Lặp tuần' : '1 lần'}
                    </button>

                    {/* Ngày / Thứ */}
                    {item.is_recurring ? (
                      <select
                        value={item.day_of_week ?? 1}
                        onChange={(e) =>
                          updateDraftItem(idx, { day_of_week: Number(e.target.value) })
                        }
                        className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-800 outline-none focus:border-indigo-500"
                      >
                        {WEEKDAY_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="date"
                        value={item.specific_date ?? resolveDateForDraft(item, weekStart)}
                        onChange={(e) =>
                          updateDraftItem(idx, { specific_date: e.target.value })
                        }
                        className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-800 outline-none focus:border-indigo-500"
                      />
                    )}

                    {/* Giờ bắt đầu */}
                    <input
                      type="time"
                      value={item.start_time}
                      onChange={(e) => updateDraftItem(idx, { start_time: e.target.value })}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold tabular-nums text-slate-800 outline-none focus:border-indigo-500"
                      aria-label="Giờ bắt đầu"
                    />

                    {/* Giờ kết thúc */}
                    <input
                      type="time"
                      value={item.end_time}
                      onChange={(e) => updateDraftItem(idx, { end_time: e.target.value })}
                      className={`rounded-lg border bg-white px-2 py-1.5 text-xs font-semibold tabular-nums outline-none focus:border-indigo-500 ${
                        badRange ? 'border-rose-400 text-rose-700' : 'border-slate-200 text-slate-800'
                      }`}
                      aria-label="Giờ kết thúc"
                    />

                    {/* Trạng thái */}
                    <select
                      value={item.status}
                      onChange={(e) =>
                        updateDraftItem(idx, { status: e.target.value as EventStatus })
                      }
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-800 outline-none focus:border-indigo-500"
                    >
                      <option value="busy">Bận</option>
                      <option value="tentative">Tạm dự kiến</option>
                      <option value="free">Rảnh</option>
                    </select>

                    {/* Quyền riêng tư */}
                    <button
                      type="button"
                      onClick={() =>
                        updateDraftItem(idx, {
                          visibility: (item.visibility === 'private'
                            ? 'group'
                            : 'private') as EventVisibility,
                        })
                      }
                      className={`inline-flex items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-semibold transition ${
                        item.visibility === 'private'
                          ? 'border-slate-300 bg-white text-slate-700'
                          : 'border-emerald-300 bg-emerald-50 text-emerald-700'
                      }`}
                    >
                      {item.visibility === 'private' ? (
                        <>
                          <Lock className="h-3.5 w-3.5" />
                          Riêng tư
                        </>
                      ) : (
                        <>
                          <Eye className="h-3.5 w-3.5" />
                          Nhóm
                        </>
                      )}
                    </button>
                  </div>

                  {badRange && (
                    <p className="mt-1.5 text-[11px] font-medium text-rose-600">
                      Giờ kết thúc phải lớn hơn giờ bắt đầu.
                    </p>
                  )}

                  {conflicts.length > 0 && (
                    <div className="mt-2 flex items-start gap-1.5 rounded-lg bg-amber-100/75 px-2.5 py-1.5 text-[11px] text-amber-900">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                      <span>
                        Trùng giờ với:{' '}
                        <strong>
                          {conflicts
                            .map((c) => `${c.title || 'Lịch bận'} (${formatTimeShort(c.start_time)}–${formatTimeShort(c.end_time)})`)
                            .join(', ')}
                        </strong>
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={clearDraft}
              disabled={isSaving}
              className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-50"
            >
              Bỏ qua
            </button>
            <button
              type="button"
              onClick={handleSaveConfirmed}
              disabled={isSaving || hasInvalidItem}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSaving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              Xác nhận lưu ({draftItems.length})
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
