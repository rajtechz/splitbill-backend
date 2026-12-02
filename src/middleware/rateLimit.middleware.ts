import { Request, Response, NextFunction } from 'express';
import { redisService } from '../services/redis.service.js';
import { sendError } from '../utils/response.js';

interface RateLimitOptions {
  keyPrefix: string;
  windowSeconds: number;
  maxRequests: number;
}

/**
 * Redis-backed fixed-window rate limiter middleware (with in-memory fallback).
 */
export const createRateLimiter = ({
  keyPrefix,
  windowSeconds,
  maxRequests,
}: RateLimitOptions) => {
  return async (req: Request, res: Response, next: NextFunction) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `ratelimit:${keyPrefix}:${clientIp}`;

    try {
      const count = await redisService.incr(key, windowSeconds);
      if (count > maxRequests) {
        return sendError(
          res,
          'Too many requests. Please wait a moment and try again.',
          429,
          'RATE_LIMIT_EXCEEDED',
        );
      }
    } catch {
      // Never block requests if rate limiter errors
    }

    return next();
  };
};

