// functions/api/media/[[key]].js
// Cloudflare Pages Function: Serve objects from R2 MEDIA_BUCKET (proxy / fallback when no Custom Domain).

import { corsHeaders } from '../_auth.js'
import { isSafeObjectKey } from '../_r2Media.js'

const DEFAULT_CACHE_CONTROL = 'public, max-age=31536000, immutable'

function resolveObjectKey(params) {
  const raw = params?.key
  const joined = Array.isArray(raw) ? raw.join('/') : String(raw || '')
  try {
    return joined
      .split('/')
      .map((part) => decodeURIComponent(part))
      .join('/')
  } catch {
    return ''
  }
}

function buildHeaders(object, request) {
  const headers = new Headers(corsHeaders(request))
  const contentType = object?.httpMetadata?.contentType || 'application/octet-stream'
  const cacheControl = object?.httpMetadata?.cacheControl || DEFAULT_CACHE_CONTROL
  headers.set('Content-Type', contentType)
  headers.set('Cache-Control', cacheControl)
  headers.set('X-Content-Type-Options', 'nosniff')
  if (object?.httpEtag) {
    headers.set('ETag', object.httpEtag)
  }
  if (Number.isFinite(object?.size)) {
    headers.set('Content-Length', String(object.size))
  }
  return headers
}

export async function onRequestOptions(context) {
  return new Response(null, { status: 204, headers: corsHeaders(context?.request) })
}

export async function onRequestHead({ request, params, env }) {
  const bucket = env?.MEDIA_BUCKET
  if (!bucket) {
    return new Response(null, { status: 503, headers: corsHeaders(request) })
  }
  const key = resolveObjectKey(params)
  if (!isSafeObjectKey(key)) {
    return new Response(null, { status: 400, headers: corsHeaders(request) })
  }
  const object = await bucket.head(key)
  if (!object) {
    return new Response(null, { status: 404, headers: corsHeaders(request) })
  }
  return new Response(null, { status: 200, headers: buildHeaders(object, request) })
}

export async function onRequestGet({ request, params, env }) {
  const bucket = env?.MEDIA_BUCKET
  if (!bucket) {
    return new Response('R2 storage not configured', { status: 503, headers: corsHeaders(request) })
  }
  const key = resolveObjectKey(params)
  if (!isSafeObjectKey(key)) {
    return new Response('Invalid media key', { status: 400, headers: corsHeaders(request) })
  }

  const object = await bucket.get(key)
  if (!object) {
    return new Response('Not found', { status: 404, headers: corsHeaders(request) })
  }

  const ifNoneMatch = request?.headers?.get('if-none-match')
  if (ifNoneMatch && object.httpEtag && ifNoneMatch === object.httpEtag) {
    return new Response(null, { status: 304, headers: buildHeaders(object, request) })
  }

  return new Response(object.body, { status: 200, headers: buildHeaders(object, request) })
}
