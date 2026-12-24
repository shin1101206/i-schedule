import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getSupabaseClient, supabase } from '../lib/supabase';
import { translateSupabaseError } from '../lib/errorMessages';
import { normalizeTimeHHmmss, toISODateString } from '../lib/timeUtils';
import type { GroupWeekScheduleBlock } from '../types/schedule';
import type { ScheduleMode } from '../types/schedule';

export type RealtimeStatus = 'idle' | 'connecting' | 'subscribed' | 'error';

const REALTIME_DEBOUNCE_MS = 350;

interface UseScheduleOptions {
  groupId: string | null;
  weekStart: Date;
  enabled?: boolean;
  mode?: ScheduleMode;
  selectedMemberIds?: string[];
}

/**
 * Tải lịch tuần của nhóm qua RPC `get_group_week_schedule` (không đọc trực tiếp
 * bảng `schedule_events` để bảo vệ quyền riêng tư title của thành viên khác).
 * Đồng thời subscribe Supabase Realtime cho `schedule_events` và `event_exceptions`
 * có debounce trước khi refetch.
 */
export function useSchedule({
  groupId,
  weekStart,
  enabled = true,
  mode = 'group',
  selectedMemberIds = [],
}: UseScheduleOptions) {
  const queryClient = useQueryClient();
  const weekStartKey = toISODateString(weekStart);
  const selectedMemberKey = [...new Set(selectedMemberIds)].sort();
  const [realtimeStatus, setRealtimeStatus] = useState<RealtimeStatus>('idle');
  const debounceTimerRef = useRef<number | null>(null);

  const canQuery = Boolean(enabled && groupId && supabase);

  const scheduleQuery = useQuery<GroupWeekScheduleBlock[], Error>({
    queryKey: ['schedule', 'group-schedule', groupId, weekStartKey, mode, selectedMemberKey],
    enabled: canQuery,
    staleTime: 30_000,
    queryFn: async () => {
      const client = getSupabaseClient();
      const { data, error } = await client.rpc('get_group_week_schedule', {
        p_group_id: groupId!,
        p_week_start: weekStartKey,
      });

      if (error) {
        throw new Error(translateSupabaseError(error, 'Không thể tải lịch tuần của nhóm.'));
      }

      const rows = Array.isArray(data) ? data : [];
      // Đảm bảo phía client giữ đúng masking từ RPC và không lộ title lịch private của người khác
      return (rows as GroupWeekScheduleBlock[]).map((item) => {
        const canSeeTitle = item.is_own || item.visibility === 'group';
        const eventDate = typeof item.event_date === 'string'
          ? item.event_date.slice(0, 10)
          : null;
        let startTime = item.start_time;
        let endTime = item.end_time;
        try {
          startTime = normalizeTimeHHmmss(item.start_time);
          endTime = normalizeTimeHHmmss(item.end_time);
        } catch (error) {
          console.warn('[useSchedule] Unexpected time value from RPC:', {
            event_id: item.event_id,
            start_time: item.start_time,
            end_time: item.end_time,
            error,
          });
        }
        return {
          ...item,
          event_date: eventDate,
          occurrence_date: item.occurrence_date ?? eventDate,
          status: item.status ?? 'busy',
          start_time: startTime,
          end_time: endTime,
          title: canSeeTitle ? item.title : null,
          display_title: canSeeTitle
            ? (item.display_title ?? item.title ?? 'Bận')
            : (item.display_title ?? 'Bận (Riêng tư)'),
        };
      });
    },
  });

  useEffect(() => {
    if (scheduleQuery.error) {
      console.error('[useSchedule] RPC get_group_week_schedule failed:', scheduleQuery.error);
    }
  }, [scheduleQuery.error]);

  useEffect(() => {
    if (!canQuery || !groupId || !supabase) {
      setRealtimeStatus('idle');
      return;
    }

    setRealtimeStatus('connecting');

    const triggerDebouncedRefetch = () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = window.setTimeout(() => {
        void queryClient.invalidateQueries({ queryKey: ['schedule'], refetchType: 'active' });
      }, REALTIME_DEBOUNCE_MS);
    };

    const channel = supabase
      .channel(`schedule-sync:${groupId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'schedule_events' },
        triggerDebouncedRefetch
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'event_exceptions' },
        triggerDebouncedRefetch
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setRealtimeStatus('subscribed');
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setRealtimeStatus('error');
        } else {
          setRealtimeStatus('connecting');
        }
      });

    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      void supabase?.removeChannel(channel);
    };
  }, [canQuery, groupId, queryClient]);

  const blocks = scheduleQuery.data ?? [];
  const ownBlocks = useMemo(() => blocks.filter((block) => block.is_own), [blocks]);

  return {
    blocks,
    ownBlocks,
    weekStartKey,
    isLoading: scheduleQuery.isLoading,
    isFetching: scheduleQuery.isFetching,
    error: scheduleQuery.error?.message ?? null,
    refetch: scheduleQuery.refetch,
    realtimeStatus,
  };
}
