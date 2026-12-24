import { useMutation, useQueryClient } from '@tanstack/react-query';
import { getSupabaseClient } from '../lib/supabase';
import { translateSupabaseError } from '../lib/errorMessages';
import {
  normalizeTimeHHmmss,
  timeLabelToMinutes,
} from '../lib/timeUtils';
import type {
  AIParseItem,
  EventFormValues,
  EventStatus,
  EventVisibility,
} from '../types/schedule';

interface UseEventMutationsOptions {
  groupId: string | null;
  userId: string | undefined;
}

export interface ExceptionPayload {
  eventId: string;
  exceptionDate: string; // yyyy-MM-dd
  action: 'skip' | 'override';
  overrideStartTime?: string; // HH:mm
  overrideEndTime?: string; // HH:mm
  overrideTitle?: string;
}

export interface QuickBusyPayload {
  dateStr: string; // yyyy-MM-dd
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  title?: string;
}

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function validateTimeRange(startTime: string, endTime: string) {
  const normalizedStart = normalizeTimeHHmmss(startTime);
  const normalizedEnd = normalizeTimeHHmmss(endTime);
  if (timeLabelToMinutes(normalizedEnd) <= timeLabelToMinutes(normalizedStart)) {
    throw new Error('Giờ kết thúc phải lớn hơn giờ bắt đầu.');
  }
  return { start: normalizedStart, end: normalizedEnd };
}

/**
 * Chuẩn hóa cặp (day_of_week, specific_date) khớp constraint `valid_recurrence_target` Bước 1:
 * - is_recurring === true  -> day_of_week (1..7), specific_date = null
 * - is_recurring === false -> specific_date ("YYYY-MM-DD"), day_of_week = null
 */
export function buildScheduleEventPayload(params: {
  userId: string;
  groupId: string | null;
  title: string;
  status: EventFormValues['status'];
  visibility: EventFormValues['visibility'];
  is_recurring: boolean;
  day_of_week: number | null;
  specific_date: string | null;
  start_time: string;
  end_time: string;
  created_via?: 'manual' | 'ai';
}) {
  const trimmedTitle = params.title.trim();
  if (!trimmedTitle) {
    throw new Error('Vui lòng nhập tiêu đề lịch.');
  }

  const { start, end } = validateTimeRange(params.start_time, params.end_time);
  const status: EventStatus = params.status ?? 'busy';
  const visibility: EventVisibility = params.visibility ?? 'private';

  let dayOfWeek: number | null = null;
  let specificDate: string | null = null;

  if (params.is_recurring) {
    if (
      typeof params.day_of_week !== 'number' ||
      !Number.isInteger(params.day_of_week) ||
      params.day_of_week < 1 ||
      params.day_of_week > 7
    ) {
      throw new Error('Vui lòng chọn thứ hợp lệ (Thứ 2 – Chủ Nhật) cho lịch lặp.');
    }
    dayOfWeek = params.day_of_week;
    specificDate = null;
  } else {
    if (!params.specific_date || !ISO_DATE_REGEX.test(params.specific_date)) {
      throw new Error('Ngày cụ thể phải theo định dạng YYYY-MM-DD.');
    }
    specificDate = params.specific_date;
    dayOfWeek = null;
  }

  return {
    user_id: params.userId,
    group_id: params.groupId,
    title: trimmedTitle,
    status,
    visibility,
    is_recurring: params.is_recurring,
    day_of_week: dayOfWeek,
    specific_date: specificDate,
    start_time: start,
    end_time: end,
    ...(params.created_via ? { created_via: params.created_via } : {}),
  };
}

/**
 * Các mutation ghi dữ liệu lịch bận & ngoại lệ cho chính người dùng hiện tại.
 * - Cột start_time / end_time / override_start / override_end gửi dạng PostgreSQL `time` ("HH:mm:ss"),
 *   tuyệt đối không gọi `.toISOString()`.
 * - Tuân thủ constraint `valid_recurrence_target` và không sửa logic RLS Bước 1.
 */
export function useEventMutations({ groupId, userId }: UseEventMutationsOptions) {
  const queryClient = useQueryClient();

  const invalidateSchedule = async () => {
    if (groupId) {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['schedule'],
          refetchType: 'active',
        }),
        queryClient.invalidateQueries({
          queryKey: ['group-schedule', groupId],
          refetchType: 'active',
        }),
        queryClient.invalidateQueries({
          queryKey: ['personal-schedule', groupId],
          refetchType: 'active',
        }),
      ]);
    }
  };

  const createEventMutation = useMutation<void, Error, EventFormValues>({
    mutationFn: async (values) => {
      if (!userId) throw new Error('Bạn cần đăng nhập để thêm lịch.');
      if (!groupId) throw new Error('Vui lòng chọn một nhóm trước khi thêm lịch.');
      const payload = buildScheduleEventPayload({
        userId,
        groupId,
        ...values,
      });

      const client = getSupabaseClient();
      const { error } = await client.from('schedule_events').insert(payload);

      if (error) {
        console.error('[schedule] insert failed', { table: 'schedule_events', payload, error });
        throw new Error(translateSupabaseError(error, 'Không thể tạo lịch bận mới.'));
      }
    },
    onSuccess: invalidateSchedule,
  });

  const updateEventMutation = useMutation<
    void,
    Error,
    { eventId: string; values: EventFormValues }
  >({
    mutationFn: async ({ eventId, values }) => {
      if (!userId) throw new Error('Bạn cần đăng nhập để cập nhật lịch.');
      if (!groupId) throw new Error('Vui lòng chọn một nhóm trước khi cập nhật lịch.');
      const { user_id: _ignoredUserId, ...updatePayload } = buildScheduleEventPayload({
        userId,
        groupId,
        ...values,
      });
      void _ignoredUserId;

      const client = getSupabaseClient();
      const { error } = await client
        .from('schedule_events')
        .update(updatePayload)
        .eq('id', eventId)
        .eq('user_id', userId);

      if (error) {
        console.error('[schedule] update failed', { eventId, updatePayload, error });
        throw new Error(translateSupabaseError(error, 'Không thể cập nhật lịch bận.'));
      }
    },
    onSuccess: invalidateSchedule,
  });

  const deleteEventMutation = useMutation<void, Error, string>({
    mutationFn: async (eventId) => {
      if (!userId) throw new Error('Bạn cần đăng nhập để xóa lịch.');
      const client = getSupabaseClient();
      const { error } = await client
        .from('schedule_events')
        .delete()
        .eq('id', eventId)
        .eq('user_id', userId);

      if (error) {
        console.error('[schedule] delete failed', { eventId, userId, error });
        throw new Error(translateSupabaseError(error, 'Không thể xóa lịch bận.'));
      }
    },
    onSuccess: invalidateSchedule,
  });

  const upsertExceptionMutation = useMutation<void, Error, ExceptionPayload>({
    mutationFn: async (payload) => {
      if (!userId) throw new Error('Bạn cần đăng nhập để cập nhật ngoại lệ.');
      if (!ISO_DATE_REGEX.test(payload.exceptionDate)) {
        throw new Error('Ngày ngoại lệ phải theo định dạng YYYY-MM-DD.');
      }

      const client = getSupabaseClient();

      let overrideStart: string | null = null;
      let overrideEnd: string | null = null;
      if (payload.action === 'override') {
        if (!payload.overrideStartTime || !payload.overrideEndTime) {
          throw new Error('Vui lòng chọn đầy đủ giờ bắt đầu và kết thúc mới cho tuần này.');
        }
        const range = validateTimeRange(payload.overrideStartTime, payload.overrideEndTime);
        overrideStart = range.start;
        overrideEnd = range.end;
      }

      const { error } = await client.from('event_exceptions').upsert(
        {
          event_id: payload.eventId,
          exception_date: payload.exceptionDate,
          type: payload.action === 'skip' ? 'cancelled' : 'modified',
          override_start_time: payload.action === 'override' ? overrideStart : null,
          override_end_time: payload.action === 'override' ? overrideEnd : null,
        },
        { onConflict: 'event_id,exception_date' }
      );

      if (error) {
        console.error('[schedule] exception upsert failed', { payload, error });
        throw new Error(
          translateSupabaseError(error, 'Không thể lưu ngoại lệ cho tuần này.')
        );
      }
    },
    onSuccess: invalidateSchedule,
  });

  const skipRecurringOccurrenceMutation = useMutation<
    void,
    Error,
    { eventId: string; exceptionDate: string }
  >({
    mutationFn: async ({ eventId, exceptionDate }) => {
      if (!userId) throw new Error('Bạn cần đăng nhập để hủy buổi lịch lặp.');
      if (!ISO_DATE_REGEX.test(exceptionDate)) {
        throw new Error('Ngày ngoại lệ phải theo định dạng YYYY-MM-DD.');
      }

      const client = getSupabaseClient();
      const { error } = await client.from('event_exceptions').upsert(
        {
          event_id: eventId,
          exception_date: exceptionDate,
          type: 'cancelled',
          override_start_time: null,
          override_end_time: null,
        },
        { onConflict: 'event_id,exception_date' }
      );

      if (error) {
        console.error('[schedule] skip occurrence failed', { eventId, exceptionDate, error });
        throw new Error(
          translateSupabaseError(error, 'Không thể hủy buổi lịch lặp này.')
        );
      }
    },
    onSuccess: invalidateSchedule,
  });

  const quickMarkBusyMutation = useMutation<void, Error, QuickBusyPayload>({
    mutationFn: async ({ dateStr, startTime, endTime, title = 'Bận' }) => {
      if (!userId) throw new Error('Bạn cần đăng nhập để đánh dấu bận.');
      if (!groupId) throw new Error('Vui lòng chọn một nhóm trước khi đánh dấu bận.');
      const payload = buildScheduleEventPayload({
        userId,
        groupId,
        title: title.trim() || 'Bận',
        status: 'busy',
        visibility: 'private',
        is_recurring: false,
        day_of_week: null,
        specific_date: dateStr,
        start_time: startTime,
        end_time: endTime,
      });

      const client = getSupabaseClient();
      const { error } = await client.from('schedule_events').insert(payload);

      if (error) {
        console.error('[schedule] quick mark insert failed', { payload, error });
        throw new Error(translateSupabaseError(error, 'Không thể đánh dấu bận nhanh.'));
      }
    },
    onSuccess: invalidateSchedule,
  });

  const batchCreateAIItemsMutation = useMutation<number, Error, AIParseItem[]>({
    mutationFn: async (items) => {
      if (!userId) throw new Error('Bạn cần đăng nhập để lưu lịch.');
      if (!groupId) throw new Error('Vui lòng chọn một nhóm trước khi lưu lịch.');
      if (items.length === 0) throw new Error('Không có mục nào để lưu.');

      const rows = items.map((item) =>
        buildScheduleEventPayload({
          userId,
          groupId,
          title: item.title.trim() || 'Lịch bận',
          status: item.status,
          visibility: item.visibility,
          is_recurring: item.is_recurring,
          day_of_week: item.is_recurring ? item.day_of_week : null,
          specific_date: item.is_recurring ? null : item.specific_date,
          start_time: item.start_time,
          end_time: item.end_time,
          created_via: 'ai',
        })
      );

      const client = getSupabaseClient();
      const { error } = await client.from('schedule_events').insert(rows);
      if (error) {
        console.error('[schedule] batch AI insert failed', { rows, error });
        throw new Error(translateSupabaseError(error, 'Không thể lưu các lịch từ AI.'));
      }
      return rows.length;
    },
    onSuccess: invalidateSchedule,
  });

  return {
    createEvent: createEventMutation.mutateAsync,
    isCreating: createEventMutation.isPending,
    updateEvent: updateEventMutation.mutateAsync,
    isUpdating: updateEventMutation.isPending,
    deleteEvent: deleteEventMutation.mutateAsync,
    isDeleting: deleteEventMutation.isPending,
    upsertException: upsertExceptionMutation.mutateAsync,
    isSavingException: upsertExceptionMutation.isPending,
    skipRecurringOccurrence: skipRecurringOccurrenceMutation.mutateAsync,
    isSkippingOccurrence: skipRecurringOccurrenceMutation.isPending,
    quickMarkBusy: quickMarkBusyMutation.mutateAsync,
    isQuickMarking: quickMarkBusyMutation.isPending,
    batchCreateAIItems: batchCreateAIItemsMutation.mutateAsync,
    isSavingAIItems: batchCreateAIItemsMutation.isPending,
    isMutating:
      createEventMutation.isPending ||
      updateEventMutation.isPending ||
      deleteEventMutation.isPending ||
      upsertExceptionMutation.isPending ||
      skipRecurringOccurrenceMutation.isPending ||
      quickMarkBusyMutation.isPending ||
      batchCreateAIItemsMutation.isPending,
  };
}
