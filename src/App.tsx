import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { addWeeks, parseISO } from 'date-fns';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { useAuth } from './hooks/useAuth';
import { useGroup } from './hooks/useGroup';
import { useSchedule } from './hooks/useSchedule';
import { useEventMutations, type ExceptionPayload } from './hooks/useEventMutations';
import { useDeleteScheduleEvent } from './hooks/useDeleteScheduleEvent';
import { AuthView } from './components/AuthView';
import { GroupGate } from './components/GroupGate';
import { TopBar } from './components/TopBar';
import { WeekGrid } from './components/WeekGrid';
import { AIQuickBar } from './components/AIQuickBar';
import { SlotDrawer, type SelectedSlotDetail } from './components/SlotDrawer';
import { EventModal } from './components/EventModal';
import { ToastContainer } from './components/Toast';
import { PlanSuggestModal } from './components/PlanSuggestModal';
import { AccountModal } from './components/AccountModal';
import { DiscordNotificationModal } from './components/DiscordNotificationModal';
import { findFreeSlots } from './utils/freeSlotFinder';
import { missingSupabaseEnvVars, supabaseConfigError } from './lib/supabase';
import {
  formatTimeShort,
  getIsoDayOfWeek,
  getWeekStart,
  toISODateString,
} from './lib/timeUtils';
import type {
  EventFormValues,
  GroupWeekScheduleBlock,
  ScheduleMode,
  ToastMessage,
  PlanSuggestion,
} from './types/schedule';

interface ModalState {
  open: boolean;
  mode: 'create' | 'edit';
  initialValues: EventFormValues;
  editingBlock: GroupWeekScheduleBlock | null;
}

const createDefaultFormValues = (weekStart: Date): EventFormValues => ({
  title: '',
  status: 'busy',
  visibility: 'private',
  is_recurring: false,
  day_of_week: getIsoDayOfWeek(weekStart),
  specific_date: toISODateString(weekStart),
  start_time: '08:00',
  end_time: '09:00',
});

export default function App() {
  const auth = useAuth();
  const groupState = useGroup(auth.user?.id);
  const queryClient = useQueryClient();

  const [weekStart, setWeekStart] = useState<Date>(() => getWeekStart(new Date()));
  const [mode, setMode] = useState<ScheduleMode>('group');
  const [showGroupModal, setShowGroupModal] = useState(false);
  const [showPlanModal, setShowPlanModal] = useState(false);
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [showDiscordSettings, setShowDiscordSettings] = useState(false);
  const [previewPlan, setPreviewPlan] = useState<PlanSuggestion | null>(null);
  const [selectedSlotDetail, setSelectedSlotDetail] = useState<SelectedSlotDetail | null>(null);
  const [eventModal, setEventModal] = useState<ModalState>(() => ({
    open: false,
    mode: 'create',
    initialValues: createDefaultFormValues(getWeekStart(new Date())),
    editingBlock: null,
  }));

  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastTimersRef = useRef<Map<string, number>>(new Map());

  const schedule = useSchedule({
    groupId: groupState.activeGroup?.id ?? null,
    weekStart,
    enabled: Boolean(auth.user && groupState.activeGroup),
    mode,
    selectedMemberIds: groupState.members.map((member) => member.user_id),
  });

  const mutations = useEventMutations({
    groupId: groupState.activeGroup?.id ?? null,
    userId: auth.user?.id,
  });
  const deleteSchedule = useDeleteScheduleEvent({
    groupId: groupState.activeGroup?.id ?? null,
    userId: auth.user?.id,
  });

  const freeSlots = useMemo(
    () =>
      findFreeSlots({
        weekStart,
        events: schedule.blocks,
        selectedMemberIds: new Set(groupState.members.map((member) => member.user_id)),
        startHour: 6,
        endHour: 22,
        minDurationMinutes: 30,
      }),
    [groupState.members, schedule.blocks, weekStart]
  );

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const notify = useCallback(
    (type: ToastMessage['type'], message: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
      const timer = window.setTimeout(() => {
        dismissToast(id);
      }, 3600);
      toastTimersRef.current.set(id, timer);
    },
    [dismissToast]
  );

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
    };
  }, []);

  // Đóng drawer khi đổi tuần hoặc đổi chế độ
  useEffect(() => {
    setSelectedSlotDetail(null);
  }, [weekStart, mode, groupState.activeGroup?.id]);

  const handleSignOut = async () => {
    const result = await auth.signOut();
    if (result.ok) {
      setShowGroupModal(false);
      setShowAccountModal(false);
      setSelectedSlotDetail(null);
      notify('info', 'Đã đăng xuất.');
    } else {
      notify('error', result.error ?? 'Đăng xuất thất bại.');
    }
  };

  const handleSaveDisplayName = async (displayName: string) => {
    const result = await auth.updateDisplayName(displayName);
    if (result.ok) {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['group-members'] }),
        queryClient.invalidateQueries({ queryKey: ['schedule'] }),
      ]);
    }
    return result;
  };

  const openCreateModal = useCallback((initialValues: EventFormValues) => {
    setEventModal({
      open: true,
      mode: 'create',
      initialValues,
      editingBlock: null,
    });
  }, []);

  const openEditModal = useCallback(
    (block: GroupWeekScheduleBlock) => {
      const dateStr = block.occurrence_date ?? block.specific_date ?? null;
      let validDate = weekStart;
      if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
        const [y, m, d] = dateStr.split('-').map(Number);
        validDate = new Date(y, (m ?? 1) - 1, d ?? 1);
      } else {
        const parsedStart = parseISO(block.start_time);
        if (!Number.isNaN(parsedStart.getTime())) validDate = parsedStart;
      }

      setEventModal({
        open: true,
        mode: 'edit',
        editingBlock: block,
        initialValues: {
          title: block.title ?? '',
          status: block.status ?? 'busy',
          visibility: block.visibility ?? 'private',
          is_recurring: Boolean(block.is_recurring),
          day_of_week: block.day_of_week ?? getIsoDayOfWeek(validDate),
          specific_date: dateStr ?? toISODateString(validDate),
          start_time: formatTimeShort(block.start_time) || '08:00',
          end_time: formatTimeShort(block.end_time) || '09:00',
        },
      });
    },
    [weekStart]
  );

  const handleSaveEvent = async (values: EventFormValues, eventId?: string) => {
    if (eventId) {
      await mutations.updateEvent({ eventId, values });
      notify('success', 'Đã cập nhật lịch bận.');
    } else {
      await mutations.createEvent(values);
      notify('success', 'Đã thêm lịch bận mới.');
    }
  };

  const handleDeleteSeries = async (eventId: string) => {
    await mutations.deleteEvent(eventId);
    notify('success', 'Đã xóa lịch bận.');
  };

  const handleSaveException = async (payload: ExceptionPayload) => {
    await mutations.upsertException(payload);
    notify(
      'success',
      payload.action === 'skip'
        ? `Đã hủy buổi riêng ngày ${payload.exceptionDate}.`
        : `Đã đổi giờ riêng ngày ${payload.exceptionDate}.`
    );
  };

  const handleDeleteEvent = async (eventId: string) => {
    try {
      await deleteSchedule.deleteScheduleEvent(eventId);
      setSelectedSlotDetail(null);
      notify('success', 'Đã xóa lịch bận.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Không thể xóa lịch.');
      throw err;
    }
  };

  const handleSkipRecurringOccurrence = async (eventId: string, exceptionDate: string) => {
    try {
      await deleteSchedule.skipRecurringOccurrence({ eventId, exceptionDate });
      setSelectedSlotDetail(null);
      notify('success', `Đã hủy buổi lịch ngày ${exceptionDate}.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Không thể hủy buổi lịch.');
      throw err;
    }
  };

  const handlePreviewPlan = (plan: PlanSuggestion) => {
    setPreviewPlan(plan);
    const [year, month, day] = plan.date.split('-').map(Number);
    setWeekStart(getWeekStart(new Date(year, (month ?? 1) - 1, day ?? 1)));
  };

  const handleSavePlan = async (plan: PlanSuggestion) => {
    await mutations.createEvent({
      title: plan.agenda_hint?.trim() || plan.label,
      status: 'busy',
      visibility: 'private',
      is_recurring: false,
      day_of_week: plan.day_of_week,
      specific_date: plan.date,
      start_time: plan.start_time,
      end_time: plan.end_time,
    });
    setPreviewPlan(null);
    setShowPlanModal(false);
    notify('success', `Đã chốt kế hoạch ${plan.start_time}–${plan.end_time}.`);
  };

  const handleQuickMarkBusy = async (detail: SelectedSlotDetail) => {
    try {
      await mutations.quickMarkBusy({
        dateStr: detail.dateStr,
        startTime: detail.startTime,
        endTime: detail.endTime,
        title: 'Bận',
      });
      notify('success', `Đã đánh dấu bận nhanh (${detail.startTime} – ${detail.endTime}).`);
      setSelectedSlotDetail(null);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Không thể đánh dấu bận nhanh.');
    }
  };

  const handleOpenCustomFromDrawer = (detail: SelectedSlotDetail) => {
    setSelectedSlotDetail(null);
    openCreateModal({
      title: '',
      status: 'busy',
      visibility: 'private',
      is_recurring: false,
      day_of_week: getIsoDayOfWeek(detail.day),
      specific_date: detail.dateStr,
      start_time: detail.startTime,
      end_time: detail.endTime,
    });
  };

  // 1. Kiểm tra thiếu biến môi trường Supabase
  if (!auth.isConfigured) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <div className="w-full max-w-lg rounded-2xl border border-amber-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="mb-4 flex items-center gap-3 text-amber-700">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <h1 className="text-lg font-bold text-slate-900">Thiếu cấu hình Supabase</h1>
          </div>
          <p className="text-sm text-slate-600">{supabaseConfigError}</p>
          <div className="mt-4 rounded-xl bg-slate-900 p-3.5 font-mono text-xs text-slate-100">
            {missingSupabaseEnvVars.map((envName) => (
              <div key={envName}>{envName}=...</div>
            ))}
          </div>
          <p className="mt-4 text-xs text-slate-500">
            Sao chép <code className="rounded bg-slate-100 px-1 py-0.5">.env.example</code> thành{' '}
            <code className="rounded bg-slate-100 px-1 py-0.5">.env</code>, điền khóa public (anon)
            của dự án Supabase rồi khởi động lại dev server.
          </p>
        </div>
      </div>
    );
  }

  // 2. Loading phiên đăng nhập ban đầu
  if (auth.loading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-slate-50 text-slate-500">
        <Loader2 className="h-6 w-6 animate-spin text-indigo-600" />
        <span className="text-sm font-medium">Đang tải phiên đăng nhập...</span>
      </div>
    );
  }

  // 3. Chưa đăng nhập -> AuthView
  if (!auth.user) {
    return (
      <>
        <AuthView
          onSignIn={auth.signIn}
          onSignUp={auth.signUp}
          onNotify={notify}
          externalError={auth.error}
        />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  const userDisplayName =
    auth.profile?.display_name?.trim() || auth.user.email?.split('@')[0] || 'Bạn';

  // 4. Đang tải danh sách nhóm của user
  if (groupState.isLoadingGroups) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-slate-50 text-slate-500">
        <Loader2 className="h-6 w-6 animate-spin text-indigo-600" />
        <span className="text-sm font-medium">Đang tải danh sách nhóm...</span>
      </div>
    );
  }

  // Lỗi khi tải nhóm
  if (groupState.groupsError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <div className="w-full max-w-md rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-sm">
          <p className="text-sm font-medium text-rose-700">{groupState.groupsError}</p>
          <div className="mt-4 flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => void groupState.refetchGroups()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-700"
            >
              <RefreshCw className="h-4 w-4" />
              Thử lại
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-50"
            >
              Đăng xuất
            </button>
          </div>
        </div>
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </div>
    );
  }

  // 5. Chưa thuộc nhóm nào -> GroupGate
  if (!groupState.activeGroup) {
    return (
      <>
        <GroupGate
          userDisplayName={userDisplayName}
          userEmail={auth.user.email}
          isCreatingGroup={groupState.isCreatingGroup}
          isJoiningGroup={groupState.isJoiningGroup}
          onCreateGroup={groupState.createGroup}
          onJoinGroup={groupState.joinGroupByCode}
          onSignOut={handleSignOut}
          onNotify={notify}
        />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  // 6. Workspace chính
  return (
    <div className="h-screen overflow-hidden bg-slate-50 flex flex-col">
      <TopBar
        groups={groupState.groups}
        activeGroup={groupState.activeGroup}
        memberCount={groupState.members.length}
        weekStart={weekStart}
        mode={mode}
        realtimeStatus={schedule.realtimeStatus}
        userDisplayName={userDisplayName}
        onSelectGroup={(groupId) => groupState.setSelectedGroupId(groupId)}
        onOpenGroupModal={() => setShowGroupModal(true)}
        onPrevWeek={() => setWeekStart((prev) => getWeekStart(addWeeks(prev, -1)))}
        onNextWeek={() => setWeekStart((prev) => getWeekStart(addWeeks(prev, 1)))}
        onToday={() => setWeekStart(getWeekStart(new Date()))}
        onChangeMode={setMode}
        onOpenAccount={() => setShowAccountModal(true)}
        onOpenDiscordSettings={() => setShowDiscordSettings(true)}
        onSignOut={handleSignOut}
        onNotify={notify}
      />

      <DiscordNotificationModal
        open={showDiscordSettings}
        groupId={groupState.activeGroup.id}
        groupName={groupState.activeGroup.name}
        onClose={() => setShowDiscordSettings(false)}
        onNotify={notify}
      />

      <AccountModal
        open={showAccountModal}
        user={auth.user}
        profile={auth.profile}
        onClose={() => setShowAccountModal(false)}
        onSaveDisplayName={handleSaveDisplayName}
        onDeleteAccount={auth.deleteAccount}
        onNotify={notify}
      />

      <main className="mx-auto flex w-full max-w-[1440px] flex-1 min-h-0 flex-col gap-1.5 px-3 pb-2 pt-2 overflow-hidden">
        <AIQuickBar
          weekStart={weekStart}
          ownBlocks={schedule.ownBlocks}
          isSaving={mutations.isSavingAIItems}
          onConfirmSave={mutations.batchCreateAIItems}
          onNotify={notify}
          onSuggestPlan={() => setShowPlanModal(true)}
        />

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <WeekGrid
            weekStart={weekStart}
            mode={mode}
            blocks={schedule.blocks}
            members={groupState.members}
            currentUserId={auth.user.id}
            userDisplayName={userDisplayName}
            isLoading={schedule.isLoading}
            isFetching={schedule.isFetching}
            error={schedule.error}
            onRetry={() => void schedule.refetch()}
            onOpenCreateModal={openCreateModal}
            onOpenEditModal={openEditModal}
            onSelectHeatmapSlot={setSelectedSlotDetail}
            onDeleteEvent={handleDeleteEvent}
            onSkipRecurringOccurrence={handleSkipRecurringOccurrence}
            isDeleting={deleteSchedule.isDeleting}
            isSkippingOccurrence={deleteSchedule.isSkippingOccurrence}
            previewPlan={previewPlan}
          />
        </div>
      </main>

      <PlanSuggestModal
        open={showPlanModal}
        weekStart={toISODateString(weekStart)}
        freeSlots={freeSlots}
        busyEvents={schedule.blocks}
        onClose={() => setShowPlanModal(false)}
        onPreview={handlePreviewPlan}
        onSave={handleSavePlan}
      />

      <SlotDrawer
        detail={selectedSlotDetail}
        currentUserId={auth.user.id}
        currentUserName={userDisplayName}
        isQuickMarking={mutations.isQuickMarking}
        onClose={() => setSelectedSlotDetail(null)}
        onQuickMarkBusy={handleQuickMarkBusy}
        onOpenCustomModal={handleOpenCustomFromDrawer}
        onOpenEditModal={openEditModal}
        onDeleteEvent={handleDeleteEvent}
        onSkipRecurringOccurrence={handleSkipRecurringOccurrence}
        isDeleting={deleteSchedule.isDeleting}
        isSkippingOccurrence={deleteSchedule.isSkippingOccurrence}
      />

      <EventModal
        open={eventModal.open}
        mode={eventModal.mode}
        initialValues={eventModal.initialValues}
        editingBlock={eventModal.editingBlock}
        ownBlocks={schedule.ownBlocks}
        weekStart={weekStart}
        isSubmitting={mutations.isMutating}
        onClose={() => setEventModal((prev) => ({ ...prev, open: false }))}
        onSave={handleSaveEvent}
        onDeleteSeries={handleDeleteSeries}
        onSaveException={handleSaveException}
      />

      {showGroupModal && (
        <GroupGate
          userDisplayName={userDisplayName}
          isCreatingGroup={groupState.isCreatingGroup}
          isJoiningGroup={groupState.isJoiningGroup}
          onCreateGroup={groupState.createGroup}
          onJoinGroup={groupState.joinGroupByCode}
          onNotify={notify}
          onClose={() => setShowGroupModal(false)}
        />
      )}

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
