import { store } from '../data/store.js';

export const recalculateBalances = (currentUserId = 'usr_me') => {
  const expenses = store.getExpenses();
  const settlements = store.getSettlements();
  const groups = store.getGroups();
  const friends = store.getFriends();

  // 1. Recalculate group balances
  for (const group of groups) {
    const groupExpenses = expenses.filter(e => e.groupId === group.id);
    const groupSettlements = settlements.filter(s => s.groupId === group.id && s.status === 'CONFIRMED');

    const totalSpending = groupExpenses.reduce((sum, e) => sum + e.totalAmount, 0);

    // Calculate each member's net balance in the group
    const memberBalances: Record<string, number> = {};
    for (const member of group.members) {
      memberBalances[member.userId] = 0;
    }

    for (const exp of groupExpenses) {
      for (const p of exp.participants) {
        memberBalances[p.userId] = (memberBalances[p.userId] || 0) + (p.paidAmount - p.shareAmount);
      }
    }

    for (const s of groupSettlements) {
      memberBalances[s.payerId] = (memberBalances[s.payerId] || 0) + s.amount;
      memberBalances[s.receiverId] = (memberBalances[s.receiverId] || 0) - s.amount;
    }

    const updatedMembers = group.members.map(m => ({
      ...m,
      netBalance: Math.round((memberBalances[m.userId] || 0) * 100) / 100,
    }));

    const userBalance = Math.round((memberBalances[currentUserId] || 0) * 100) / 100;

    store.updateGroup(group.id, {
      totalSpending,
      userBalance,
      members: updatedMembers,
      membersCount: updatedMembers.length,
    });
  }

  // 2. Recalculate friend balances (match by userId or normalized name/email)
  const currentUser = store.findUserById(currentUserId);
  const isSamePerson = (a: { userId?: string; name?: string; email?: string }, b: { userId?: string; name?: string; email?: string }) => {
    if (a.userId && b.userId && a.userId === b.userId) return true;
    if (a.email && b.email && a.email.trim().toLowerCase() === b.email.trim().toLowerCase()) return true;
    if (a.name && b.name && a.name.trim().toLowerCase() === b.name.trim().toLowerCase()) return true;
    return false;
  };
  const meIdentity = { userId: currentUserId, name: currentUser?.name, email: currentUser?.email };

  for (const friend of friends) {
    let balance = 0;
    const friendIdentity = { userId: friend.userId, name: friend.name, email: friend.email };

    // Direct and group expenses involving this friend and current user
    for (const exp of expenses) {
      const userPart = exp.participants.find(p => isSamePerson(p, meIdentity));
      const friendPart = exp.participants.find(p => isSamePerson(p, friendIdentity));

      if (userPart && friendPart) {
        if (userPart.paidAmount > 0 && exp.totalAmount > 0) {
          balance += friendPart.shareAmount * (userPart.paidAmount / exp.totalAmount);
        }
        if (friendPart.paidAmount > 0 && exp.totalAmount > 0) {
          balance -= userPart.shareAmount * (friendPart.paidAmount / exp.totalAmount);
        }
      }
    }

    // Settlements between current user and friend
    for (const s of settlements) {
      if (s.status !== 'REJECTED') {
        const payer = { userId: s.payerId, name: s.payerName };
        const receiver = { userId: s.receiverId, name: s.receiverName };
        if (isSamePerson(payer, friendIdentity) && isSamePerson(receiver, meIdentity)) {
          balance -= s.amount;
        } else if (isSamePerson(payer, meIdentity) && isSamePerson(receiver, friendIdentity)) {
          balance += s.amount;
        }
      }
    }

    store.updateFriend(friend.id, {
      netBalance: Math.round(balance * 100) / 100,
    });
  }
};

