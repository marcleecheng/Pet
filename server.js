import express from 'express';
import fetch from 'node-fetch';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
if (fs.existsSync('.env.local')) {
  dotenv.config({ path: '.env.local' });
} else {
  dotenv.config();
}

// Resolve __dirname (ESM)
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json());

// Serve static files (html, riv, etc.) from project directory
app.use(express.static(__dirname));

// Convenience: open root to the mobile demo
app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'mobile_demo.html'));
});

// Health: verify env and show masked config
app.get('/api/health', (_req, res) => {
  const key = process.env.OPENROUTER_API_KEY || '';
  const masked = key ? key.slice(0, 6) + '...' + key.slice(-4) : 'MISSING';
  res.json({
    ok: true,
    model: process.env.OPENROUTER_MODEL || 'deepseek/deepseek-chat-v3.1:free',
    org: process.env.OPENROUTER_ORG || null,
    key: masked
  });
});

// Alias
app.get('/health', (_req, res) => {
  const key = process.env.OPENROUTER_API_KEY || '';
  const masked = key ? key.slice(0, 6) + '...' + key.slice(-4) : 'MISSING';
  res.json({ ok: true, key: masked });
});

// Simple in-memory session context keyed by ip (demo purposes only)
const recentByIp = new Map();
function pushContext(ip, text) {
  const list = recentByIp.get(ip) || [];
  list.push(text);
  while (list.length > 5) list.shift(); // keep last N
  recentByIp.set(ip, list);
  return list;
}

app.post('/api/sentiment', async (req, res) => {
  try {
    const { text } = req.body || {};
    if (!text || typeof text !== 'string') {
      return res.status(400).json({ error: 'text required' });
    }

    const ip = req.headers['x-forwarded-for']?.toString().split(',')[0] || req.socket.remoteAddress || 'anon';
    const context = pushContext(ip, text);

    const apiKey = (process.env.OPENROUTER_API_KEY || '').trim();
    if (!apiKey || !apiKey.startsWith('sk-')) {
      return res.status(500).json({ error: 'OPENROUTER_API_KEY missing/invalid on server' });
    }

    const model = process.env.OPENROUTER_MODEL || 'deepseek/deepseek-chat-v3.1:free';
    const headers = {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': process.env.APP_REFERER || 'http://localhost:3000',
      'X-Title': process.env.APP_TITLE || 'Pet Companion'
    };
    
    if (process.env.OPENROUTER_ORG) {
      headers['X-OpenRouter-Organization'] = process.env.OPENROUTER_ORG;
    }

    // Simplified payload without JSON mode
    const payload = {
      model,
      messages: [
        { role: 'system', content: 'You are a sentiment classifier. Respond with only: positive, neutral, or negative.' },
        { role: 'user', content: `Classify this text: "${text}"` }
      ],
      temperature: 0,
      max_tokens: 10
    };

    console.log('[DEBUG] Request to OpenRouter:', {
      model,
      hasOrg: !!process.env.OPENROUTER_ORG,
      keyPrefix: apiKey.slice(0, 8) + '...'
    });

    const resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload)
    });

    console.log('[DEBUG] OpenRouter response status:', resp.status);

    if (!resp.ok) {
      const errText = await resp.text();
      console.log('[DEBUG] OpenRouter error:', errText);
      return res.status(resp.status).json({ error: errText });
    }

    const json = await resp.json();
    console.log('[DEBUG] OpenRouter success:', json);
    
    const content = json?.choices?.[0]?.message?.content || 'neutral';
    // Simple text parsing
    let sentiment = 'neutral';
    if (/positive/i.test(content)) sentiment = 'positive';
    else if (/negative/i.test(content)) sentiment = 'negative';
    
    return res.json({ sentiment });
  } catch (e) {
    console.log('[DEBUG] Exception:', e.message);
    return res.status(500).json({ error: e?.message || 'unknown error' });
  }
});

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log('API listening on port', port);
});


