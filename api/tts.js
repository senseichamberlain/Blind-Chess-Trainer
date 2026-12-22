// Vercel function: reads a short chess phrase aloud with Azure's Ava voice and
// returns an MP3. The Azure key stays on the server (AZURE_SPEECH_KEY and
// AZURE_SPEECH_REGION in Vercel's environment variables) and never reaches the page.
// Only short, plain phrases are accepted, and every answer is cached by Vercel's CDN
// for a year, so the same move ("Knight to F three") is only paid for once.

const VOICE = 'en-US-AvaNeural';
const MAX = 120;

export default async function handler(req, res) {
  const key = process.env.AZURE_SPEECH_KEY, region = process.env.AZURE_SPEECH_REGION;
  if (!key || !region) return res.status(503).json({ error: 'Azure voice is not set up' });
  const text = String(req.query.text || '').trim();
  if (!text || text.length > MAX || !/^[A-Za-z0-9 ,.'!?-]+$/.test(text)) return res.status(400).json({ error: 'Text must be a short plain phrase' });
  // Square letters ("A three") are spelled as letters, so "A" isn't read as the word "a".
  const body = text.replace(/\b([A-H])(?= (one|two|three|four|five|six|seven|eight)\b)/g, '<say-as interpret-as="characters">$1</say-as>');
  const ssml = `<speak version="1.0" xml:lang="en-US"><voice name="${VOICE}">${body}</voice></speak>`;
  try {
    const r = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': key,
        'Content-Type': 'application/ssml+xml',
        'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
        'User-Agent': 'blind-chess-trainer',
      },
      body: ssml,
    });
    if (!r.ok) return res.status(502).json({ error: `Azure answered ${r.status}` });
    const buf = Buffer.from(await r.arrayBuffer());
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'public, max-age=31536000, s-maxage=31536000, immutable');
    return res.status(200).send(buf);
  } catch {
    return res.status(502).json({ error: 'Could not reach Azure' });
  }
}
