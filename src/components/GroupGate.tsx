import { useState, type FormEvent } from 'react';
import { CalendarDays, KeyRound, Loader2, LogOut, Plus, Users, X } from 'lucide-react';
import type { Group } from '../types/schedule';

interface GroupGateProps {
  userDisplayName: string;
  userEmail?: string;
  isCreatingGroup: boolean;
  isJoiningGroup: boolean;
  onCreateGroup: (name: string) => Promise<Group>;
  onJoinGroup: (code: string) => Promise<{ groupId: string | null }>;
  onSignOut?: () => void;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
  /** Hiển thị dạng modal khi user đã có nhóm nhưng muốn tạo/tham gia thêm */
  onClose?: () => void;
}

type GateTab = 'join' | 'create';

export function GroupGate({
  userDisplayName,
  userEmail,
  isCreatingGroup,
  isJoiningGroup,
  onCreateGroup,
  onJoinGroup,
  onSignOut,
  onNotify,
  onClose,
}: GroupGateProps) {
  const [tab, setTab] = useState<GateTab>('join');
  const [groupName, setGroupName] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const isBusy = isCreatingGroup || isJoiningGroup;

  const switchTab = (nextTab: GateTab) => {
    setTab(nextTab);
    setFormError(null);
  };

  const handleCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    const trimmed = groupName.trim();
    if (trimmed.length < 2) {
      setFormError('Tên nhóm cần tối thiểu 2 ký tự.');
      return;
    }
    try {
      const group = await onCreateGroup(trimmed);
      onNotify('success', `Đã tạo nhóm "${group.name}" (mã: ${group.invite_code}).`);
      setGroupName('');
      onClose?.();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Không thể tạo nhóm.');
    }
  };

  const handleJoin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    const cleaned = inviteCode.trim().toUpperCase();
    if (cleaned.length !== 6) {
      setFormError('Mã mời phải gồm đúng 6 ký tự.');
      return;
    }
    try {
      await onJoinGroup(cleaned);
      onNotify('success', 'Đã tham gia nhóm thành công.');
      setInviteCode('');
      onClose?.();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Không thể tham gia nhóm.');
    }
  };

  const card = (
    <div className="relative w-full max-w-md rounded-2xl border border-slate-200/80 bg-white p-6 shadow-xl shadow-slate-900/10 sm:p-8">
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
          aria-label="Đóng"
        >
          <X className="h-5 w-5" />
        </button>
      )}

      <div className="mb-6 flex items-center gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
          <Users className="h-5 w-5" />
        </div>
        <div>
          <h2 className="text-lg font-bold text-slate-900">
            {onClose ? 'Thêm nhóm làm việc' : 'Bắt đầu với nhóm của bạn'}
          </h2>
          <p className="text-xs text-slate-500">
            Xin chào, <span className="font-medium text-slate-700">{userDisplayName}</span>
          </p>
        </div>
      </div>

      <div className="mb-5 grid grid-cols-2 rounded-xl bg-slate-100 p-1">
        <button
          type="button"
          onClick={() => switchTab('join')}
          className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-sm font-medium transition ${
            tab === 'join'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-500 hover:text-slate-700'
          }`}
        >
          <KeyRound className="h-3.5 w-3.5" />
          Nhập mã mời
        </button>
        <button
          type="button"
          onClick={() => switchTab('create')}
          className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-sm font-medium transition ${
            tab === 'create'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-500 hover:text-slate-700'
          }`}
        >
          <Plus className="h-3.5 w-3.5" />
          Tạo nhóm mới
        </button>
      </div>

      {formError && (
        <div
          role="alert"
          className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700"
        >
          {formError}
        </div>
      )}

      {tab === 'join' ? (
        <form onSubmit={handleJoin} className="space-y-4" noValidate>
          <div>
            <label
              htmlFor="group-invite-code"
              className="mb-1.5 block text-sm font-medium text-slate-700"
            >
              Mã mời 6 ký tự
            </label>
            <input
              id="group-invite-code"
              type="text"
              maxLength={6}
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
              placeholder="VD: AB7K9P"
              className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-3 text-center font-mono text-lg font-bold tracking-[0.35em] text-slate-900 uppercase outline-none transition placeholder:font-normal placeholder:tracking-normal placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/15"
              disabled={isBusy}
              autoFocus
            />
            <p className="mt-1.5 text-xs text-slate-500">
              Nhập mã do trưởng nhóm chia sẻ để đồng bộ lịch ngay.
            </p>
          </div>
          <button
            type="submit"
            disabled={isBusy || inviteCode.length !== 6}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isJoiningGroup && <Loader2 className="h-4 w-4 animate-spin" />}
            Tham gia nhóm
          </button>
        </form>
      ) : (
        <form onSubmit={handleCreate} className="space-y-4" noValidate>
          <div>
            <label
              htmlFor="group-name"
              className="mb-1.5 block text-sm font-medium text-slate-700"
            >
              Tên nhóm
            </label>
            <input
              id="group-name"
              type="text"
              maxLength={60}
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder="VD: Nhóm đồ án cuối kỳ"
              className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/15"
              disabled={isBusy}
              autoFocus
            />
            <p className="mt-1.5 text-xs text-slate-500">
              Hệ thống sẽ tự sinh mã mời 6 ký tự sau khi tạo nhóm.
            </p>
          </div>
          <button
            type="submit"
            disabled={isBusy || groupName.trim().length < 2}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isCreatingGroup && <Loader2 className="h-4 w-4 animate-spin" />}
            Tạo nhóm &amp; lấy mã mời
          </button>
        </form>
      )}
    </div>
  );

  if (onClose) {
    return (
      <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]">
        {card}
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-br from-slate-50 via-indigo-50/40 to-slate-100 px-4 py-10">
      <div className="mb-6 flex items-center gap-2.5 text-slate-900">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white">
          <CalendarDays className="h-5 w-5" />
        </div>
        <span className="text-lg font-bold tracking-tight">Lịch Bận Nhóm Theo Tuần</span>
      </div>

      {card}

      {onSignOut && (
        <div className="mt-6 flex items-center gap-3 text-xs text-slate-500">
          {userEmail && <span className="truncate max-w-[220px]">{userEmail}</span>}
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-medium text-slate-600 transition hover:bg-white hover:text-rose-600"
          >
            <LogOut className="h-3.5 w-3.5" />
            Đăng xuất
          </button>
        </div>
      )}
    </div>
  );
}
