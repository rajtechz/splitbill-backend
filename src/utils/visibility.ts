import { store } from '../data/store.js';
import { Expense, Group } from '../types/index.js';

export const normalizePhone10 = (phone?: string): string => {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
};

export const isIdentityMatch = (
  candidate: { userId?: string; email?: string; phoneNumber?: string },
  targetUserId: string
): boolean => {
  if (candidate.userId === targetUserId) return true;
  const currentUser = store.findUserById(targetUserId);
  if (!currentUser) return false;

  const currentEmail = currentUser.email?.trim().toLowerCase();
  const currentPhone = normalizePhone10(currentUser.phoneNumber);

  if (currentEmail && candidate.email && candidate.email.trim().toLowerCase() === currentEmail) {
    return true;
  }
  if (currentPhone && candidate.phoneNumber && normalizePhone10(candidate.phoneNumber) === currentPhone) {
    return true;
  }

  if (candidate.userId && (currentEmail || currentPhone)) {
    const friend = store
      .getFriends()
      .find(f => f.id === candidate.userId || f.userId === candidate.userId);
    if (friend) {
      if (currentEmail && friend.email && friend.email.trim().toLowerCase() === currentEmail) {
        return true;
      }
      if (currentPhone && normalizePhone10(friend.phoneNumber) === currentPhone) {
        return true;
      }
    }
  }

  return false;
};

export const isUserInGroup = (group: Group, userId: string): boolean => {
  if (group.createdBy === userId) return true;
  return group.members.some(m => isIdentityMatch(m, userId));
};

export const isUserInExpense = (expense: Expense, userId: string): boolean => {
  if (expense.createdBy === userId) return true;
  if (expense.participants.some(p => isIdentityMatch(p, userId))) return true;
  return false;
};

