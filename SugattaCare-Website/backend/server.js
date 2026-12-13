const http = require('node:http');
const dns = require('node:dns').promises;
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
loadEnvFile();

const PORT = Number(process.env.PORT || 4173);
const RESEND_API_KEY = process.env.RESEND_API_KEY;
const CONTACT_TO_EMAIL = process.env.CONTACT_TO_EMAIL;
const CONTACT_FROM_EMAIL = process.env.CONTACT_FROM_EMAIL;
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGIN || `http://localhost:${PORT},http://127.0.0.1:${PORT}`).split(',').map((origin) => origin.trim()).filter(Boolean);
const TRUST_PROXY = process.env.TRUST_PROXY === 'true';
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX = 5;
const MIME_TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const recentRequests = new Map();

function loadEnvFile() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((line) => {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  });
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'; script-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com");
  if (process.env.NODE_ENV === 'production') res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}

function applyCors(req, res) {
  const origin = req.headers.origin;
  if (!origin) return true;
  if (!ALLOWED_ORIGINS.includes(origin)) return false;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Vary', 'Origin');
  return true;
}

function clientIp(req) {
  if (TRUST_PROXY && req.headers['x-forwarded-for']) return String(req.headers['x-forwarded-for']).split(',')[0].trim();
  return req.socket.remoteAddress || 'unknown';
}

function isRateLimited(ip) {
  const now = Date.now();
  const recent = (recentRequests.get(ip) || []).filter((time) => now - time < RATE_LIMIT_WINDOW_MS);
  recent.push(now);
  recentRequests.set(ip, recent);
  if (recentRequests.size > 5000) {
    for (const [key, times] of recentRequests) if (!times.some((time) => now - time < RATE_LIMIT_WINDOW_MS)) recentRequests.delete(key);
  }
  return recent.length > RATE_LIMIT_MAX;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    req.on('data', (chunk) => {
      if (settled) return;
      raw += chunk;
      if (raw.length > 20_000) {
        req.destroy();
        fail(new Error('Request is too large'));
      }
    });
    req.on('end', () => {
      if (settled) return;
      try { resolve(JSON.parse(raw || '{}')); } catch { reject(new Error('Invalid request')); }
    });
    req.on('error', fail);
  });
}

function clean(value, max = 2000) { return String(value || '').replace(/[<>\u0000-\u001F\u007F]/g, '').trim().slice(0, max); }
function escapeHtml(value) { return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[char])); }
function validEmail(value) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value); }
function validContact(value) { return validEmail(value); }
async function emailDomainAcceptsMail(value) {
  if (!validEmail(value)) return true;
  const domain = value.slice(value.lastIndexOf('@') + 1).toLowerCase();
  try {
    const records = await dns.resolveMx(domain);
    return records.length > 0;
  } catch {
    return false;
  }
}
function emailFromSender(value) {
  const match = String(value || '').match(/<([^<>]+)>\s*$/);
  return (match ? match[1] : String(value || '')).trim();
}

async function sendContactEmail(data) {
  const senderAddress = emailFromSender(CONTACT_FROM_EMAIL);
  const isProductionSender = process.env.NODE_ENV === 'production' && /@resend\.dev$/i.test(senderAddress);
  if (!RESEND_API_KEY || !validEmail(CONTACT_TO_EMAIL) || !validEmail(senderAddress) || isProductionSender) throw new Error('Email service is not configured');
  const submittedAt = new Date().toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short'
  });
  const safeName = escapeHtml(data.name);
  const safeContact = escapeHtml(data.contact);
  const safeReason = escapeHtml(data.reason);
  const safeMessage = escapeHtml(data.message).replace(/\n/g, '<br>');
  const payload = {
    from: CONTACT_FROM_EMAIL,
    to: [CONTACT_TO_EMAIL],
    subject: `Sugatta Care website — ${data.contact}`,
    text: `Sugatta Care Foundation — new website message\n\nName: ${data.name}\nEmail: ${data.contact}\nI want to: ${data.reason}\nReceived: ${submittedAt}\n\nMessage\n${data.message}\n\nReply directly to this email to contact the visitor.`,
    html: `<!doctype html><html><body style="margin:0;background:#f3f7f3;color:#183b35;font-family:Arial,Helvetica,sans-serif;line-height:1.6"><div style="max-width:640px;margin:0 auto;padding:28px 16px"><div style="background:#0d5149;border-radius:18px 18px 0 0;padding:26px 28px;color:#fff"><div style="font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:#b9e8c9;font-weight:700">Sugatta Care Foundation</div><h1 style="margin:10px 0 0;font-size:26px;line-height:1.2;color:#fff">New website message</h1><p style="margin:8px 0 0;color:#dff6e5">A visitor has contacted your team through the website.</p></div><div style="background:#fff;border:1px solid #dce9df;border-top:0;border-radius:0 0 18px 18px;padding:28px"><div style="background:#f1faf3;border:1px solid #d7eedc;border-radius:12px;padding:16px 18px;margin-bottom:22px"><p style="margin:0 0 8px;font-size:12px;color:#5e776f;text-transform:uppercase;letter-spacing:.08em;font-weight:700">Contact details</p><p style="margin:4px 0"><strong>Name</strong><br>${safeName}</p><p style="margin:12px 0 4px"><strong>Email</strong><br><a href="mailto:${encodeURIComponent(data.contact)}" style="color:#0d7568;text-decoration:none">${safeContact}</a></p><p style="margin:12px 0 4px"><strong>Request type</strong><br>${safeReason}</p><p style="margin:12px 0 0;color:#6a7d76;font-size:13px">Received ${escapeHtml(submittedAt)}</p></div><p style="margin:0 0 8px;font-size:12px;color:#5e776f;text-transform:uppercase;letter-spacing:.08em;font-weight:700">Message</p><div style="background:#fbfdfb;border-left:4px solid #63b879;border-radius:8px;padding:16px 18px;color:#294a43">${safeMessage}</div><p style="margin:24px 0 0;color:#6a7d76;font-size:13px">Reply directly to this email to contact the visitor.</p></div><p style="margin:18px 0 0;text-align:center;color:#71857d;font-size:12px">Sugatta Care Foundation · Jind, Haryana</p></div></body></html>`
  };
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.contact)) payload.reply_to = data.contact;
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10_000)
  });
  let result;
  try { result = await response.json(); } catch { result = {}; }
  if (!response.ok) throw new Error(result.message || 'Resend could not send the email');
  return result;
}

const server = http.createServer(async (req, res) => {
  setSecurityHeaders(res);
  let requestUrl;
  try { requestUrl = new URL(req.url, 'http://localhost'); } catch { return sendJson(res, 400, { error: 'Invalid request URL.' }); }
  if (requestUrl.pathname === '/api/contact' && req.method === 'OPTIONS') {
    if (!applyCors(req, res)) return sendJson(res, 403, { error: 'Origin is not allowed.' });
    res.writeHead(204);
    return res.end();
  }
  if (requestUrl.pathname === '/api/contact' && req.method === 'POST') {
    if (!applyCors(req, res)) return sendJson(res, 403, { error: 'Origin is not allowed.' });
    if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) return sendJson(res, 415, { error: 'JSON requests are required.' });
    const contentLength = Number(req.headers['content-length'] || 0);
    if (contentLength > 20_000) return sendJson(res, 413, { error: 'Request is too large.' });
    const ip = clientIp(req);
    if (isRateLimited(ip)) {
      res.setHeader('Retry-After', String(Math.ceil(RATE_LIMIT_WINDOW_MS / 1000)));
      return sendJson(res, 429, { error: 'Too many messages. Please try again later.' });
    }
    try {
      const body = await readBody(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) return sendJson(res, 400, { error: 'Invalid request body.' });
      if (body.website) return sendJson(res, 200, { ok: true });
      const data = { name: clean(body.name, 100), contact: clean(body.contact, 160), reason: clean(body.reason, 80), message: clean(body.message, 4000) };
      const allowedReasons = ['Donate', 'Volunteer', 'Advisor', 'Member', 'Company partner (CSR)', 'Ask a question'];
      if (!data.name || data.name.length < 2 || !validContact(data.contact) || !allowedReasons.includes(data.reason) || !data.message || data.message.length > 2000) return sendJson(res, 400, { error: 'Please provide valid contact details and complete the message.' });
      if (validEmail(data.contact) && !(await emailDomainAcceptsMail(data.contact))) return sendJson(res, 400, { error: 'Please enter an email address with a valid mail domain.' });
      await sendContactEmail(data);
      return sendJson(res, 200, { ok: true, message: 'Thank you. Your message has been sent to our team.' });
    } catch (error) {
      console.error('[contact]', error.message);
      const missingConfig = error.message === 'Email service is not configured';
      return sendJson(res, missingConfig ? 503 : 500, { error: missingConfig ? 'Email service is not configured yet.' : 'We could not send your message. Please try again.' });
    }
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'Method not allowed' });
  let requested;
  try { requested = decodeURIComponent(requestUrl.pathname === '/' ? '/index.html' : requestUrl.pathname); } catch { return sendJson(res, 400, { error: 'Invalid request path.' }); }
  if (requested.split('/').some((part) => part.startsWith('.')) || requested === '/server.js' || requested === '/package.json' || requested.startsWith('/backend/') || requested.startsWith('/functions/') || requested.startsWith('/node_modules/')) return sendJson(res, 404, { error: 'Not found' });
  const filePath = path.resolve(ROOT, `.${requested}`);
  if (!filePath.startsWith(path.resolve(ROOT) + path.sep)) return sendJson(res, 403, { error: 'Forbidden' });
  fs.stat(filePath, (error, stats) => {
    if (error || !stats.isFile()) return sendJson(res, 404, { error: 'Not found' });
    res.writeHead(200, { 'Content-Type': MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream' });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(filePath).pipe(res);
  });
});

server.requestTimeout = 15_000;
server.headersTimeout = 10_000;
server.keepAliveTimeout = 5_000;
server.maxHeadersCount = 50;

server.listen(PORT, () => console.log(`Sugatta Care website: http://localhost:${PORT}`));
