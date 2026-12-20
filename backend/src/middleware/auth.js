import jwt from 'jsonwebtoken';
import { config } from '../config/environment.js';
import { getRepo } from '../config/database.js';
import { UserEntity } from '../entities/index.js';
import { AppError, forbidden } from '../utils/errors.js';
import { asyncHandler, requestContext } from '../utils/helpers.js';

const AUTH_CACHE_TTL_MS = 15_000;
const AUTH_CACHE_MAX = 500;
const authUserCache = new Map();

export function invalidateAuthUser(userId) {
  if (userId) authUserCache.delete(userId);
}

export function clearAuthUserCache() {
  authUserCache.clear();
}

async function loadActiveUser(userId) {
  const now = Date.now();
  const cached = authUserCache.get(userId);
  if (cached && cached.expiresAt > now) return cached.user;
  if (cached) authUserCache.delete(userId);

  const u = await getRepo(UserEntity).findOne({
    select: { id: true, username: true, fullName: true, role: true, status: true },
    where: { id: userId },
  });
  if (!u || u.status !== 'ACTIVE') return null;

  const entry = { id: u.id, username: u.username, fullName: u.fullName, role: u.role };
  if (authUserCache.size >= AUTH_CACHE_MAX) {
    const oldestKey = authUserCache.keys().next().value;
    if (oldestKey) authUserCache.delete(oldestKey);
  }
  authUserCache.set(userId, { user: entry, expiresAt: now + AUTH_CACHE_TTL_MS });
  return entry;
}

export const authenticate = asyncHandler(async (req, res, next) => {
  const header = req.get('authorization');
  const token = req.cookies?.access_token || (header?.startsWith('Bearer ') ? header.slice(7) : null);
  if (!token) throw new AppError(401, 'Authentication required');
  let payload;
  try {
    payload = jwt.verify(token, config.jwtSecret);
  } catch {
    throw new AppError(401, 'Session expired or invalid');
  }
  // Cached briefly (15s) to avoid an extra DB round-trip per API call; invalidated immediately on status/role/delete changes.
  const u = await loadActiveUser(payload.sub);
  if (!u) throw new AppError(401, 'Account is not active');
  req.user = u;
  req.ctx = requestContext(req);
  next();
});

export const authorize = (...roles) => (req, res, next) =>
  roles.includes(req.user?.role) ? next() : next(forbidden('Your role cannot access this resource'));

// Cookie auth is SameSite=Lax; this custom-header check blocks cross-site form posts (CSRF).
export const csrfGuard = (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('authorization')) return next();
  if (req.get('x-requested-with') !== 'brightlook') return next(new AppError(403, 'Missing CSRF header'));
  next();
};
