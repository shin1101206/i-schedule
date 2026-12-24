import { useEffect, useState, type FormEvent } from 'react';
import { CalendarPlus, Loader2, Sparkles, X } from 'lucide-react';
import { getSupabaseClient } from '../lib/supabase';
import type { PlanSuggestResponse, PlanSuggestion } from '../types/schedule';
import type { FreeSlot } from '../utils/freeSlotFinder';
import { filterFutureFreeSlots, getVietnamNow } from '../utils/freeSlotFinder';
import type { GroupWeekScheduleBlock } from '../types/schedule';
import { parseBlockTimeToMinutes } from '../lib/timeUtils';

const WEEKDAY_NAMES = ['Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'Chủ nhật'];

function getPeriod(startTime: string): string {
  const hour = Number.parseInt(startTime.split(':')[0] ?? '0', 10);
  if (hour < 12) return 'buổi sáng';
  if (hour < 18) return 'buổi chiều';
  return 'buổi tối';
}

function formatPlanDate(dateStr: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return dateStr;
  const [, year, month, day] = match;
  return `${day}/${month}/${year}`;
}

function parseTimeToMinutes(time: string): number {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(time);
  if (!match) return -1;
  return Number(match[1]) * 60 + Number(match[2]);
}

interface PlanSuggestModalProps {
  open: boolean;
  weekStart: string;
  freeSlots: FreeSlot[];
  busyEvents?: GroupWeekScheduleBlock[];
  onClose: () => void;
  onPreview: (plan: PlanSuggestion) => void;
  onSave: (plan: PlanSuggestion) => Promise<void>;
}

export function PlanSuggestModal({
  open,
  weekStart,
  freeSlots,
  busyEvents = [],
  onClose,
  onPreview,
  onSave,
}: PlanSuggestModalProps) {
  const [goal, setGoal] = useState('');
  const [duration, setDuration] = useState(60);
  const [period, setPeriod] = useState('linh hoạt');
  const [plans, setPlans] = useState<PlanSuggestion[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [safeFreeSlots, setSafeFreeSlots] = useState<FreeSlot[]>([]);

  useEffect(() => {
    if (!open) {
      setError(null);
      setPlans([]);
      setNote(null);
      setSafeFreeSlots([]);
    }
  }, [open]);

  if (!open) return null;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!goal.trim()) {
      setError('Vui lòng nhập mục tiêu kế hoạch.');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const safeFreeSlots = filterFutureFreeSlots(freeSlots)
        .map((slot) => {
          const [year, month, day] = slot.date.split('-').map(Number);
          const localDate = new Date(year, (month ?? 1) - 1, day ?? 1);
          const jsDay = localDate.getDay();
          const dayOfWeek = jsDay === 0 ? 7 : jsDay;
          const slotStart = parseTimeToMinutes(slot.start_time);
          const slotEnd = parseTimeToMinutes(slot.end_time);
          if (slotStart < 0 || slotEnd <= slotStart) return null;

          const hasConflict = busyEvents.some((event) => {
            if (event.status === 'free') return false;
            const eventDate =
              event.event_date?.slice(0, 10) ??
              event.occurrence_date?.slice(0, 10) ??
              event.specific_date?.slice(0, 10);
            if (eventDate && eventDate !== slot.date) return false;
            if (!eventDate && event.is_recurring && event.day_of_week !== dayOfWeek) return false;
            const eventStart = parseBlockTimeToMinutes(event.start_time);
            const eventEnd = parseBlockTimeToMinutes(event.end_time);
            return eventStart !== null &&
              eventEnd !== null &&
              eventStart < slotEnd &&
              eventEnd > slotStart;
          });
          return hasConflict ? null : { ...slot, day_of_week: dayOfWeek };
        })
        .filter((slot): slot is FreeSlot => Boolean(slot));
      setSafeFreeSlots(safeFreeSlots);

      if (safeFreeSlots.length === 0) {
        setError('Không còn khung giờ rảnh sau khi loại lịch bận.');
        setLoading(false);
        return;
      }

      const client = getSupabaseClient();
      const { todayStr, nowHm } = getVietnamNow();
      const { data, error: invokeError } = await client.functions.invoke<PlanSuggestResponse>(
        'smooth-responder',
        {
          body: {
            action: 'suggest_plan',
            goal: goal.trim(),
            duration_minutes: duration,
            preferred_period: period,
            week_start: weekStart,
            free_slots: safeFreeSlots,
            min_date: todayStr,
            current_time: nowHm,
          },
        }
      );
      if (invokeError) throw invokeError;
      const responseNow = getVietnamNow();
      const validPlans = (Array.isArray(data?.plans) ? data.plans : [])
        .filter((plan) => {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(plan.date)) return false;
          if (plan.date < responseNow.todayStr) return false;
          if (plan.date === responseNow.todayStr) {
            const endMinutes = parseTimeToMinutes(plan.end_time);
            if (endMinutes >= 0 && plan.end_time <= responseNow.nowHm) return false;
          }
          return true;
        })
        .filter((plan) =>
          safeFreeSlots.some((slot) =>
            slot.date === plan.date &&
            parseTimeToMinutes(plan.start_time) >= parseTimeToMinutes(slot.start_time) &&
            parseTimeToMinutes(plan.end_time) <= parseTimeToMinutes(slot.end_time)
          )
        );

      if (validPlans.length === 0 && safeFreeSlots.length > 0) {
        const fallbackSlot = safeFreeSlots[0];
        const fallbackEndMinutes =
          parseTimeToMinutes(fallbackSlot.start_time) + duration;
        const fallbackEnd = `${String(Math.floor(fallbackEndMinutes / 60)).padStart(2, '0')}:${String(fallbackEndMinutes % 60).padStart(2, '0')}`;
        validPlans.push({
          label: 'Phương án sớm nhất',
          date: fallbackSlot.date,
          day_of_week: fallbackSlot.day_of_week,
          start_time: fallbackSlot.start_time,
          end_time: fallbackEndMinutes <= parseTimeToMinutes(fallbackSlot.end_time)
            ? fallbackEnd
            : fallbackSlot.end_time,
          reason: 'Đây là khung giờ rảnh sớm nhất còn phù hợp trong tuần.',
          agenda_hint: goal.trim(),
        });
      }

      setPlans(validPlans);
      setNote(data?.note ?? null);
      if (validPlans.length === 0) setError('Không tìm thấy phương án phù hợp.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể gợi ý kế hoạch lúc này.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-[1px]" role="dialog" aria-modal="true">
      <div className="max-h-[82vh] w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-indigo-600">AI kế hoạch</p>
            <h2 className="mt-0.5 text-lg font-bold text-slate-900">Gợi ý khung giờ rảnh</h2>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100" aria-label="Đóng">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="max-h-[68vh] overflow-y-auto px-5 py-4">
          <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_130px_150px]">
            <input
              value={goal}
              onChange={(event) => setGoal(event.target.value)}
              placeholder="Mục tiêu: ôn bài, họp nhóm..."
              className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-indigo-500"
            />
            <select value={duration} onChange={(event) => setDuration(Number(event.target.value))} className="rounded-xl border border-slate-200 px-2 py-2.5 text-sm">
              <option value={30}>30 phút</option>
              <option value={60}>60 phút</option>
              <option value={90}>90 phút</option>
              <option value={120}>120 phút</option>
              <option value={180}>180 phút</option>
            </select>
            <select value={period} onChange={(event) => setPeriod(event.target.value)} className="rounded-xl border border-slate-200 px-2 py-2.5 text-sm">
              <option value="linh hoạt">Linh hoạt</option>
              <option value="buổi sáng">Buổi sáng</option>
              <option value="buổi chiều">Buổi chiều</option>
              <option value="buổi tối">Buổi tối</option>
            </select>
            <button type="submit" disabled={loading} className="sm:col-span-3 inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-60">
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              Gợi ý kế hoạch
            </button>
          </form>

          {error && <p className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}
          {note && <p className="mt-3 text-xs text-slate-500">{note}</p>}

          <div className="mt-3 space-y-2">
            {plans.map((plan, index) => (
              <article key={`${plan.date}-${plan.start_time}-${index}`} className="rounded-xl border border-slate-200 bg-slate-50/50 p-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">{plan.label}</h3>
                    {(() => {
                      const [year, month, day] = plan.date.split('-').map(Number);
                      const localDate = new Date(year, (month ?? 1) - 1, day ?? 1);
                      const jsDay = localDate.getDay();
                      const dayOfWeek = jsDay === 0 ? 7 : jsDay;
                      const matchedSlot = safeFreeSlots.find((slot) =>
                        slot.date === plan.date &&
                        parseTimeToMinutes(plan.start_time) >= parseTimeToMinutes(slot.start_time) &&
                        parseTimeToMinutes(plan.end_time) <= parseTimeToMinutes(slot.end_time)
                      );
                      return (
                        <p className="mt-1 text-xs font-semibold leading-relaxed text-indigo-700">
                          Hôm đó là {WEEKDAY_NAMES[dayOfWeek - 1]}, ngày {formatPlanDate(plan.date)},
                          {' '}khung giờ {plan.start_time}–{plan.end_time} ({getPeriod(plan.start_time)})
                          {matchedSlot
                            ? ` (${matchedSlot.available_count}/${matchedSlot.total_count} người rảnh).`
                            : '.'}
                        </p>
                      );
                    })()}
                  </div>
                </div>
                {plan.reason && (
                  <p className="mt-2 text-xs text-slate-600">
                    <span className="font-bold text-slate-800">Lý do:</span> {plan.reason}
                  </p>
                )}
                {plan.agenda_hint && (
                  <p className="mt-1 text-xs text-slate-600">
                    <span className="font-bold text-slate-800">Gợi ý nội dung:</span> {plan.agenda_hint}
                  </p>
                )}
                <div className="mt-3 flex gap-2">
                  <button type="button" onClick={() => onPreview(plan)} className="flex-1 rounded-lg border border-indigo-200 bg-white px-3 py-2 text-xs font-bold text-indigo-700 hover:bg-indigo-50">
                    Preview trên lưới
                  </button>
                  <button
                    type="button"
                    disabled={savingKey !== null}
                    onClick={async () => {
                      setSavingKey(`${plan.date}-${plan.start_time}`);
                      try {
                        await onSave(plan);
                      } finally {
                        setSavingKey(null);
                      }
                    }}
                    className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
                  >
                    {savingKey === `${plan.date}-${plan.start_time}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CalendarPlus className="h-3.5 w-3.5" />}
                    Chốt vào lịch
                  </button>
                </div>
              </article>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
