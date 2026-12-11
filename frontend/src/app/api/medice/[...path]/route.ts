import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PATIENT_COOKIE = 'medice_patient_session';
const HOSPITAL_COOKIE = 'medice_hospital_session';
const API_ORIGIN = (process.env.NEXT_PUBLIC_API_URL || 'https://thronos-medice.up.railway.app')
  .trim()
  .replace(/\/+$/, '');

type Context = { params: { path: string[] } };

function cookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
    maxAge,
  };
}

function clearCookie(response: NextResponse, name: string) {
  response.cookies.set(name, '', { ...cookieOptions(0), expires: new Date(0) });
}

function isHospitalPath(path: string) {
  return path.startsWith('hospital/');
}

function tokenLifetime(body: Record<string, unknown>, hospital: boolean) {
  const maximum = hospital ? 8 * 60 * 60 : 12 * 60 * 60;
  const candidate = Number(body.expires_in);
  return Number.isFinite(candidate) && candidate > 0 ? Math.min(candidate, maximum) : maximum;
}

function jsonResponse(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

function expectedOrigins(request: NextRequest) {
  const configuredOrigin = process.env.MEDICE_PUBLIC_ORIGIN ||
    (process.env.NODE_ENV === 'production' ? 'https://medice.thronoschain.org' : '');
  if (configuredOrigin) return new Set([configuredOrigin.replace(/\/$/, '')]);
  const origins = new Set([request.nextUrl.origin]);
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0].trim();
  const host = forwardedHost || request.headers.get('host');
  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0].trim();
  if (host && forwardedProto) origins.add(`${forwardedProto}://${host}`);
  if (process.env.MEDICE_PUBLIC_ORIGIN) origins.add(process.env.MEDICE_PUBLIC_ORIGIN.replace(/\/$/, ''));
  return origins;
}

async function handle(request: NextRequest, context: Context) {
  const segments = context.params.path || [];
  if (!segments.length || segments.some(segment => segment === '.' || segment === '..' || segment.includes('/'))) {
    return jsonResponse({ detail: 'Not found.' }, 404);
  }
  const path = segments.join('/');
  const method = request.method.toUpperCase();
  const unsafe = !['GET', 'HEAD', 'OPTIONS'].includes(method);

  // Session cookies are sent only to this origin. Require an exact Origin on writes
  // so another site cannot use an authenticated browser as a request proxy.
  if (unsafe && (!request.headers.get('origin') || !expectedOrigins(request).has(request.headers.get('origin')!))) {
    return jsonResponse({ detail: 'Cross-origin request rejected.' }, 403);
  }

  if (path === 'session' && method === 'GET') {
    return jsonResponse({
      patient: !!request.cookies.get(PATIENT_COOKIE)?.value,
      hospital: !!request.cookies.get(HOSPITAL_COOKIE)?.value,
    });
  }
  if (path === 'session/logout' && method === 'POST') {
    const response = jsonResponse({ status: 'signed_out' });
    const scope = request.nextUrl.searchParams.get('scope');
    if (!scope || scope === 'patient') clearCookie(response, PATIENT_COOKIE);
    if (!scope || scope === 'hospital') clearCookie(response, HOSPITAL_COOKIE);
    return response;
  }

  const hospital = isHospitalPath(path);
  const cookieName = hospital ? HOSPITAL_COOKIE : PATIENT_COOKIE;
  const cookieToken = request.cookies.get(cookieName)?.value;
  const headers = new Headers({ Accept: 'application/json' });
  const contentType = request.headers.get('content-type');
  if (contentType) headers.set('Content-Type', contentType);
  if (cookieToken && !path.endsWith('/login') && !['login', 'register'].includes(path)) {
    headers.set('Authorization', `Bearer ${cookieToken}`);
  }

  const upstreamUrl = `${API_ORIGIN}/${segments.map(segment => encodeURIComponent(segment)).join('/')}${request.nextUrl.search}`;
  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl, {
      method,
      headers,
      body: ['GET', 'HEAD'].includes(method) ? undefined : await request.arrayBuffer(),
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return jsonResponse({ detail: 'MEDICE service is temporarily unavailable.' }, 502);
  }

  const responseHeaders = new Headers({ 'Cache-Control': 'no-store' });
  const upstreamContentType = upstream.headers.get('content-type');
  if (upstreamContentType) responseHeaders.set('Content-Type', upstreamContentType);
  let responseBody: BodyInit | null = null;
  let tokenBody: Record<string, unknown> | null = null;

  if (upstreamContentType?.includes('application/json')) {
    try {
      const parsed = await upstream.json();
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) tokenBody = parsed as Record<string, unknown>;
      if (tokenBody && typeof tokenBody.access_token === 'string') {
        const token = tokenBody.access_token;
        delete tokenBody.access_token;
        responseBody = JSON.stringify(tokenBody);
        if (upstream.ok) {
          const response = new NextResponse(responseBody, { status: upstream.status, headers: responseHeaders });
          response.cookies.set(cookieName, token, cookieOptions(tokenLifetime(tokenBody, hospital)));
          return response;
        }
      } else {
        responseBody = JSON.stringify(parsed);
      }
    } catch {
      responseBody = JSON.stringify({ detail: 'Invalid response from MEDICE service.' });
    }
  } else {
    responseBody = await upstream.text();
  }

  const response = new NextResponse(responseBody, { status: upstream.status, headers: responseHeaders });
  if (upstream.status === 401 && cookieToken) clearCookie(response, cookieName);
  return response;
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
