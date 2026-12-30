import * as crypto from 'crypto';
import * as http from 'http';
import jwt from 'jsonwebtoken';
import type { Request, Response, NextFunction } from 'express';

// No literal fallback: this repository is public, so a default secret would let
// anyone sign their own token. Without JWT_SECRET, sessions end on restart.
export const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(48).toString('hex');

// Reachable without a token: visitor booking, the login handshake and the
// health probe. Everything else under /api is staff-only.
const OPEN_API = /^\/api\/(health$|public\/|auth\/(login|logout|tenants\/select|setup\/))/i;

function readToken(authorization: string | undefined): string {
  return authorization?.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
}

function decodeToken(token: string): any | null {
  if (!token) return null;
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch {
    return null;
  }
}

export function requireStaffToken(req: Request, res: Response, next: NextFunction): void {
  // Express matches routes case-insensitively, so the gate must too.
  if (!req.path.toLowerCase().startsWith('/api')) return next();
  if (req.method === 'OPTIONS') return next();
  if (OPEN_API.test(req.path)) return next();

  const user = decodeToken(readToken(req.headers.authorization));
  if (!user) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  // The order routes read x-user-role; take it from the token, not the client.
  req.headers['x-user-role'] = String(user.role || '');
  req.headers['x-user-id'] = String(user.userId || '');
  next();
}

export function acceptStaffUpgrade(req: http.IncomingMessage): boolean {
  if (decodeToken(readToken(req.headers.authorization))) return true;
  // Browsers cannot set headers on a WebSocket handshake.
  try {
    const url = new URL(req.url || '', 'http://localhost');
    return !!decodeToken(url.searchParams.get('token') || '');
  } catch {
    return false;
  }
}
