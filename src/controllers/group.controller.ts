import { Response } from 'express';
import { AuthenticatedRequest, Group, GroupMember } from '../types/index.js';
import { store } from '../data/store.js';
import { sendSuccess, sendError } from '../utils/response.js';
import { recalculateBalances } from '../services/balance.service.js';
import { isUserInGroup } from '../utils/visibility.js';
import { notificationProvider } from '../services/providers/index.js';

const resolveMemberData = (m: any): GroupMember => {
  let resolvedUserId: string = m.userId;
  let resolvedEmail: string = m.email || '';
  let resolvedPhone: string | undefined = m.phoneNumber;

  const friendRecord = store
    .getFriends()
    .find(f => f.id === m.userId || f.userId === m.userId);
  if (!resolvedPhone && friendRecord?.phoneNumber) {
    resolvedPhone = friendRecord.phoneNumber;
  }
  if (!resolvedPhone && resolvedEmail && (resolvedEmail.endsWith('@contact.splitmate') || resolvedEmail.endsWith('@splitmate.app'))) {
    const digits = resolvedEmail.split('@')[0].replace(/\D/g, '');
    if (digits.length >= 10) {
      resolvedPhone = digits;
    }
  }

  const matchedUser =
    store.findUserById(m.userId) ||
    (resolvedPhone ? store.findUserByPhone(resolvedPhone) : undefined) ||
    (resolvedEmail ? store.findUserByEmail(resolvedEmail) : undefined) ||
    (friendRecord?.email ? store.findUserByEmail(friendRecord.email) : undefined) ||
    (friendRecord?.phoneNumber ? store.findUserByPhone(friendRecord.phoneNumber) : undefined);

  if (matchedUser) {
    resolvedUserId = matchedUser.id;
    resolvedEmail = resolvedEmail || matchedUser.email || '';
    resolvedPhone = resolvedPhone || matchedUser.phoneNumber;
  }

  return {
    userId: resolvedUserId,
    name: m.name,
    email: resolvedEmail,
    phoneNumber: resolvedPhone,
    avatarUrl: m.avatarUrl || matchedUser?.avatarUrl,
    role: m.role || 'member',
    joinedAt: m.joinedAt || new Date().toISOString(),
    netBalance: 0,
  };
};

const generateGroupInviteCode = (): string => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
};

const ensureGroupInviteCode = (group: Group): Group => {
  if (group.inviteCode) return group;
  let code = generateGroupInviteCode();
  const all = store.getGroups();
  while (all.some(g => g.inviteCode === code)) {
    code = generateGroupInviteCode();
  }
  return store.updateGroup(group.id, { inviteCode: code }) || { ...group, inviteCode: code };
};

export const getGroups = async (req: AuthenticatedRequest, res: Response) => {
  const currentUserId = req.user?.id || 'usr_me';
  recalculateBalances(currentUserId);
  const groups = store
    .getGroups()
    .filter(g => isUserInGroup(g, currentUserId))
    .map(ensureGroupInviteCode);
  return sendSuccess(res, groups);
};

export const getGroupById = async (req: AuthenticatedRequest, res: Response) => {
  const currentUserId = req.user?.id || 'usr_me';
  const { id } = req.params;
  recalculateBalances(currentUserId);
  const group = store.findGroupById(id);

  if (!group || !isUserInGroup(group, currentUserId)) {
    return sendError(res, `Group ${id} not found`, 404, 'GROUP_NOT_FOUND');
  }

  return sendSuccess(res, ensureGroupInviteCode(group));
};

export const createGroup = async (req: AuthenticatedRequest, res: Response) => {
  const currentUserId = req.user?.id || 'usr_me';
  const { name, description, category, currency, members } = req.body;

  if (!name) {
    return sendError(res, 'Group name is required', 400, 'VALIDATION_ERROR');
  }

  const rawMembers: GroupMember[] = members && members.length > 0
    ? members.map((m: any) => resolveMemberData(m))
    : [
        {
          userId: currentUserId,
          name: req.user?.name || 'Alex Johnson',
          email: req.user?.email || 'alex@example.com',
          phoneNumber: req.user?.phoneNumber,
          avatarUrl: req.user?.avatarUrl,
          role: 'admin',
          joinedAt: new Date().toISOString(),
          netBalance: 0,
        },
      ];

  const seenIds = new Set<string>();
  const seenPhones = new Set<string>();
  const initialMembers = rawMembers.filter(m => {
    const p10 = m.phoneNumber ? m.phoneNumber.replace(/\D/g, '').slice(-10) : '';
    if (seenIds.has(m.userId) || (p10 && seenPhones.has(p10))) return false;
    seenIds.add(m.userId);
    if (p10) seenPhones.add(p10);
    return true;
  });

  const newGroup: Group = {
    id: `grp_${Date.now()}`,
    name: name.trim(),
    description: description ? description.trim() : undefined,
    category: category || 'Trip',
    currency: currency || req.user?.defaultCurrency || 'INR',
    createdBy: currentUserId,
    inviteCode: generateGroupInviteCode(),
    createdAt: new Date().toISOString(),
    membersCount: initialMembers.length,
    totalSpending: 0,
    userBalance: 0,
    members: initialMembers,
  };

  store.createGroup(newGroup);

  // Log activity
  store.createActivity({
    id: `act_${Date.now()}`,
    type: 'group_created',
    actorId: currentUserId,
    actorName: req.user?.name || 'Alex Johnson',
    title: `Created group "${newGroup.name}"`,
    description: `${initialMembers.length} members joined`,
    timestamp: new Date().toISOString(),
    groupId: newGroup.id,
  });

  // Notify all added members
  const actorName = req.user?.name || 'Someone';
  for (const m of initialMembers) {
    if (m.userId !== currentUserId) {
      notificationProvider.sendPush({
        userId: m.userId,
        type: 'group_invite',
        title: `Added to "${newGroup.name}"`,
        body: `${actorName} added you to the group "${newGroup.name}"`,
        actionData: { groupId: newGroup.id },
      });
    }
  }

  return sendSuccess(res, newGroup, 'Group created successfully', 201);
};

export const updateGroup = async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const updates = req.body;

  const updated = store.updateGroup(id, updates);
  if (!updated) {
    return sendError(res, `Group ${id} not found`, 404, 'GROUP_NOT_FOUND');
  }

  return sendSuccess(res, updated, 'Group updated successfully');
};

export const deleteGroup = async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const success = store.deleteGroup(id);

  if (!success) {
    return sendError(res, `Group ${id} not found`, 404, 'GROUP_NOT_FOUND');
  }

  return sendSuccess(res, { deleted: true }, 'Group deleted successfully');
};

export const addMember = async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const memberData = req.body;

  if (!memberData.userId || !memberData.name) {
    return sendError(res, 'Member userId and name are required', 400, 'VALIDATION_ERROR');
  }

  const currentUserId = req.user?.id || 'usr_me';
  const member = resolveMemberData(memberData);

  const updated = store.addGroupMember(id, member);
  if (!updated) {
    return sendError(res, `Group ${id} not found`, 404, 'GROUP_NOT_FOUND');
  }

  // Log activity
  const actorName = req.user?.name || 'Someone';
  store.createActivity({
    id: `act_${Date.now()}`,
    type: 'member_added',
    actorId: currentUserId,
    actorName,
    title: `Added ${member.name} to "${updated.name}"`,
    description: `New member joined`,
    timestamp: new Date().toISOString(),
    groupId: id,
  });

  if (member.userId !== currentUserId) {
    notificationProvider.sendPush({
      userId: member.userId,
      type: 'group_invite',
      title: `Added to "${updated.name}"`,
      body: `${actorName} added you to the group "${updated.name}"`,
      actionData: { groupId: id },
    });
  }

  return sendSuccess(res, updated, 'Member added successfully');
};

export const removeMember = async (req: AuthenticatedRequest, res: Response) => {
  const currentUserId = req.user?.id || 'usr_me';
  const { id, userId } = req.params;
  const existingGroup = store.findGroupById(id);
  const removedMember = existingGroup?.members.find(m => m.userId === userId);

  const updated = store.removeGroupMember(id, userId);
  if (!updated) {
    return sendError(res, `Group ${id} not found`, 404, 'GROUP_NOT_FOUND');
  }

  const actorName = req.user?.name || 'Someone';
  if (removedMember) {
    store.createActivity({
      id: `act_${Date.now()}`,
      type: 'member_added',
      actorId: currentUserId,
      actorName,
      title: `Removed ${removedMember.name} from "${updated.name}"`,
      description: `Member removed from group`,
      timestamp: new Date().toISOString(),
      groupId: id,
    });

    if (removedMember.userId !== currentUserId) {
      notificationProvider.sendPush({
        userId: removedMember.userId,
        type: 'group_invite',
        title: `Removed from "${updated.name}"`,
        body: `${actorName} removed you from the group "${updated.name}"`,
        actionData: { groupId: id },
      });
    }
  }

  return sendSuccess(res, updated, 'Member removed successfully');
};

export const joinGroupByCode = async (req: AuthenticatedRequest, res: Response) => {
  const currentUserId = req.user?.id;
  if (!currentUserId) {
    return sendError(res, 'Unauthorized', 401, 'UNAUTHORIZED');
  }

  const rawCode = typeof req.body?.inviteCode === 'string' ? req.body.inviteCode.trim().toUpperCase() : '';
  if (!rawCode) {
    return sendError(res, 'Group invite code is required', 400, 'VALIDATION_ERROR');
  }

  const targetGroup = store
    .getGroups()
    .map(ensureGroupInviteCode)
    .find(g => g.inviteCode?.toUpperCase() === rawCode);

  if (!targetGroup) {
    return sendError(res, 'Invalid group invite code. Please check and try again.', 404, 'GROUP_NOT_FOUND');
  }

  const user = store.findUserById(currentUserId);
  if (!user) {
    return sendError(res, 'User not found', 404, 'USER_NOT_FOUND');
  }

  if (isUserInGroup(targetGroup, currentUserId)) {
    return sendSuccess(res, targetGroup, 'You are already a member of this group');
  }

  const newMember: GroupMember = {
    userId: user.id,
    name: user.name,
    email: user.email,
    phoneNumber: user.phoneNumber,
    avatarUrl: user.avatarUrl,
    role: 'member',
    joinedAt: new Date().toISOString(),
    netBalance: 0,
  };

  const updated = store.addGroupMember(targetGroup.id, newMember) || targetGroup;

  store.createActivity({
    id: `act_${Date.now()}`,
    type: 'member_added',
    actorId: user.id,
    actorName: user.name,
    title: `${user.name} joined "${updated.name}"`,
    description: 'Joined via group invite code',
    timestamp: new Date().toISOString(),
    groupId: updated.id,
  });

  if (updated.createdBy !== user.id) {
    notificationProvider.sendPush({
      userId: updated.createdBy,
      type: 'group_invite',
      title: `${user.name} joined "${updated.name}"`,
      body: `${user.name} joined your group using the invite code.`,
      actionData: { groupId: updated.id },
    });
  }

  return sendSuccess(res, updated, `Joined "${updated.name}" successfully`);
};

export const renderGroupInvitePage = async (req: AuthenticatedRequest, res: Response) => {
  const rawCode = typeof req.params?.inviteCode === 'string' ? req.params.inviteCode.trim().toUpperCase() : '';
  const group = store
    .getGroups()
    .map(ensureGroupInviteCode)
    .find(g => g.inviteCode?.toUpperCase() === rawCode);

  const safeName = (group?.name || 'SplitMate Group').replace(/[<>&"']/g, '');
  const safeCategory = (group?.category || 'Expense Group').replace(/[<>&"']/g, '');
  const membersCount = group?.members?.length || 1;
  const deepLink = `splitmate://join/${encodeURIComponent(rawCode)}`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Join ${safeName} on SplitMate</title>
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #0B1B15; color: #FFFFFF; display: flex; align-items: center; justify-content: center; min-height: 100vh; padding: 20px; box-sizing: border-box; }
    .card { width: 100%; max-width: 400px; background: #132820; border: 1px solid rgba(43, 176, 124, 0.3); border-radius: 24px; padding: 28px 22px; text-align: center; box-shadow: 0 18px 40px rgba(0,0,0,0.45); }
    .badge { display: inline-block; padding: 6px 14px; border-radius: 999px; background: rgba(43, 176, 124, 0.16); color: #3DD598; font-size: 12px; font-weight: 700; letter-spacing: 0.8px; text-transform: uppercase; }
    h1 { margin: 16px 0 6px; font-size: 24px; }
    .meta { color: #9BB8AC; font-size: 14px; margin-bottom: 22px; }
    .code-box { background: #0B1B15; border: 1.5px dashed #2BB07C; border-radius: 14px; padding: 14px; margin-bottom: 20px; }
    .code-label { font-size: 11px; color: #9BB8AC; letter-spacing: 1px; text-transform: uppercase; }
    .code-val { font-size: 26px; font-weight: 800; letter-spacing: 4px; color: #3DD598; margin-top: 4px; }
    .btn { display: block; width: 100%; padding: 15px 18px; border-radius: 14px; background: #2BB07C; color: #FFFFFF; font-size: 16px; font-weight: 700; text-decoration: none; box-sizing: border-box; }
    .hint { color: #83A195; font-size: 12px; margin-top: 14px; line-height: 1.5; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">SplitMate Group Invite</div>
    <h1>${group ? safeName : 'Group Invite'}</h1>
    <div class="meta">${group ? `${membersCount} member${membersCount === 1 ? '' : 's'} • ${safeCategory}` : 'Tap below to join this group in SplitMate'}</div>
    <div class="code-box">
      <div class="code-label">Invite Code</div>
      <div class="code-val">${rawCode || 'INVALID'}</div>
    </div>
    <a class="btn" href="${deepLink}">Open in SplitMate & Join</a>
    <div class="hint">If the app doesn't open automatically, open SplitMate → <strong>Groups</strong> → tap the <strong>Join</strong> icon and enter code <strong>${rawCode}</strong>.</div>
  </div>
  <script>
    setTimeout(function() { window.location.href = "${deepLink}"; }, 250);
  </script>
</body>
</html>`;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.status(group ? 200 : 404).send(html);
};

