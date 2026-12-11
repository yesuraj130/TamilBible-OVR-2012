import express from 'express';

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.get('/healthz', (req, res) => {
  res.json({ ok: true });
});

app.get('/', (req, res) => {
  res.type('html').send(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>TamilBible-OVR-2012</title>
    <meta name="description" content="Tamil Bible OVR (2012) text repository and VerseView SQLite database builder." />
    <meta property="og:title" content="TamilBible-OVR-2012" />
    <meta property="og:description" content="Tamil Bible OVR (2012) text repository and VerseView SQLite database builder." />
  </head>
  <body style="font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; display: grid; place-items: center; min-height: 100vh; margin: 0;">
    <main style="text-align: center; padding: 24px;">
      <h1 style="margin: 0 0 8px;">TamilBible-OVR-2012</h1>
      <p style="margin: 0; color: #94a3b8;">Source files are in <code>src/</code>. Run <code>npm run build:db</code> to compile <code>tamil_ovr_2012.db</code>.</p>
    </main>
  </body>
</html>`);
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`TamilBible-OVR-2012 server listening on http://0.0.0.0:${PORT}`);
});
