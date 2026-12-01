import { Response } from 'express';
import { AuthenticatedRequest } from '../types/index.js';
import { store } from '../data/store.js';
import { sendSuccess } from '../utils/response.js';
import { isUserInExpense, isUserInGroup } from '../utils/visibility.js';

export const getActivities = async (req: AuthenticatedRequest, res: Response) => {
  const currentUserId = req.user?.id || 'usr_me';
  const activities = store.getActivities().filter(act => {
    if (act.actorId === currentUserId) return true;
    if (act.expenseId) {
      const exp = store.findExpenseById(act.expenseId);
      if (exp && isUserInExpense(exp, currentUserId)) return true;
    }
    if (act.groupId) {
      const grp = store.findGroupById(act.groupId);
      if (grp && isUserInGroup(grp, currentUserId)) return true;
    }
    return false;
  });
  return sendSuccess(res, activities);
};

