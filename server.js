import express from 'express';
import { createComparerRouter } from './tools/comparer/router.js';

const app = express();
const PORT = Number(process.env.PORT) || 3000;

// Required behind Render.com / reverse proxies so req.secure detects HTTPS for Secure cookies
app.set('trust proxy', 1);

app.get('/healthz', (req, res) => {
  res.json({ ok: true });
});

app.use('/', createComparerRouter());

app.listen(PORT, '0.0.0.0', () => {
  console.log(`TamilBible-OVR-2012 Comparer listening on http://0.0.0.0:${PORT}`);
});
