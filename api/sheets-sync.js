// api/sheets-sync.js
// Deprecated legacy Vercel endpoint. Use Cloudflare Pages Functions (/api/sheets-sync).
import { verifyBearerJwt } from './_nodeAuth.js'

export { verifyBearerJwt }

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')

  if (req.method === 'OPTIONS') return res.status(204).end()

  return res.status(410).json({
    ok: false,
    error: 'Deprecated legacy Vercel endpoint. Use Cloudflare Pages Functions (/api/sheets-sync).',
  })
}
