import { store } from '../data/store.js';
import { User } from '../types/index.js';

export const TRIAL_DAYS = 30;
export const REFERRAL_REWARD_RUPEES = 30; // ₹30 = 1 Free Month of Pro
export const REFERRAL_BONUS_DAYS_REFERRER = 30;
export const REFERRAL_BONUS_DAYS_REFEREE = 15;

const addDaysIso = (baseIso: string | undefined, days: number): string => {
  const now = Date.now();
  const baseMs = baseIso ? Math.max(now, new Date(baseIso).getTime() || now) : now;
  return new Date(baseMs + days * 24 * 60 * 60 * 1000).toISOString();
};

export const generateReferralCode = (name: string): string => {
  const cleanPrefix = (name || 'SM')
    .replace(/[^a-zA-Z]/g, '')
    .toUpperCase()
    .slice(0, 4)
    .padEnd(2, 'X');
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `${cleanPrefix}${suffix}`;
};

export const ensureUserReferralCode = (user: User): User => {
  if (user.referralCode) return user;
  let code = generateReferralCode(user.name);
  const allUsers = store.getUsers();
  while (allUsers.some(u => u.referralCode === code)) {
    code = generateReferralCode(user.name);
  }
  const updated = store.updateUser(user.id, { referralCode: code });
  return updated || { ...user, referralCode: code };
};

export const syncSubscriptionStatus = (user: User): User => {
  if (user.subscriptionTier === 'pro' && user.subscriptionExpiresAt) {
    const expMs = new Date(user.subscriptionExpiresAt).getTime();
    if (!Number.isNaN(expMs) && expMs <= Date.now()) {
      const downgraded = store.updateUser(user.id, { subscriptionTier: 'free' });
      return downgraded || { ...user, subscriptionTier: 'free' };
    }
  }
  return user;
};

export const findUserByReferralCode = (code: string): User | undefined => {
  const normalized = code.trim().toUpperCase();
  if (!normalized) return undefined;
  return store.getUsers().find(u => u.referralCode?.toUpperCase() === normalized);
};

export const applyReferralCode = (
  recipient: User,
  rawCode: string
): { success: boolean; message: string; referrerName?: string; updatedUser?: User } => {
  const code = rawCode.trim().toUpperCase();
  if (!code) {
    return { success: false, message: 'Referral code is required.' };
  }
  if (recipient.referredBy) {
    return { success: false, message: 'You have already applied a referral code.' };
  }
  if (recipient.referralCode?.toUpperCase() === code) {
    return { success: false, message: 'You cannot use your own referral code.' };
  }

  const referrer = findUserByReferralCode(code);
  if (!referrer) {
    return { success: false, message: 'Invalid referral code. Please check and try again.' };
  }

  // 1. Reward the referrer with +30 days Pro (₹30 value) & increment stats
  const newReferrerExpiry = addDaysIso(referrer.subscriptionExpiresAt, REFERRAL_BONUS_DAYS_REFERRER);
  store.updateUser(referrer.id, {
    subscriptionTier: 'pro',
    subscriptionExpiresAt: newReferrerExpiry,
    referralCount: (referrer.referralCount || 0) + 1,
    referralEarnings: (referrer.referralEarnings || 0) + REFERRAL_REWARD_RUPEES,
  });

  // Notify referrer
  store.createNotification({
    id: `notif_ref_${Date.now()}`,
    recipientId: referrer.id,
    type: 'friend_invite',
    title: 'Referral Reward Unlocked!',
    body: `${recipient.name} joined using your referral code. You earned 1 Free Month of SplitMate Pro (₹${REFERRAL_REWARD_RUPEES} value)!`,
    read: false,
    timestamp: new Date().toISOString(),
  });

  // 2. Reward the recipient with +15 bonus Pro days
  const newRecipientExpiry = addDaysIso(recipient.subscriptionExpiresAt, REFERRAL_BONUS_DAYS_REFEREE);
  const updatedRecipient = store.updateUser(recipient.id, {
    referredBy: referrer.id,
    subscriptionTier: 'pro',
    subscriptionExpiresAt: newRecipientExpiry,
  });

  return {
    success: true,
    message: `Referral applied! You unlocked +${REFERRAL_BONUS_DAYS_REFEREE} bonus days of SplitMate Pro.`,
    referrerName: referrer.name,
    updatedUser: updatedRecipient || recipient,
  };
};
