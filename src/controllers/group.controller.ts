import { Response } from 'express';
import { AuthenticatedRequest, Group, GroupMember } from '../types/index.js';
import { store } from '../data/store.js';
import { sendSuccess, sendError } from '../utils/response.js';
import { recalculateBalances } from '../services/balance.service.js';

const normalizePhone10 = (phone?: string): string => {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
};

const isUserInGroup = (group: Group, userId: string): boolean => {
  if (group.createdBy === userId) return true;

  const currentUser = store.findUserById(userId);
  const currentEmail = currentUser?.email?.trim().toLowerCase();
  const currentPhone = normalizePhone10(currentUser?.phoneNumber);
  const friends = store.getFriends();

  return group.members.some(m => {
    if (m.userId === userId) return true;
    if (currentEmail && m.email && m.email.trim().toLowerCase() === currentEmail) {
      return true;
    }
    if (currentPhone || currentEmail) {
      const matchedFriend = friends.find(
        f => f.id === m.userId || f.userId === m.userId
      );
      if (matchedFriend) {
        if (
          currentEmail &&
          matchedFriend.email &&
          matchedFriend.email.trim().toLowerCase() === currentEmail
        ) {
          return true;
        }
        if (
          currentPhone &&
          normalizePhone10(matchedFriend.phoneNumber) === currentPhone
        ) {
          return true;
        }
      }
    }
    return false;
  });
};

export const getGroups = async (req: AuthenticatedRequest, res: Response) => {
  const currentUserId = req.user?.id || 'usr_me';
  recalculateBalances(currentUserId);
  const groups = store.getGroups().filter(g => isUserInGroup(g, currentUserId));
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

  return sendSuccess(res, group);
};

export const createGroup = async (req: AuthenticatedRequest, res: Response) => {
  const currentUserId = req.user?.id || 'usr_me';
  const { name, description, category, currency, members } = req.body;

  if (!name) {
    return sendError(res, 'Group name is required', 400, 'VALIDATION_ERROR');
  }

  const initialMembers: GroupMember[] = members && members.length > 0
    ? members.map((m: any) => ({
        userId: m.userId,
        name: m.name,
        email: m.email || '',
        avatarUrl: m.avatarUrl,
        role: m.role || 'member',
        joinedAt: m.joinedAt || new Date().toISOString(),
        netBalance: 0,
      }))
    : [
        {
          userId: currentUserId,
          name: req.user?.name || 'Alex Johnson',
          email: req.user?.email || 'alex@example.com',
          avatarUrl: req.user?.avatarUrl,
          role: 'admin',
          joinedAt: new Date().toISOString(),
          netBalance: 0,
        },
      ];

  const newGroup: Group = {
    id: `grp_${Date.now()}`,
    name: name.trim(),
    description: description ? description.trim() : undefined,
    category: category || 'Trip',
    currency: currency || req.user?.defaultCurrency || 'INR',
    createdBy: currentUserId,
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

  // Resolve real registered user if memberData was a friend/contact reference
  let resolvedUserId: string = memberData.userId;
  let resolvedEmail: string = memberData.email || '';
  const friendRecord = store
    .getFriends()
    .find(f => f.id === memberData.userId || f.userId === memberData.userId);
  const matchedUser =
    store.findUserById(memberData.userId) ||
    (resolvedEmail ? store.findUserByEmail(resolvedEmail) : undefined) ||
    (friendRecord?.email ? store.findUserByEmail(friendRecord.email) : undefined) ||
    (friendRecord?.phoneNumber ? store.findUserByPhone(friendRecord.phoneNumber) : undefined);

  if (matchedUser) {
    resolvedUserId = matchedUser.id;
    resolvedEmail = resolvedEmail || matchedUser.email || '';
  }

  const member: GroupMember = {
    userId: resolvedUserId,
    name: memberData.name,
    email: resolvedEmail,
    avatarUrl: memberData.avatarUrl || matchedUser?.avatarUrl,
    role: memberData.role || 'member',
    joinedAt: new Date().toISOString(),
    netBalance: 0,
  };

  const updated = store.addGroupMember(id, member);
  if (!updated) {
    return sendError(res, `Group ${id} not found`, 404, 'GROUP_NOT_FOUND');
  }

  // Log activity
  store.createActivity({
    id: `act_${Date.now()}`,
    type: 'member_added',
    actorId: req.user?.id || 'usr_me',
    actorName: req.user?.name || 'Alex Johnson',
    title: `Added ${member.name} to "${updated.name}"`,
    description: `New member joined`,
    timestamp: new Date().toISOString(),
    groupId: id,
  });

  return sendSuccess(res, updated, 'Member added successfully');
};

export const removeMember = async (req: AuthenticatedRequest, res: Response) => {
  const { id, userId } = req.params;

  const updated = store.removeGroupMember(id, userId);
  if (!updated) {
    return sendError(res, `Group ${id} not found`, 404, 'GROUP_NOT_FOUND');
  }

  return sendSuccess(res, updated, 'Member removed successfully');
};

