import { Router } from 'express';
import {
  login,
  register,
  sendOtp,
  verifyOtp,
  refreshToken,
  forgotPassword,
  logout,
  setupMpin,
  verifyMpin,
  toggleBiometrics,
  getSecuritySettings,
} from '../controllers/auth.controller.js';
import { optionalAuth } from '../middleware/auth.middleware.js';
import { createRateLimiter } from '../middleware/rateLimit.middleware.js';

const router = Router();

const authRateLimiter = createRateLimiter({
  keyPrefix: 'auth',
  windowSeconds: 900, // 15 minutes
  maxRequests: 30,
});

const otpRateLimiter = createRateLimiter({
  keyPrefix: 'otp',
  windowSeconds: 300, // 5 minutes
  maxRequests: 15,
});

router.post('/login', authRateLimiter, login);
router.post('/register', authRateLimiter, register);
router.post('/otp/send', otpRateLimiter, sendOtp);
router.post('/otp/verify', verifyOtp);
router.post('/refresh-token', refreshToken);
router.post('/forgot-password', forgotPassword);
router.post('/logout', optionalAuth, logout);
router.get('/logout', optionalAuth, logout);

// 4-Digit mPIN & Biometrics
router.post('/mpin/setup', optionalAuth, setupMpin);
router.post('/mpin/verify', optionalAuth, verifyMpin);
router.post('/mpin/toggle-biometrics', optionalAuth, toggleBiometrics);
router.get('/security', optionalAuth, getSecuritySettings);

export default router;
