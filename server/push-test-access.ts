import {createHash,createHmac,timingSafeEqual} from 'node:crypto';

const COOKIE = '__Host-break-push-test';
const SESSION_SECONDS = 8 * 60 * 60;

export function pushTestAccess(hash: string | undefined, now: () => number) {
  if (!hash || !/^[a-f0-9]{64}$/.test(hash)) return null;
  const key = Buffer.from(hash, 'hex');
  const signature = (expiry: string) => createHmac('sha256', key)
    .update('break-push-test-session:' + expiry).digest();
  const cookie = (value: string, age: number) =>
    COOKIE + '=' + value + '; Max-Age=' + age + '; Path=/; Secure; HttpOnly; SameSite=Strict';

  return {
    authorized(request: Request) {
      const session = request.headers.get('cookie')?.split(';')
        .map(part => part.trim()).find(part => part.startsWith(COOKIE + '='));
      const parsed = /^(\d{13})\.([a-f0-9]{64})$/.exec(session?.slice(COOKIE.length + 1) ?? '');
      return !!parsed && Number(parsed[1]) > now()
        && timingSafeEqual(signature(parsed[1]), Buffer.from(parsed[2], 'hex'));
    },
    login(code: unknown) {
      if (typeof code !== 'string' || code.length > 128 ||
          !timingSafeEqual(createHash('sha256').update(code).digest(), key)) return null;
      const expiry = String(now() + SESSION_SECONDS * 1000);
      return cookie(expiry + '.' + signature(expiry).toString('hex'), SESSION_SECONDS);
    },
    logout() {
      return cookie('', 0);
    },
  };
}
