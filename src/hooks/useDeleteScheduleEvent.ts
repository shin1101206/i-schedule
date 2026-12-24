import { useMutation, useQueryClient } from '@tanstack/react-query';
import { getSupabaseClient } from '../lib/supabase';
import { translateSupabaseError } from '../lib/errorMessages';

interface UseDeleteScheduleEventOptions {
  groupId: string | null;
  userId: string | undefined;
}

export function useDeleteScheduleEvent({
  groupId,
  userId,
}: UseDeleteScheduleEventOptions) {
  const queryClient = useQueryClient();

  const invalidateSchedule = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['schedule'], refetchType: 'active' }),
      queryClient.invalidateQueries({ queryKey: ['group-schedule'], refetchType: 'active' }),
      queryClient.invalidateQueries({ queryKey: ['personal-schedule'], refetchType: 'active' }),
    ]);
    await Promise.all([
      queryClient.refetchQueries({ queryKey: ['schedule'], type: 'active' }),
      queryClient.refetchQueries({ queryKey: ['group-schedule'], type: 'active' }),
      queryClient.refetchQueries({ queryKey: ['personal-schedule'], type: 'active' }),
    ]);
  };

  const deleteEventMutation = useMutation<void, Error, string>({
    mutationFn: async (eventId) => {
      if (!userId) throw new Error('Bạn cần đăng nhập để xóa lịch.');
      if (!eventId) throw new Error('Không xác định được lịch cần xóa.');

      const client = getSupabaseClient();
      const { error } = await client
        .from('schedule_events')
        .delete()
        .eq('id', eventId)
        .eq('user_id', userId);

      if (error) {
        console.error('[deleteScheduleEvent] Delete failed:', {
          eventId,
          userId,
          groupId,
          error,
        });
        throw new Error(translateSupabaseError(error, 'Không thể xóa lịch bận.'));
      }
    },
    onSuccess: invalidateSchedule,
  });

  const skipOccurrenceMutation = useMutation<
    void,
    Error,
    { eventId: string; exceptionDate: string }
  >({
    mutationFn: async ({ eventId, exceptionDate }) => {
      if (!userId) throw new Error('Bạn cần đăng nhập để hủy buổi lịch lặp.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(exceptionDate)) {
        throw new Error('Ngày ngoại lệ phải theo định dạng YYYY-MM-DD.');
      }

      const client = getSupabaseClient();
      const { data: event, error: eventError } = await client
        .from('schedule_events')
        .select('id, user_id, is_recurring')
        .eq('id', eventId)
        .eq('user_id', userId)
        .maybeSingle();

      if (eventError) {
        console.error('[skipRecurringOccurrence] Owner check failed:', {
          eventId,
          userId,
          error: eventError,
        });
        throw new Error(translateSupabaseError(eventError, 'Không thể kiểm tra lịch lặp.'));
      }
      if (!event) throw new Error('Không tìm thấy lịch thuộc tài khoản hiện tại.');
      if (!event.is_recurring) throw new Error('Lịch này không phải lịch lặp.');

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
        console.error('[skipRecurringOccurrence] Upsert failed:', {
          eventId,
          exceptionDate,
          userId,
          groupId,
          error,
        });
        throw new Error(
          translateSupabaseError(error, 'Không thể hủy buổi lịch lặp này.')
        );
      }
    },
    onSuccess: invalidateSchedule,
  });

  return {
    deleteScheduleEvent: deleteEventMutation.mutateAsync,
    skipRecurringOccurrence: skipOccurrenceMutation.mutateAsync,
    isDeleting: deleteEventMutation.isPending,
    isSkippingOccurrence: skipOccurrenceMutation.isPending,
  };
}
