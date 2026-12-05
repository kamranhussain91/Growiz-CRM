export const firstHeader = value => String(value ?? '').split(',')[0].trim();

function parseAuthority(authority, protocol) {
 if (!authority || /[\s/\\?#@%,]/u.test(authority)) return null;
 return URL.parse(`${protocol}//${authority}`);
}

function parseOrigin(value) {
 const match = /^(https?:)\/\/([^/]+)$/i.exec(value ?? '');
 return match ? parseAuthority(match[2], match[1]) : null;
}

export function csrfDenial(headers, requestUrl, { navigation = false } = {}) {
 const get = name => (headers instanceof Headers ? headers.get(name) : headers[name]) ?? null;
 const fetchSite = get('sec-fetch-site');
 if (fetchSite === 'same-origin' || (navigation && fetchSite === 'none' && get('sec-fetch-mode') === 'navigate')) return null;

 const referer = navigation ? URL.parse(get('referer') ?? '') : null;
 const origin = parseOrigin(get('origin')) ?? (referer && ['https:', 'http:'].includes(referer.protocol) ? parseOrigin(referer.origin) : null);
 if (origin) {
  // The edge must overwrite untrusted forwarding headers; use only the first hop value.
  const expectedHosts = ['x-forwarded-host', 'x-original-host', 'host'];
  if (expectedHosts.some(name => parseAuthority(firstHeader(get(name)), origin.protocol)?.host === origin.host)) return null;
  if (URL.parse(requestUrl)?.host === origin.host) return null;
  if ((process.env.ALLOWED_ORIGINS ?? '').split(',').some(entry => {
   const value = entry.trim();
   return (parseOrigin(value) ?? parseAuthority(value, origin.protocol))?.host === origin.host;
  })) return null;
 }

 const diagnostics = {
  origin: get('origin'),
  'sec-fetch-site': fetchSite,
  host: get('host'),
  'x-forwarded-host': get('x-forwarded-host'),
  'x-forwarded-proto': get('x-forwarded-proto'),
 };
 console.warn('[Growiz CRM] CSRF check rejected POST.', diagnostics);
 return process.env.NODE_ENV === 'production'
  ? {error:'Request denied.'}
  : {error:'Request denied.', diagnostics};
}
