const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX = 5;
const recentRequests = new Map();
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'X-DNS-Prefetch-Control': 'off',
  'X-Permitted-Cross-Domain-Policies': 'none',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; form-action 'none'"
};

function clean(value, max = 2000) {
  return String(value || '').replace(/[<>\u0000-\u001F\u007F]/g, '').trim().slice(0, max);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[char]));
}

function validEmail(value) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value); }

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });
}

function allowedOrigin(request, env) {
  const origin = request.headers.get('Origin');
  if (!origin) return true;
  const allowed = String(env.ALLOWED_ORIGIN || '').split(',').map((item) => item.trim()).filter(Boolean);
  return allowed.includes(origin);
}

function corsHeaders(request) {
  const origin = request.headers.get('Origin');
  return origin ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', Vary: 'Origin' } : {};
}

function isRateLimited(ip) {
  const now = Date.now();
  const recent = (recentRequests.get(ip) || []).filter((time) => now - time < RATE_LIMIT_WINDOW_MS);
  recent.push(now);
  recentRequests.set(ip, recent);
  if (recentRequests.size > 5000) for (const [key, times] of recentRequests) if (!times.some((time) => now - time < RATE_LIMIT_WINDOW_MS)) recentRequests.delete(key);
  return recent.length > RATE_LIMIT_MAX;
}

function emailFromSender(value) {
  const match = String(value || '').match(/<([^<>]+)>\s*$/);
  return (match ? match[1] : String(value || '')).trim();
}

async function sendContactEmail(data, env) {
  const senderAddress = emailFromSender(env.CONTACT_FROM_EMAIL);
  if (!env.RESEND_API_KEY || !validEmail(env.CONTACT_TO_EMAIL) || !validEmail(senderAddress) || /@resend\.dev$/i.test(senderAddress)) throw new Error('Email service is not configured');
  const submittedAt = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
  const safeName = escapeHtml(data.name);
  const safeContact = escapeHtml(data.contact);
  const safeReason = escapeHtml(data.reason);
  const safeMessage = escapeHtml(data.message).replace(/\n/g, '<br>');
  const payload = {
    from: env.CONTACT_FROM_EMAIL,
    to: [env.CONTACT_TO_EMAIL],
    subject: `Sugatta Care website — ${data.contact}`,
    reply_to: data.contact,
    text: `Sugatta Care Foundation — new website message\n\nName: ${data.name}\nEmail: ${data.contact}\nI want to: ${data.reason}\nReceived: ${submittedAt}\n\nMessage\n${data.message}\n\nReply directly to this email to contact the visitor.`,
    html: `<!doctype html><html><body style="margin:0;background:#f3f7f3;color:#183b35;font-family:Arial,Helvetica,sans-serif;line-height:1.6"><div style="max-width:640px;margin:0 auto;padding:28px 16px"><div style="background:#0d5149;border-radius:18px 18px 0 0;padding:26px 28px;color:#fff"><div style="font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:#b9e8c9;font-weight:700">Sugatta Care Foundation</div><h1 style="margin:10px 0 0;font-size:26px;line-height:1.2;color:#fff">New website message</h1><p style="margin:8px 0 0;color:#dff6e5">A visitor has contacted your team through the website.</p></div><div style="background:#fff;border:1px solid #dce9df;border-top:0;border-radius:0 0 18px 18px;padding:28px"><div style="background:#f1faf3;border:1px solid #d7eedc;border-radius:12px;padding:16px 18px;margin-bottom:22px"><p style="margin:0 0 8px;font-size:12px;color:#5e776f;text-transform:uppercase;letter-spacing:.08em;font-weight:700">Contact details</p><p style="margin:4px 0"><strong>Name</strong><br>${safeName}</p><p style="margin:12px 0 4px"><strong>Email</strong><br><a href="mailto:${encodeURIComponent(data.contact)}" style="color:#0d7568;text-decoration:none">${safeContact}</a></p><p style="margin:12px 0 4px"><strong>Request type</strong><br>${safeReason}</p><p style="margin:12px 0 0;color:#6a7d76;font-size:13px">Received ${escapeHtml(submittedAt)}</p></div><p style="margin:0 0 8px;font-size:12px;color:#5e776f;text-transform:uppercase;letter-spacing:.08em;font-weight:700">Message</p><div style="background:#fbfdfb;border-left:4px solid #63b879;border-radius:8px;padding:16px 18px;color:#294a43">${safeMessage}</div><p style="margin:24px 0 0;color:#6a7d76;font-size:13px">Reply directly to this email to contact the visitor.</p></div><p style="margin:18px 0 0;text-align:center;color:#71857d;font-size:12px">Sugatta Care Foundation · Jind, Haryana</p></div></body></html>`
  };
  const response = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(10000) });
  let result = {};
  try { result = await response.json(); } catch { /* empty error body */ }
  if (!response.ok) throw new Error(result.message || 'Resend could not send the email');
  return result;
}

export async function onRequestOptions({ request, env }) {
  if (!allowedOrigin(request, env)) return json({ error: 'Origin is not allowed.' }, 403);
  return new Response(null, { status: 204, headers: { ...SECURITY_HEADERS, ...corsHeaders(request) } });
}

export async function onRequestPost({ request, env }) {
  const headers = corsHeaders(request);
  if (!allowedOrigin(request, env)) return json({ error: 'Origin is not allowed.' }, 403, headers);
  if (request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json') !== true) return json({ error: 'JSON requests are required.' }, 415, headers);
  if (Number(request.headers.get('Content-Length') || 0) > 20000) return json({ error: 'Request is too large.' }, 413, headers);
  if (isRateLimited(request.headers.get('CF-Connecting-IP') || 'unknown')) return json({ error: 'Too many messages. Please try again later.' }, 429, { ...headers, 'Retry-After': '600' });
  try {
    const rawBody = await request.text();
    if (rawBody.length > 20000) return json({ error: 'Request is too large.' }, 413, headers);
    let body;
    try { body = JSON.parse(rawBody || '{}'); } catch { return json({ error: 'Invalid request body.' }, 400, headers); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'Invalid request body.' }, 400, headers);
    if (body.website) return json({ ok: true }, 200, headers);
    const data = { name: clean(body.name, 100), contact: clean(body.contact, 160), reason: clean(body.reason, 80), message: clean(body.message, 2000) };
    const allowedReasons = ['Donate', 'Volunteer', 'Advisor', 'Member', 'Company partner (CSR)', 'Ask a question'];
    if (!data.name || data.name.length < 2 || !validEmail(data.contact) || !allowedReasons.includes(data.reason) || !data.message) return json({ error: 'Please provide valid contact details and complete the message.' }, 400, headers);
    await sendContactEmail(data, env);
    return json({ ok: true, message: 'Thank you. Your message has been sent to our team.' }, 200, headers);
  } catch (error) {
    console.error('[contact]', error.message);
    const missingConfig = error.message === 'Email service is not configured';
    return json({ error: missingConfig ? 'Email service is not configured yet.' : 'We could not send your message. Please try again.' }, missingConfig ? 503 : 500, headers);
  }
}
