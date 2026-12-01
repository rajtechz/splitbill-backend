import { Response } from 'express';
import { AuthenticatedRequest, Friend } from '../types/index.js';
import { store } from '../data/store.js';
import { sendSuccess, sendError } from '../utils/response.js';
import { recalculateBalances } from '../services/balance.service.js';
import { isIdentityMatch, isUserInExpense, isUserInGroup } from '../utils/visibility.js';

export const getFriends = async (req: AuthenticatedRequest, res: Response) => {
  const currentUserId = req.user?.id || 'usr_me';
  recalculateBalances(currentUserId);

  const userGroups = store.getGroups().filter(g => isUserInGroup(g, currentUserId));
  const userExpenses = store.getExpenses().filter(e => isUserInExpense(e, currentUserId));
  const userSettlements = store
    .getSettlements()
    .filter(s => s.payerId === currentUserId || s.receiverId === currentUserId);

  const friends = store.getFriends().filter(f => {
    if (f.ownerId === currentUserId) return true;
    if (userGroups.some(g => g.members.some(m => isIdentityMatch(m, f.userId) || m.userId === f.userId))) {
      return true;
    }
    if (userExpenses.some(e => e.participants.some(p => isIdentityMatch(p, f.userId) || p.userId === f.userId))) {
      return true;
    }
    if (userSettlements.some(s => s.payerId === f.userId || s.receiverId === f.userId)) {
      return true;
    }
    return false;
  });

  return sendSuccess(res, friends);
};

export const addFriend = async (req: AuthenticatedRequest, res: Response) => {
  const currentUserId = req.user?.id || 'usr_me';
  const { name, email, phoneNumber, upiId, avatarUrl } = req.body;

  if (!name || (!email && !phoneNumber)) {
    return sendError(res, 'Name and either email or phone are required', 400, 'VALIDATION_ERROR');
  }

  const cleanPhone10 = phoneNumber ? phoneNumber.replace(/\D/g, '').slice(-10) : '';
  const cleanEmail = email ? email.trim().toLowerCase() : '';
  const existingFriend = store.getFriends().find(f => {
    if (f.ownerId && f.ownerId !== currentUserId) return false;
    if (cleanPhone10 && f.phoneNumber?.replace(/\D/g, '').slice(-10) === cleanPhone10) return true;
    if (cleanEmail && f.email?.trim().toLowerCase() === cleanEmail) return true;
    return false;
  });

  if (existingFriend) {
    return sendSuccess(res, existingFriend, 'Friend already exists');
  }

  const matchedUser =
    (phoneNumber ? store.findUserByPhone(phoneNumber) : undefined) ||
    (email ? store.findUserByEmail(email) : undefined);

  const newFriend: Friend = {
    id: `f_${Date.now()}`,
    userId: matchedUser?.id || `usr_${Date.now()}`,
    ownerId: currentUserId,
    name: name.trim(),
    email: (email || matchedUser?.email || `${Date.now()}@splitmate.app`).trim().toLowerCase(),
    phoneNumber: phoneNumber || matchedUser?.phoneNumber,
    upiId: upiId || matchedUser?.upiId,
    avatarUrl: avatarUrl || matchedUser?.avatarUrl,
    netBalance: 0,
    createdAt: new Date().toISOString(),
  };

  store.createFriend(newFriend);

  return sendSuccess(res, newFriend, 'Friend added successfully', 201);
};

export const removeFriend = async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const success = store.deleteFriend(id);

  if (!success) {
    return sendError(res, `Friend ${id} not found`, 404, 'FRIEND_NOT_FOUND');
  }

  return sendSuccess(res, { deleted: true }, 'Friend removed successfully');
};

