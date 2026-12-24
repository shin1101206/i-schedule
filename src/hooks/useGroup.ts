import { useCallback, useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getSupabaseClient, supabase } from '../lib/supabase';
import { translateSupabaseError } from '../lib/errorMessages';
import type { Group, GroupMember, GroupRole, GroupWithRole, Profile } from '../types/schedule';

const INVITE_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ACTIVE_GROUP_STORAGE_PREFIX = 'intelligent-schedule:active-group:';

function generateInviteCode(length = 6): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => INVITE_CODE_CHARS[byte % INVITE_CODE_CHARS.length]).join('');
}

interface MembershipRow {
  group_id: string;
  role: GroupRole;
  joined_at: string;
}

interface GroupMemberRow {
  group_id: string;
  user_id: string;
  role: GroupRole;
  joined_at: string;
}

function isPermissionDeniedError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === '42501') return true;
  const msg = (error.message ?? '').toLowerCase();
  return msg.includes('permission denied') || msg.includes('row-level security');
}

function extractJoinedGroupId(data: unknown): string | null {
  if (typeof data === 'string' && data.length > 0) return data;
  if (Array.isArray(data) && data.length > 0) {
    return extractJoinedGroupId(data[0]);
  }
  if (data && typeof data === 'object') {
    if ('group_id' in data && typeof data.group_id === 'string') return data.group_id;
    if ('id' in data && typeof data.id === 'string') return data.id;
  }
  return null;
}

export function useGroup(userId: string | undefined) {
  const queryClient = useQueryClient();
  const [selectedGroupId, setSelectedGroupIdState] = useState<string | null>(null);

  const storageKey = userId ? `${ACTIVE_GROUP_STORAGE_PREFIX}${userId}` : null;

  const setSelectedGroupId = useCallback(
    (groupId: string | null) => {
      setSelectedGroupIdState(groupId);
      if (!storageKey) return;
      try {
        if (groupId) {
          localStorage.setItem(storageKey, groupId);
        } else {
          localStorage.removeItem(storageKey);
        }
      } catch {
        // Bỏ qua lỗi localStorage (ví dụ chế độ ẩn danh chặt)
      }
    },
    [storageKey]
  );

  // Tải danh sách nhóm mà user đang tham gia bằng 2 truy vấn tách biệt
  // (tránh lỗi 403 do nested join và không select cột không tồn tại trên group_members)
  const groupsQuery = useQuery<GroupWithRole[], Error>({
    queryKey: ['groups', userId],
    enabled: Boolean(userId && supabase),
    staleTime: 60_000,
    queryFn: async () => {
      const client = getSupabaseClient();
      const { data: membershipsData, error: membershipError } = await client
        .from('group_members')
        .select('group_id, role, joined_at')
        .eq('user_id', userId!);

      if (membershipError) {
        // Nếu user chưa có quyền đọc bảng group_members (42501 / RLS), trả [] để mở GroupGate
        // thay vì kẹt màn hình lỗi chết
        if (isPermissionDeniedError(membershipError)) {
          console.warn(
            '[useGroup] Không đủ quyền đọc group_members, chuyển sang GroupGate:',
            membershipError.message
          );
          return [];
        }
        throw new Error(translateSupabaseError(membershipError, 'Không thể tải danh sách nhóm.'));
      }

      const memberships = (membershipsData ?? []) as MembershipRow[];
      if (memberships.length === 0) {
        return [];
      }

      const groupIds = Array.from(new Set(memberships.map((m) => m.group_id)));
      const { data: groupsData, error: groupsError } = await client
        .from('groups')
        .select('id, name, invite_code, created_by, created_at')
        .in('id', groupIds);

      if (groupsError) {
        if (isPermissionDeniedError(groupsError)) {
          console.warn('[useGroup] Không đủ quyền đọc groups:', groupsError.message);
          return [];
        }
        throw new Error(translateSupabaseError(groupsError, 'Không thể tải thông tin nhóm.'));
      }

      const roleByGroupId = new Map<string, GroupRole>();
      for (const m of memberships) {
        roleByGroupId.set(m.group_id, m.role);
      }

      return ((groupsData ?? []) as Group[])
        .map((group): GroupWithRole => ({
          ...group,
          role: roleByGroupId.get(group.id) ?? 'member',
        }))
        .sort((a, b) => a.name.localeCompare(b.name, 'vi'));
    },
  });

  const groups = groupsQuery.data ?? [];

  // Tự động đồng bộ selectedGroupId với localStorage hoặc nhóm đầu tiên
  useEffect(() => {
    if (!userId) {
      setSelectedGroupIdState(null);
      return;
    }
    if (groupsQuery.isLoading) return;

    if (groups.length === 0) {
      if (selectedGroupId !== null) setSelectedGroupId(null);
      return;
    }

    const currentStillValid = selectedGroupId && groups.some((g) => g.id === selectedGroupId);
    if (currentStillValid) return;

    let savedId: string | null = null;
    if (storageKey) {
      try {
        savedId = localStorage.getItem(storageKey);
      } catch {
        savedId = null;
      }
    }

    const nextGroup = groups.find((g) => g.id === savedId) ?? groups[0];
    if (nextGroup) {
      setSelectedGroupId(nextGroup.id);
    }
  }, [groups, groupsQuery.isLoading, selectedGroupId, setSelectedGroupId, storageKey, userId]);

  const activeGroup = groups.find((g) => g.id === selectedGroupId) ?? null;

  // Tải danh sách thành viên của nhóm hiện tại (2 truy vấn tách biệt: group_members -> profiles)
  const membersQuery = useQuery<GroupMember[], Error>({
    queryKey: ['group-members', activeGroup?.id],
    enabled: Boolean(activeGroup?.id && supabase),
    staleTime: 60_000,
    queryFn: async () => {
      const client = getSupabaseClient();
      const { data: memberRowsData, error: membersError } = await client
        .from('group_members')
        .select('group_id, user_id, role, joined_at')
        .eq('group_id', activeGroup!.id)
        .order('joined_at', { ascending: true });

      if (membersError) {
        if (isPermissionDeniedError(membersError)) {
          console.warn('[useGroup] Không đủ quyền đọc thành viên nhóm:', membersError.message);
          return [];
        }
        throw new Error(translateSupabaseError(membersError, 'Không thể tải danh sách thành viên.'));
      }

      const memberRows = (memberRowsData ?? []) as GroupMemberRow[];
      if (memberRows.length === 0) return [];

      const memberUserIds = Array.from(new Set(memberRows.map((r) => r.user_id)));
      const { data: profilesData, error: profilesError } = await client
        .from('profiles')
        .select('id, display_name, avatar_url, color_hex, timezone, created_at')
        .in('id', memberUserIds);

      if (profilesError) {
        console.warn('[useGroup] Không thể tải profiles thành viên:', profilesError.message);
      }

      const profileById = new Map<string, Profile>();
      for (const p of (profilesData ?? []) as Profile[]) {
        profileById.set(p.id, p);
      }

      return memberRows.map((row) => ({
        group_id: row.group_id,
        user_id: row.user_id,
        role: row.role,
        joined_at: row.joined_at,
        profile: profileById.get(row.user_id) ?? null,
      }));
    },
  });

  // Tạo nhóm mới (tự sinh mã mời 6 ký tự, retry nếu trùng invite_code)
  const createGroupMutation = useMutation<Group, Error, string>({
    mutationFn: async (rawName: string) => {
      if (!userId) throw new Error('Bạn cần đăng nhập để tạo nhóm.');
      const name = rawName.trim();
      if (name.length < 2) {
        throw new Error('Tên nhóm cần tối thiểu 2 ký tự.');
      }

      const client = getSupabaseClient();
      let createdGroup: Group | null = null;
      let lastError: unknown = null;

      for (let attempt = 0; attempt < 3; attempt += 1) {
        const inviteCode = generateInviteCode(6);
        const { data, error } = await client
          .from('groups')
          .insert({
            name,
            invite_code: inviteCode,
            created_by: userId,
          })
          .select('id, name, invite_code, created_by, created_at')
          .single();

        if (!error && data) {
          createdGroup = data as Group;
          break;
        }

        lastError = error;
        // Retry nếu bị trùng mã mời (unique violation)
        if (error?.code !== '23505') {
          break;
        }
      }

      if (!createdGroup) {
        throw new Error(translateSupabaseError(lastError, 'Không thể tạo nhóm mới.'));
      }

      // Đảm bảo người tạo có mặt trong group_members (bỏ qua nếu DB trigger đã thêm)
      const { error: memberError } = await client.from('group_members').insert({
        group_id: createdGroup.id,
        user_id: userId,
        role: 'owner' as GroupRole,
      });

      if (memberError && memberError.code !== '23505') {
        throw new Error(
          translateSupabaseError(memberError, 'Đã tạo nhóm nhưng không thể thêm bạn làm quản trị viên.')
        );
      }

      return createdGroup;
    },
    onSuccess: async (newGroup) => {
      await queryClient.invalidateQueries({ queryKey: ['groups', userId] });
      setSelectedGroupId(newGroup.id);
    },
  });

  // Tham gia nhóm bằng invite_code thông qua RPC `join_group_by_code`
  const joinGroupMutation = useMutation<{ groupId: string | null }, Error, string>({
    mutationFn: async (rawCode: string) => {
      if (!userId) throw new Error('Bạn cần đăng nhập để tham gia nhóm.');
      const code = rawCode.trim().toUpperCase();
      if (code.length !== 6) {
        throw new Error('Mã mời phải gồm đúng 6 ký tự.');
      }

      const client = getSupabaseClient();
      const { data, error } = await client.rpc('join_group_by_code', {
        p_invite_code: code,
      });

      if (error) {
        throw new Error(translateSupabaseError(error, 'Mã mời không hợp lệ hoặc không thể tham gia.'));
      }

      return { groupId: extractJoinedGroupId(data) };
    },
    onSuccess: async ({ groupId }) => {
      await queryClient.invalidateQueries({ queryKey: ['groups', userId] });
      if (groupId) {
        setSelectedGroupId(groupId);
        await queryClient.invalidateQueries({ queryKey: ['group-members', groupId] });
      }
    },
  });

  return {
    groups,
    activeGroup,
    selectedGroupId: activeGroup?.id ?? null,
    setSelectedGroupId,
    members: membersQuery.data ?? [],
    isLoadingGroups: groupsQuery.isLoading,
    isFetchingGroups: groupsQuery.isFetching,
    groupsError: groupsQuery.error?.message ?? null,
    isLoadingMembers: membersQuery.isLoading,
    membersError: membersQuery.error?.message ?? null,
    refetchGroups: groupsQuery.refetch,
    createGroup: createGroupMutation.mutateAsync,
    isCreatingGroup: createGroupMutation.isPending,
    joinGroupByCode: joinGroupMutation.mutateAsync,
    isJoiningGroup: joinGroupMutation.isPending,
  };
}
