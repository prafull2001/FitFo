/**
 * Internal service-to-service authentication.
 *
 * Distinct from the Cognito-based `withAuth` used by end-user routes: this
 * protects routes meant to be called only by other backend services we
 * operate or explicitly trust (e.g. fitfo-planner), never by a browser or
 * mobile client. Auth is a shared-secret header compared in constant time.
 */

import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

function configuredKeys(): string[] {
  return (process.env.CULIN_INTERNAL_API_KEYS || process.env.CULIN_INTERNAL_API_KEY || '')
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
}

function timingSafeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) {
    // Still run a comparison of equal length to avoid leaking length via timing.
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyInternalApiKey(request: NextRequest): boolean {
  const keys = configuredKeys();
  if (keys.length === 0) {
    console.error('[internal-api-auth] CULIN_INTERNAL_API_KEY(S) not configured; refusing all internal requests');
    return false;
  }
  const provided = request.headers.get('x-internal-api-key') || '';
  if (!provided) return false;
  return keys.some((key) => timingSafeEqual(provided, key));
}

/**
 * Higher-order function to wrap internal-only route handlers.
 *
 * @example
 * export const POST = withInternalAuth(async (request) => { ... });
 */
export function withInternalAuth(handler: (request: NextRequest) => Promise<NextResponse>) {
  return async (request: NextRequest) => {
    if (!verifyInternalApiKey(request)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return handler(request);
  };
}
