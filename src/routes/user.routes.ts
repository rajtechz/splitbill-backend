import { Router } from 'express';
import {
  getMe,
  updateMe,
  uploadAvatar,
  syncContacts,
  updateLocationCurrency,
  getUserById,
  deleteAccount,
  getReferralInfo,
  applyReferral,
} from '../controllers/user.controller.js';
import { requireAuth, optionalAuth } from '../middleware/auth.middleware.js';

const router = Router();

router.get('/me', requireAuth, getMe);
router.patch('/me', requireAuth, updateMe);
router.delete('/me', requireAuth, deleteAccount);
router.get('/referral', requireAuth, getReferralInfo);
router.post('/referral/apply', requireAuth, applyReferral);
router.post('/me/avatar', optionalAuth, uploadAvatar);
router.post('/sync-contacts', optionalAuth, syncContacts);
router.post('/me/location-currency', optionalAuth, updateLocationCurrency);
router.get('/:id', optionalAuth, getUserById);

export default router;
