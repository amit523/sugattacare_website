# Sugatta Care Foundation website

This is the supplied Sugatta Care Foundation HTML organized into a simple static website project.

## Project structure

```text
SugattaCare-Organized/
├── index.html
├── README.md
├── css/
│   └── style.css
├── js/
│   ├── site.js
│   └── chatbot.js
└── assets/
    └── images/
        ├── image-01.jpg
        └── ...
```

## Run in VS Code

For local contact-form testing with the Node fallback server, use Node.js 18 or newer:

```bash
cp .env.example .env
# Add your RESEND_API_KEY to .env
npm start
```

Then open `http://localhost:4173`. Opening `index.html` directly or using Live Server will show the page, but the `/api/contact` endpoint will not be available.

## Production structure

- `css/`, `js/`, `assets/`, and the HTML files are public frontend files.
- `functions/api/contact.js` is the Cloudflare Pages server-side email endpoint.
- `backend/server.js` is only a local Node fallback for testing; it is not copied into the Cloudflare Pages `dist/` output.
- `scripts/build-pages.sh` creates the production output directory.

For Cloudflare Pages, set the build command to `npm run build` and the output directory to `dist`. Pages Functions remain in the project-root `functions/` directory and are deployed separately from static output.

## What was organized

- The original page content, layout, wording, section IDs, and existing visual styling are retained.
- The inline CSS was moved to `css/style.css`.
- The two inline JavaScript blocks were moved, unchanged, to `js/site.js` and `js/chatbot.js`.
- Embedded JPEG images were extracted into `assets/images/` and the HTML references were updated.
- The original script order is preserved.

## Resend contact email

The contact form posts to the local Node server, which sends the message through Resend. The Resend API key stays server-side and is never sent to the browser.

1. In Resend, add your domain under **Domains** and publish every SPF/DKIM DNS record Resend provides. Wait until the domain is verified.
2. Create a sending-only API key. Restrict it to the verified domain when Resend offers that option.
3. Copy `.env.example` to `.env` and set `RESEND_API_KEY`.
4. Set `CONTACT_FROM_EMAIL` to an address on the verified domain, for example `Sugatta Care Foundation <hello@example.org>`. Do not use `onboarding@resend.dev` in production.
5. Set `CONTACT_TO_EMAIL` to the inbox where you want website messages delivered.
6. Run `npm start` from this folder.
7. Open `http://localhost:4173` and submit a test message.

The frontend uses `POST /api/contact`; the server validates the fields, applies a small rate limit and sends the email to `CONTACT_TO_EMAIL`.

## Production deployment checklist

- Copy `.env.example` to `.env` only on the server. Never commit or upload `.env`.
- Set `NODE_ENV=production`, a verified Resend sender, and your exact public website origin(s) in `ALLOWED_ORIGIN` (comma-separated if both apex and `www` are used).
- Put the Node server behind an HTTPS reverse proxy or a managed platform. Set `TRUST_PROXY=true` only when that proxy is configured and trusted.
- If the frontend is hosted on GitHub Pages and the Node server is hosted elsewhere, change the frontend API URL from relative `/api/contact` to the HTTPS backend URL and add the GitHub Pages/custom-domain origin to `ALLOWED_ORIGIN`.
- Keep GitHub, hosting, and Resend accounts protected with two-factor authentication. Rotate the Resend key immediately if it has ever been exposed.
- Use a CAPTCHA or bot challenge at the edge if spam becomes significant. The API already includes origin checks, input validation, security headers, and per-IP rate limiting.
- Confirm the deployed site redirects HTTP to HTTPS, the API key is present only in server environment variables, `/server.js`, `/.env`, and `/package.json` are not publicly downloadable, and Resend logs show successful delivery.

## Existing behavior

The WhatsApp button uses the number already present in the supplied source.

## Editing guide

- Page text and sections: `index.html`
- Colors, spacing, responsive layout and other styling: `css/style.css`
- Main site interactions, donation controls and contact-form behavior: `js/site.js`
- Chatbot behavior and knowledge base: `js/chatbot.js`
- Photos and logo: `assets/images/`
