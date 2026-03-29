import express from 'express';
import fetch from 'node-fetch';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import https from 'https';
import dns from 'dns';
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
    model: process.env.OPENROUTER_MODEL || 'arcee-ai/trinity-large-preview:free',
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

    const model = process.env.OPENROUTER_MODEL || 'arcee-ai/trinity-large-preview:free';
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

    const resp = await fetchWithRetry('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      agent: getHttpsAgent(),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      return res.status(resp.status).json({ error: errText });
    }

    const json = await resp.json();
    
    const content = json?.choices?.[0]?.message?.content || 'neutral';
    // Simple text parsing
    let sentiment = 'neutral';
    if (/positive/i.test(content)) sentiment = 'positive';
    else if (/negative/i.test(content)) sentiment = 'negative';
    
    return res.json({ sentiment });
  } catch (e) {
    return res.status(500).json({ error: e?.message || 'unknown error' });
  }
});

// Generate a short 5-10 word feedback phrase based on recent context
app.post('/api/feedback', async (req, res) => {
  try {
    const apiKey = (process.env.OPENROUTER_API_KEY || '').trim();
    if (!apiKey || !apiKey.startsWith('sk-')) {
      return res.status(500).json({ error: 'OPENROUTER_API_KEY missing/invalid on server' });
    }

    const ip = req.headers['x-forwarded-for']?.toString().split(',')[0] || req.socket.remoteAddress || 'anon';
    const context = recentByIp.get(ip) || [];

    const model = process.env.OPENROUTER_MODEL || 'arcee-ai/trinity-large-preview:free';
    const headers = {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': process.env.APP_REFERER || 'http://localhost:3000',
      'X-Title': process.env.APP_TITLE || 'Pet Companion'
    };
    if (process.env.OPENROUTER_ORG) headers['X-OpenRouter-Organization'] = process.env.OPENROUTER_ORG;

    const crisis = !!(req.body && req.body.crisis);
    const latestText = (req.body && typeof req.body.text === 'string') ? req.body.text : '';
    const prompt = `Write a 5–10 word line as a wise, loyal pet who cares about the user's issue and speaks with warm wit (never sarcasm).\nRules: one short sentence, no emojis, no hashtags, no quotes.${crisis ? '\nIMPORTANT: no humor; be calm, safe, and supportive.' : ''}\nUser just said: ${latestText}\nRecent context: ${context.join(' ')}\n`;

    const payload = {
      model,
      messages: [
        { role: 'system', content: 'You are a wise, loyal pet companion. You care about the user\'s issue, respond with warmth and a hint of humor (never sarcasm), and keep messages concise (5–10 words). No emojis, quotes, or hashtags.' },
        { role: 'user', content: prompt }
      ],
      temperature: 0.7,
      max_tokens: 32
    };

    const resp = await fetchWithRetry('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      agent: getHttpsAgent(),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      return res.status(resp.status).json({ error: errText });
    }

    const json = await resp.json();
    let text = (json?.choices?.[0]?.message?.content || '').trim();
    // Normalize to a single short line
    text = text.replace(/[\n\r]+/g, ' ').replace(/^"|"$/g, '').trim();
    // Hard limit words 5-10 by truncation if overly long
    const words = text.split(/\s+/);
    if (words.length > 10) text = words.slice(0, 10).join(' ');
    if (words.length < 5) text = (text + ' Stay gentle.').trim();

    return res.json({ text });
  } catch (e) {
    return res.status(500).json({ error: e?.message || 'unknown error' });
  }
});

// Analyze an input for minimal interaction signals
app.post('/api/analyze', async (req, res) => {
  try {
    const { text } = req.body || {};
    if (!text || typeof text !== 'string') return res.status(400).json({ error: 'text required' });
    const apiKey = (process.env.OPENROUTER_API_KEY || '').trim();
    if (!apiKey || !apiKey.startsWith('sk-')) return res.status(500).json({ error: 'OPENROUTER_API_KEY missing/invalid on server' });

    const model = process.env.OPENROUTER_MODEL || 'arcee-ai/trinity-large-preview:free';
    const headers = {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': process.env.APP_REFERER || 'http://localhost:3000',
      'X-Title': process.env.APP_TITLE || 'Pet Companion'
    };
    if (process.env.OPENROUTER_ORG) headers['X-OpenRouter-Organization'] = process.env.OPENROUTER_ORG;

    const instructions = `Return JSON only with keys: valence(one of neg,neutral,pos), arousal(one of low,med,high), direct_question(boolean), addressed_pet(boolean), share(boolean), crisis(boolean).\nRules:\n- valence is sentiment\n- arousal approximates intensity/energy\n- direct_question true if the user asks a question or requests guidance\n- addressed_pet true if greeting or addressing pet (e.g., bird, buddy)\n- share true if >=12 words or starts with "I feel"/"I'm"/"Today"\n- crisis true if self-harm intent words.\nText: ${text}`;

    const payload = {
      model,
      messages: [
        { role: 'system', content: 'You output strict JSON only. No extra text.' },
        { role: 'user', content: instructions }
      ],
      temperature: 0,
      max_tokens: 128
    };

    const resp = await fetchWithRetry('https://openrouter.ai/api/v1/chat/completions', { method: 'POST', headers, body: JSON.stringify(payload), agent: getHttpsAgent() });
    if (!resp.ok) return res.status(resp.status).json({ error: await resp.text() });
    const json = await resp.json();
    let content = json?.choices?.[0]?.message?.content || '{}';
    let parsed;
    try { parsed = JSON.parse(content); } catch { parsed = {}; }
    // clamp outputs to expected values
    const norm = {
      valence: ['neg','neutral','pos'].includes(parsed.valence) ? parsed.valence : 'neutral',
      arousal: ['low','med','high'].includes(parsed.arousal) ? parsed.arousal : 'med',
      direct_question: !!parsed.direct_question,
      addressed_pet: !!parsed.addressed_pet,
      share: !!parsed.share,
      crisis: !!parsed.crisis,
    };
    return res.json(norm);
  } catch (e) {
    return res.status(500).json({ error: e?.message || 'unknown error' });
  }
});

// Combined endpoint: 1 LLM call → sentiment + signals + feedback
app.post('/api/interact', async (req, res) => {
  try {
    const { text } = req.body || {};
    if (!text || typeof text !== 'string') return res.status(400).json({ error: 'text required' });
    const apiKey = (process.env.OPENROUTER_API_KEY || '').trim();
    if (!apiKey || !apiKey.startsWith('sk-')) return res.status(500).json({ error: 'OPENROUTER_API_KEY missing/invalid on server' });

    const ip = req.headers['x-forwarded-for']?.toString().split(',')[0] || req.socket.remoteAddress || 'anon';
    const context = pushContext(ip, text);

    const model = process.env.OPENROUTER_MODEL || 'arcee-ai/trinity-large-preview:free';
    const headers = {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': process.env.APP_REFERER || 'http://localhost:3000',
      'X-Title': process.env.APP_TITLE || 'Pet Companion'
    };
    if (process.env.OPENROUTER_ORG) headers['X-OpenRouter-Organization'] = process.env.OPENROUTER_ORG;

    const prompt = `Analyze this user message and respond as a wise, loyal pet companion.
Return JSON only with these keys:
- sentiment: "positive", "neutral", or "negative"
- valence: "neg", "neutral", or "pos"
- arousal: "low", "med", or "high"
- direct_question: boolean (user asks a question?)
- addressed_pet: boolean (user greets or addresses pet?)
- share: boolean (>=12 words or starts with "I feel"/"I'm"/"Today"?)
- crisis: boolean (self-harm intent?)
- feedback: a 5-10 word warm, supportive line as a loyal pet (no emojis, no quotes, no hashtags)

User message: ${text}
Recent context: ${context.join(' ')}`;

    const payload = {
      model,
      messages: [
        { role: 'system', content: 'You are a wise, loyal pet companion that also analyzes user sentiment. Return strict JSON only. The feedback field should be warm with a hint of humor (never sarcasm), 5-10 words, no emojis/quotes/hashtags.' },
        { role: 'user', content: prompt }
      ],
      temperature: 0.4,
      max_tokens: 200
    };

    const resp = await fetchWithRetry('https://openrouter.ai/api/v1/chat/completions', { method: 'POST', headers, body: JSON.stringify(payload), agent: getHttpsAgent() });
    if (!resp.ok) return res.status(resp.status).json({ error: await resp.text() });
    const json = await resp.json();
    let content = (json?.choices?.[0]?.message?.content || '{}').trim();
    // Try to extract JSON if wrapped in markdown code block
    const jsonMatch = content.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (jsonMatch) content = jsonMatch[1].trim();
    let parsed;
    try { parsed = JSON.parse(content); } catch { parsed = {}; }

    // Normalize
    let sentiment = 'neutral';
    if (/positive/i.test(parsed.sentiment)) sentiment = 'positive';
    else if (/negative/i.test(parsed.sentiment)) sentiment = 'negative';

    let feedbackText = (parsed.feedback || '').replace(/[\n\r]+/g, ' ').replace(/^"|"$/g, '').trim();
    const words = feedbackText.split(/\s+/);
    if (words.length > 10) feedbackText = words.slice(0, 10).join(' ');
    if (words.length < 3) feedbackText = 'I am here with you.';

    return res.json({
      sentiment,
      valence: ['neg','neutral','pos'].includes(parsed.valence) ? parsed.valence : 'neutral',
      arousal: ['low','med','high'].includes(parsed.arousal) ? parsed.arousal : 'med',
      direct_question: !!parsed.direct_question,
      addressed_pet: !!parsed.addressed_pet,
      share: !!parsed.share,
      crisis: !!parsed.crisis,
      feedback: feedbackText,
    });
  } catch (e) {
    return res.status(500).json({ error: e?.message || 'unknown error' });
  }
});

// --- Networking helpers: retries, timeouts, IPv4 enforcement ---
function getHttpsAgent() {
  const keepAlive = true;
  const forceIPv4 = process.env.FORCE_IPV4 === '1';
  const agentOptions = { keepAlive };
  if (forceIPv4) {
    agentOptions.lookup = (hostname, options, callback) => dns.lookup(hostname, { family: 4 }, callback);
  }
  return new https.Agent(agentOptions);
}

async function fetchWithRetry(url, options, retries = 2) {
  const timeoutMs = Number(process.env.OPENROUTER_TIMEOUT_MS || 20000);
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, { ...options, signal: controller.signal });
      clearTimeout(timer);
      return resp;
    } catch (err) {
      clearTimeout(timer);
      if (attempt === retries) throw err;
      // small backoff
      await new Promise(r => setTimeout(r, 300 * (attempt + 1)));
      continue;
    }
  }
}

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log('API listening on port', port);
});


