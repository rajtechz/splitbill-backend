import { Response } from 'express';
import { AuthenticatedRequest, PhoneContactInput } from '../types/index.js';
import { store } from '../data/store.js';
import { sendSuccess, sendError } from '../utils/response.js';
import { storageProvider, currencyService } from '../services/providers/index.js';
import {
  ensureUserReferralCode,
  syncSubscriptionStatus,
  applyReferralCode,
  REFERRAL_REWARD_RUPEES,
} from '../services/referral.service.js';

export const getMe = async (req: AuthenticatedRequest, res: Response) => {
  const currentUserId = req.user?.id || 'usr_me';
  const rawUser = store.findUserById(currentUserId) || req.user;
  if (!rawUser) {
    return sendError(res, 'User session not found', 404, 'NOT_FOUND');
  }
  const user = ensureUserReferralCode(syncSubscriptionStatus(rawUser));
  const { passwordHash: _, mPin: __, ...safeUser } = user;
  return sendSuccess(res, safeUser);
};

export const updateMe = async (req: AuthenticatedRequest, res: Response) => {
  const currentUserId = req.user?.id || 'usr_me';
  const { name, phoneNumber, upiId, avatarUrl, defaultCurrency, country } = req.body;

  if (phoneNumber) {
    const existingPhoneOwner = store.findUserByPhone(phoneNumber);
    if (existingPhoneOwner && existingPhoneOwner.id !== currentUserId) {
      return sendError(res, 'This mobile number is already linked to another account.', 409, 'PHONE_EXISTS');
    }
  }

  const updated = store.updateUser(currentUserId, {
    ...(name ? { name } : {}),
    ...(phoneNumber !== undefined ? { phoneNumber } : {}),
    ...(upiId !== undefined ? { upiId } : {}),
    ...(avatarUrl !== undefined ? { avatarUrl } : {}),
    ...(defaultCurrency ? { defaultCurrency } : {}),
    ...(country ? { country } : {}),
  });

  if (!updated) {
    return sendError(res, 'Failed to update user', 404, 'NOT_FOUND');
  }

  const { passwordHash: _, mPin: __, ...safeUser } = updated;
  return sendSuccess(res, safeUser, 'Profile updated successfully');
};

export const uploadAvatar = async (req: AuthenticatedRequest, res: Response) => {
  const currentUserId = req.user?.id || 'usr_me';
  const { base64, mimeType } = req.body;

  if (!base64) {
    return sendError(res, 'Base64 image data is required', 400, 'VALIDATION_ERROR');
  }

  const avatarUrl = await storageProvider.uploadBase64(base64, `avatar_${currentUserId}`, { mimeType });
  const updated = store.updateUser(currentUserId, { avatarUrl });

  return sendSuccess(res, { avatarUrl, user: updated }, 'Avatar uploaded successfully');
};

export const syncContacts = async (req: AuthenticatedRequest, res: Response) => {
  const { contacts } = req.body as { contacts: PhoneContactInput[] };

  if (!Array.isArray(contacts)) {
    return sendError(res, 'Contacts array is required', 400, 'VALIDATION_ERROR');
  }

  const matches = store.matchContacts(contacts);
  const registeredCount = matches.filter(m => m.isRegistered).length;

  return sendSuccess(res, {
    contacts: matches,
    total: matches.length,
    registeredCount,
  }, `Synced ${matches.length} contacts (${registeredCount} registered on SplitMate)`);
};

export const updateLocationCurrency = async (req: AuthenticatedRequest, res: Response) => {
  const currentUserId = req.user?.id || 'usr_me';
  const { countryCode } = req.body;

  if (!countryCode) {
    return sendError(res, 'Country code is required (e.g. IN, US, GB)', 400, 'VALIDATION_ERROR');
  }

  const currencyDetail = currencyService.getCurrencyForCountry(countryCode);
  const updated = store.updateUser(currentUserId, {
    country: countryCode.toUpperCase(),
    defaultCurrency: currencyDetail.code,
  });

  return sendSuccess(res, {
    country: countryCode.toUpperCase(),
    currency: currencyDetail,
    user: updated,
  }, `Default currency set to ${currencyDetail.code} (${currencyDetail.symbol}) based on location`);
};

export const getUserById = async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const user = store.findUserById(id);

  if (!user) {
    return sendError(res, 'User not found', 404, 'NOT_FOUND');
  }

  const { passwordHash: _, mPin: __, ...safeUser } = user;
  return sendSuccess(res, safeUser);
};

export const deleteAccount = async (req: AuthenticatedRequest, res: Response) => {
  const currentUserId = req.user?.id;
  if (!currentUserId) {
    return sendError(res, 'Unauthorized', 401, 'UNAUTHORIZED');
  }

  const deleted = await store.deleteAccountAndAllData(currentUserId);
  if (!deleted) {
    return sendError(res, 'User account not found', 404, 'NOT_FOUND');
  }

  return sendSuccess(res, { deleted: true }, 'Account and all related data deleted permanently');
};

export const getReferralInfo = async (req: AuthenticatedRequest, res: Response) => {
  const currentUserId = req.user?.id || 'usr_me';
  const rawUser = store.findUserById(currentUserId);
  if (!rawUser) {
    return sendError(res, 'User not found', 404, 'NOT_FOUND');
  }
  const user = ensureUserReferralCode(syncSubscriptionStatus(rawUser));
  return sendSuccess(res, {
    referralCode: user.referralCode,
    referredBy: user.referredBy || null,
    referralCount: user.referralCount || 0,
    referralEarnings: user.referralEarnings || 0,
    rewardPerReferral: REFERRAL_REWARD_RUPEES,
    subscriptionTier: user.subscriptionTier || 'free',
    subscriptionExpiresAt: user.subscriptionExpiresAt || null,
  });
};

export const applyReferral = async (req: AuthenticatedRequest, res: Response) => {
  const currentUserId = req.user?.id || 'usr_me';
  const rawUser = store.findUserById(currentUserId);
  if (!rawUser) {
    return sendError(res, 'User not found', 404, 'NOT_FOUND');
  }

  const { referralCode } = req.body;
  if (!referralCode || typeof referralCode !== 'string') {
    return sendError(res, 'Referral code is required', 400, 'VALIDATION_ERROR');
  }

  const user = ensureUserReferralCode(rawUser);
  const result = applyReferralCode(user, referralCode);
  if (!result.success) {
    return sendError(res, result.message, 400, 'REFERRAL_ERROR');
  }

  const { passwordHash: _, mPin: __, ...safeUser } = result.updatedUser || user;
  return sendSuccess(res, {
    message: result.message,
    referrerName: result.referrerName,
    user: safeUser,
  }, result.message);
};
