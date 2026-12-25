import { useState } from 'react';
import {
  Bell,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  LogOut,
  Plus,
  User,
  Users,
} from 'lucide-react';
import type { GroupWithRole, ScheduleMode } from '../types/schedule';
import type { RealtimeStatus } from '../hooks/useSchedule';
import { formatWeekRangeLabel } from '../lib/timeUtils';
import { BrandLogo } from './BrandLogo';

interface TopBarProps {
  groups: GroupWithRole[];
  activeGroup: GroupWithRole;
  memberCount: number;
  weekStart: Date;
  mode: ScheduleMode;
  realtimeStatus: RealtimeStatus;
  userDisplayName: string;
  onSelectGroup: (groupId: string) => void;
  onOpenGroupModal: () => void;
  onPrevWeek: () => void;
  onNextWeek: () => void;
  onToday: () => void;
  onChangeMode: (mode: ScheduleMode) => void;
  onOpenAccount: () => void;
  onOpenDiscordSettings: () => void;
  onSignOut: () => void;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

const REALTIME_BADGE: Record<RealtimeStatus, { dot: string; label: string }> = {
  subscribed: { dot: 'bg-emerald-500', label: 'Trực tiếp' },
  connecting: { dot: 'bg-amber-400 animate-pulse', label: 'Đang kết nối' },
  error: { dot: 'bg-rose-500', label: 'Mất đồng bộ' },
  idle: { dot: 'bg-slate-300', label: 'Chờ' },
};

export function TopBar({
  groups,
  activeGroup,
  memberCount,
  weekStart,
  mode,
  realtimeStatus,
  userDisplayName,
  onSelectGroup,
  onOpenGroupModal,
  onPrevWeek,
  onNextWeek,
  onToday,
  onChangeMode,
  onOpenAccount,
  onOpenDiscordSettings,
  onSignOut,
  onNotify,
}: TopBarProps) {
  const [copied, setCopied] = useState(false);

  const handleCopyInviteCode = async () => {
    try {
      await navigator.clipboard.writeText(activeGroup.invite_code);
      setCopied(true);
      onNotify('success', `Đã sao chép mã mời ${activeGroup.invite_code}.`);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify('error', `Không thể sao chép. Mã mời: ${activeGroup.invite_code}`);
    }
  };

  const statusMeta = REALTIME_BADGE[realtimeStatus];
  const userInitial = userDisplayName.trim().charAt(0).toUpperCase() || 'U';

  return (
    <header className="h-14 shrink-0 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between gap-2 px-3 sm:px-5">
        {/* Cụm trái: Thương hiệu + Chọn nhóm + Mã mời */}
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex items-center gap-2 pr-1">
            <BrandLogo variant="mark" className="h-8 w-8 shrink-0" />
            <span className="hidden text-sm font-bold tracking-tight text-slate-900 sm:inline">
              iSked
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <select
              aria-label="Chọn nhóm"
              value={activeGroup.id}
              onChange={(e) => onSelectGroup(e.target.value)}
              className="max-w-[200px] rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-sm font-semibold text-slate-800 outline-none transition hover:bg-white focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
            >
              {groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onOpenGroupModal}
              title="Tạo hoặc tham gia nhóm khác"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-600"
              aria-label="Tạo hoặc tham gia nhóm khác"
            >
              <Plus className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onOpenDiscordSettings}
              title="Cài đặt thông báo Discord"
              aria-label="Cài đặt thông báo Discord"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-600"
            >
              <Bell className="h-4 w-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={handleCopyInviteCode}
            title="Sao chép mã mời nhóm"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700"
          >
            <span className="text-slate-400">Mã:</span>
            <span className="font-mono font-bold tracking-wider text-slate-800">
              {activeGroup.invite_code}
            </span>
            {copied ? (
              <Check className="h-3.5 w-3.5 text-emerald-600" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
          </button>

          <span className="hidden items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600 md:inline-flex">
            <Users className="h-3.5 w-3.5 text-slate-400" />
            {memberCount} thành viên
          </span>
        </div>

        {/* Cụm giữa: Điều hướng tuần */}
        <div className="flex shrink-0 items-center gap-2">
          <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-0.5">
            <button
              type="button"
              onClick={onPrevWeek}
              aria-label="Tuần trước"
              className="rounded-md p-1.5 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onToday}
              className="rounded-md px-2.5 py-1 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
            >
              Hôm nay
            </button>
            <button
              type="button"
              onClick={onNextWeek}
              aria-label="Tuần sau"
              className="rounded-md p-1.5 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          <span className="min-w-[140px] text-sm font-semibold text-slate-800">
            {formatWeekRangeLabel(weekStart)}
          </span>
        </div>

        {/* Cụm phải: Mode Switch + Trạng thái Realtime + Đăng xuất */}
        <div className="flex items-center justify-between gap-2.5 lg:justify-end">
          <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
            <button
              type="button"
              onClick={() => onChangeMode('group')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                mode === 'group'
                  ? 'bg-white text-indigo-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              Lịch nhóm
            </button>
            <button
              type="button"
              onClick={() => onChangeMode('personal')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                mode === 'personal'
                  ? 'bg-white text-indigo-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <User className="h-3.5 w-3.5" />
              Lịch của tôi
            </button>
          </div>

          <span
            className="hidden items-center gap-1.5 text-xs text-slate-500 xl:inline-flex"
            title={`Trạng thái đồng bộ thời gian thực: ${statusMeta.label}`}
          >
            <span className={`h-2 w-2 rounded-full ${statusMeta.dot}`} />
            {statusMeta.label}
          </span>

          <div className="flex items-center gap-1.5 border-l border-slate-200 pl-2.5">
            <button
              type="button"
              onClick={onOpenAccount}
              title={userDisplayName}
              aria-label="Tài khoản và thông tin cá nhân"
              className="flex h-7 w-7 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700"
            >
              {userInitial}
            </button>
            <button
              type="button"
              onClick={onSignOut}
              title="Đăng xuất"
              aria-label="Đăng xuất"
              className="rounded-lg p-1.5 text-slate-500 transition hover:bg-rose-50 hover:text-rose-600"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </header>
  );
}
