/**
 * useDkimVerify.ts — Deterministic DKIM Verifier & DNS Public Key Resolver
 *
 * Scope (deliberately narrower than full RFC 6376 — unsupported forms are
 * REJECTED with an honest status, never silently guessed, to avoid false VALID):
 * 1. FIRST DKIM-Signature header only (later signatures on the same message are ignored)
 * 2. UTF-8 text .eml input only (TextEncoder semantics; arbitrary octet streams out of scope)
 * 3. Header canonicalization: relaxed ONLY — simple header canon (raw WS/folding)
 *    is rejected as UNSUPPORTED_CANONIZATION rather than reconstructed lossily
 * 4. Body canonicalization: relaxed or simple; empty body under simple hashes CRLF
 * 5. Tags v=1, a, d, s, h (must include 'from'), bh, b required; duplicate tags rejected;
 *    l= (body-length) rejected — it would produce false body mismatches
 * 6. DNS-over-HTTPS key retrieval (Cloudflare / Google); lookup FAILURE is reported
 *    as unknown, distinct from a resolver-answered absence of the key
 * 7. WebCrypto RSASSA-PKCS1-v1_5 verification
 *
 * Zero backend servers. This is a subset implementation and makes no claim of
 * full RFC 6376 compliance.
 */

export interface DkimSignatureHeader {
  v: string
  a: string
  c: string // e.g. "relaxed/relaxed", "relaxed/simple", "simple/simple"
  d: string // Signing domain
  s: string // Selector
  h: string[] // List of signed header field names
  bh: string // Base64 body hash
  b: string // Base64 signature
  rawHeader: string
}

export interface DkimDnsRecord {
  selector: string
  domain: string
  queryName: string
  txtData: string
  publicKeyDerB64: string
  keyType: string // "rsa"
  source: 'cloudflare' | 'google' | 'mock-preset'
}

export interface DmarcRecordResult {
  domain: string
  queryName: string
  txtData?: string
  policy?: 'none' | 'quarantine' | 'reject' | 'unknown'
  pct?: number
  subdomainPolicy?: string
  source?: 'cloudflare' | 'google'
  status: 'FOUND' | 'NOT_FOUND' | 'LOOKUP_FAILED'
}

export type DkimVerificationStatus =
  | 'VALID'
  | 'BODY_HASH_MISMATCH'
  | 'SIGNATURE_INVALID'
  | 'DNS_KEY_NOT_FOUND'
  /** Resolver could not be reached / timed out — key presence is UNKNOWN, not absent. */
  | 'DNS_LOOKUP_UNKNOWN'
  | 'UNSUPPORTED_ALGORITHM'
  /** Canonicalization form outside this implementation's scope (e.g. simple header canon, unknown c=). */
  | 'UNSUPPORTED_CANONIZATION'
  | 'MALFORMED_HEADER'
  | 'NO_SIGNATURE'

export interface DkimVerificationResult {
  status: DkimVerificationStatus
  isCryptographicallyValid: boolean
  signingDomain?: string
  selector?: string
  algorithm?: string
  canonicalization?: string
  computedBodyHash?: string
  expectedBodyHash?: string
  bodyHashMatches?: boolean | undefined
  dnsRecord?: DkimDnsRecord
  dmarcRecord?: DmarcRecordResult
  dmarcAlignment?: 'STRICT_MATCH' | 'ORGANIZATIONAL_MATCH' | 'MISALIGNED' | 'NO_FROM_DOMAIN'
  signedHeadersCount?: number
  signedHeadersList?: string[]
  errorDetail?: string
  verifiedAt: string
}

/**
 * Parses the DKIM-Signature header value into RFC 6376 tags.
 * Returns null (malformed) instead of defaulting: v, a, d, s, h (with 'from'),
 * bh and b are all required, duplicate tags are a signing error, and an h=
 * list without 'from' cannot authenticate the sender header.
 */
export function parseDkimHeader(rawHeaderValue: string): DkimSignatureHeader | null {
  if (!rawHeaderValue) return null

  const tags: Record<string, string> = {}
  const seen = new Set<string>()
  // Split on semicolons not within quotes
  const parts = rawHeaderValue.split(';')
  for (const part of parts) {
    const trimmed = part.trim()
    const eqIdx = trimmed.indexOf('=')
    if (eqIdx > 0) {
      const key = trimmed.slice(0, eqIdx).trim().toLowerCase()
      // RFC 6376 §3.2: a repeated tag makes the signature invalid.
      if (seen.has(key)) return null
      seen.add(key)
      // Remove all whitespace inside the tag value (RFC 6376 §3.2)
      const val = trimmed.slice(eqIdx + 1).replace(/\s+/g, '')
      tags[key] = val
    }
  }

  // Required tags — no silent defaults for v= or a=.
  if (tags.v !== '1') return null
  if (!tags.a || !tags.d || !tags.s || !tags.b || !tags.bh || !tags.h) return null

  const h = tags.h.toLowerCase().split(':').filter(Boolean)
  // The signature must cover the From header, or it authenticates nothing about the sender.
  if (!h.includes('from')) return null

  return {
    v: tags.v,
    a: tags.a.toLowerCase(),
    c: (tags.c || 'simple/simple').toLowerCase(),
    d: tags.d.toLowerCase(),
    s: tags.s,
    h,
    bh: tags.bh,
    b: tags.b,
    rawHeader: rawHeaderValue
  }
}

/**
 * Splits raw RFC 5322 .eml text into header section and body section
 */
export function splitEmlMessage(rawEml: string): { headersText: string; bodyText: string } {
  const normalized = rawEml.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const match = normalized.match(/\n\n/)
  if (!match || match.index === undefined) {
    return { headersText: normalized, bodyText: '' }
  }
  const boundaryIndex = match.index
  const headersText = normalized.slice(0, boundaryIndex)
  const bodyText = normalized.slice(boundaryIndex + 2)
  return { headersText, bodyText }
}

/**
 * Unfolds and parses RFC 5322 headers preserving multiple occurrences and casing
 */
export function parseEmlHeaderList(headersText: string): Array<{ name: string; value: string; raw: string }> {
  const lines = headersText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')
  const list: Array<{ name: string; value: string; raw: string }> = []
  let current: { name: string; value: string; rawLines: string[] } | null = null

  for (const line of lines) {
    if (/^[A-Za-z0-9_-]+:/.test(line)) {
      if (current) {
        list.push({
          name: current.name,
          value: current.value.trim(),
          raw: current.rawLines.join('\r\n')
        })
      }
      const colonIdx = line.indexOf(':')
      const name = line.slice(0, colonIdx).trim()
      const value = line.slice(colonIdx + 1)
      current = {
        name,
        value,
        rawLines: [line]
      }
    } else if (/^[ \t]+/.test(line) && current) {
      current.value += line
      current.rawLines.push(line)
    }
  }

  if (current) {
    list.push({
      name: current.name,
      value: current.value.trim(),
      raw: current.rawLines.join('\r\n')
    })
  }

  return list
}

/**
 * RFC 6376 §3.4.4 Relaxed Body Canonicalization
 */
export function canonicalizeBodyRelaxed(body: string): string {
  // 1. Normalize line endings to LF
  const normalized = body.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const lines = normalized.split('\n')

  // 2. Reduce all sequences of WSP within a line to a single SP, and remove all trailing WSP
  const processed = lines.map(line => line.replace(/[ \t]+/g, ' ').replace(/[ \t]+$/, ''))

  // 3. Remove all empty lines at the end of the message body
  while (processed.length > 0 && processed[processed.length - 1] === '') {
    processed.pop()
  }

  // 4. Return CRLF-terminated lines. If empty body, return empty string.
  return processed.length > 0 ? processed.join('\r\n') + '\r\n' : ''
}

/**
 * RFC 6376 §3.4.3 Simple Body Canonicalization.
 * An empty body canonicalizes to a single CRLF (not the empty string) — hashing
 * '' here would produce a false body-hash mismatch on legitimately empty bodies.
 */
export function canonicalizeBodySimple(body: string): string {
  const normalized = body.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const lines = normalized.split('\n')
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop()
  }
  if (lines.length === 0) return '\r\n'
  return lines.join('\r\n') + '\r\n'
}

/**
 * RFC 6376 §3.4.2 Relaxed Header Canonicalization
 */
export function canonicalizeHeaderRelaxed(name: string, value: string): string {
  const cleanName = name.trim().toLowerCase()
  // Unfold and compress sequences of WSP to single space
  const cleanVal = value
    .replace(/\r\n/g, '')
    .replace(/\n/g, '')
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim()
  return `${cleanName}:${cleanVal}`
}

/**
 * Computes SHA-256 base64 digest using browser WebCrypto.
 * Input is treated as UTF-8 text (TextEncoder) — .eml bodies, not arbitrary
 * octet streams.
 */
export async function computeSha256Base64(text: string): Promise<string> {
  const encoder = new TextEncoder()
  const data = encoder.encode(text)
  const hashBuffer = await crypto.subtle.digest('SHA-256', data)
  const bytes = new Uint8Array(hashBuffer)
  let binary = ''
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]!)
  }
  return btoa(binary)
}

/**
 * Fetches DKIM public key TXT record using DNS-over-HTTPS (DoH)
 * Supports Cloudflare with fallback to Google Public DNS
 */
export async function fetchDkimDnsRecord(selector: string, domain: string): Promise<DkimDnsRecord> {
  const queryName = `${selector}._domainkey.${domain}`
  // Distinguish "resolver answered and the key is not there" (absence) from
  // "we could not reach any resolver" (unknown). Only the former is evidence.
  let resolverResponded = false

  // Try Cloudflare DoH first
  try {
    const cfUrl = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(queryName)}&type=TXT`
    const res = await fetch(cfUrl, {
      headers: { accept: 'application/dns-json' },
      signal: AbortSignal.timeout(6000)
    })
    if (res.ok) {
      resolverResponded = true
      const data = await res.json()
      if (data.Answer && Array.isArray(data.Answer) && data.Answer.length > 0) {
        for (const ans of data.Answer) {
          if (ans.data) {
            const parsed = extractPublicKeyFromTxt(ans.data)
            if (parsed) {
              return {
                selector,
                domain,
                queryName,
                txtData: ans.data,
                publicKeyDerB64: parsed.publicKeyDerB64,
                keyType: parsed.keyType,
                source: 'cloudflare'
              }
            }
          }
        }
      }
    }
  } catch (cfErr) {
    console.warn('Cloudflare DoH query failed, trying Google DoH fallback:', cfErr)
  }

  // Fallback to Google DoH
  try {
    const googleUrl = `https://dns.google/resolve?name=${encodeURIComponent(queryName)}&type=TXT`
    const res = await fetch(googleUrl, {
      signal: AbortSignal.timeout(6000)
    })
    if (res.ok) {
      resolverResponded = true
      const data = await res.json()
      if (data.Answer && Array.isArray(data.Answer) && data.Answer.length > 0) {
        for (const ans of data.Answer) {
          if (ans.data) {
            const parsed = extractPublicKeyFromTxt(ans.data)
            if (parsed) {
              return {
                selector,
                domain,
                queryName,
                txtData: ans.data,
                publicKeyDerB64: parsed.publicKeyDerB64,
                keyType: parsed.keyType,
                source: 'google'
              }
            }
          }
        }
      }
    }
  } catch (gErr) {
    console.warn('Google DoH fallback query failed:', gErr)
  }

  const absentErr: any = new Error(
    resolverResponded
      ? `DNS key absent: ${queryName} resolved but contains no valid public key.`
      : `DNS lookup failed: no resolver could be reached for ${queryName}. Key presence is UNKNOWN, not absent.`
  )
  absentErr.cause = resolverResponded ? 'key_absent' : 'lookup_failed'
  throw absentErr
}

/**
 * Fetches DMARC TXT record for a domain using DNS-over-HTTPS (DoH)
 * Queries _dmarc.{domain} per RFC 7489
 */
export async function fetchDmarcRecord(domain: string): Promise<DmarcRecordResult> {
  const cleanDomain = domain.toLowerCase().trim().replace(/^@/, '')
  const queryName = `_dmarc.${cleanDomain}`

  const parseDmarcTxt = (txtRaw: string, source: 'cloudflare' | 'google'): DmarcRecordResult | null => {
    const unquoted = txtRaw.replace(/"\s*"/g, '').replace(/^"|"$/g, '').trim()
    if (!unquoted.toLowerCase().includes('v=dmarc1')) return null

    let policy: DmarcRecordResult['policy'] = 'unknown'
    const pMatch = unquoted.match(/\bp\s*=\s*([a-zA-Z]+)/i)
    if (pMatch) {
      const pVal = pMatch[1]!.toLowerCase()
      if (['none', 'quarantine', 'reject'].includes(pVal)) {
        policy = pVal as any
      }
    }

    let pct: number | undefined
    const pctMatch = unquoted.match(/\bpct\s*=\s*(\d+)/i)
    if (pctMatch) pct = parseInt(pctMatch[1]!, 10)

    let subdomainPolicy: string | undefined
    const spMatch = unquoted.match(/\bsp\s*=\s*([a-zA-Z]+)/i)
    if (spMatch) subdomainPolicy = spMatch[1]!.toLowerCase()

    return {
      domain: cleanDomain,
      queryName,
      txtData: unquoted,
      policy,
      pct,
      subdomainPolicy,
      source,
      status: 'FOUND'
    }
  }

  // 1. Try Cloudflare DoH
  try {
    const cfUrl = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(queryName)}&type=TXT`
    const res = await fetch(cfUrl, {
      headers: { accept: 'application/dns-json' },
      signal: AbortSignal.timeout(5000)
    })
    if (res.ok) {
      const data = await res.json()
      if (Array.isArray(data.Answer) && data.Answer.length > 0) {
        for (const ans of data.Answer) {
          if (ans.data) {
            const parsed = parseDmarcTxt(ans.data, 'cloudflare')
            if (parsed) return parsed
          }
        }
      }
      return { domain: cleanDomain, queryName, status: 'NOT_FOUND' }
    }
  } catch {
    // fallback to Google DoH
  }

  // 2. Try Google DoH
  try {
    const gUrl = `https://dns.google/resolve?name=${encodeURIComponent(queryName)}&type=TXT`
    const res = await fetch(gUrl, { signal: AbortSignal.timeout(5000) })
    if (res.ok) {
      const data = await res.json()
      if (Array.isArray(data.Answer) && data.Answer.length > 0) {
        for (const ans of data.Answer) {
          if (ans.data) {
            const parsed = parseDmarcTxt(ans.data, 'google')
            if (parsed) return parsed
          }
        }
      }
      return { domain: cleanDomain, queryName, status: 'NOT_FOUND' }
    }
  } catch {
    // Both failed
  }

  return { domain: cleanDomain, queryName, status: 'LOOKUP_FAILED' }
}

/**
 * Checks RFC 7489 alignment between RFC 5322 From: domain and DKIM d= domain
 */
export function evaluateDkimAlignment(fromDomain?: string, dkimDomain?: string): DkimVerificationResult['dmarcAlignment'] {
  if (!fromDomain) return 'NO_FROM_DOMAIN'
  if (!dkimDomain) return 'MISALIGNED'

  const fd = fromDomain.toLowerCase().trim()
  const dd = dkimDomain.toLowerCase().trim()

  if (fd === dd) return 'STRICT_MATCH'

  // Relaxed alignment check (e.g. sub.example.com vs example.com)
  const fdParts = fd.split('.')
  const ddParts = dd.split('.')
  const fdOrg = fdParts.slice(-2).join('.')
  const ddOrg = ddParts.slice(-2).join('.')

  if (fdOrg && fdOrg === ddOrg) return 'ORGANIZATIONAL_MATCH'

  return 'MISALIGNED'
}

/**
 * Extracts RSA SPKI base64 key from raw TXT record string
 */
export function extractPublicKeyFromTxt(txtRaw: string): { publicKeyDerB64: string; keyType: string } | null {
  // TXT data may be enclosed in multiple strings: "v=DKIM1..." "p=..."
  const unquoted = txtRaw.replace(/"\s*"/g, '').replace(/^"|"$/g, '').trim()
  
  const pMatch = unquoted.match(/p=([^;]+)/)
  if (!pMatch) return null

  const cleanB64 = pMatch[1]!.replace(/\s+/g, '')
  if (!cleanB64) return null

  let keyType = 'rsa'
  const kMatch = unquoted.match(/k=([^;]+)/)
  if (kMatch && kMatch[1]!.trim().toLowerCase() !== 'rsa') {
    keyType = kMatch[1]!.trim().toLowerCase()
  }

  return {
    publicKeyDerB64: cleanB64,
    keyType
  }
}

/**
 * Verifies DKIM Signature of a raw .eml file using WebCrypto API
 */
export async function verifyEmlDkim(
  rawEmlText: string,
  presetDnsKey?: { selector: string; domain: string; publicKeyDerB64: string }
): Promise<DkimVerificationResult> {
  const verifiedAt = new Date().toISOString()
  const { headersText, bodyText } = splitEmlMessage(rawEmlText)
  const headerList = parseEmlHeaderList(headersText)

  // Find DKIM-Signature header
  const dkimEntry = headerList.find(h => h.name.toLowerCase() === 'dkim-signature')
  if (!dkimEntry) {
    return {
      status: 'NO_SIGNATURE',
      isCryptographicallyValid: false,
      errorDetail: 'No DKIM-Signature header found in message.',
      verifiedAt
    }
  }

  const dkim = parseDkimHeader(dkimEntry.value)
  if (!dkim) {
    return {
      status: 'MALFORMED_HEADER',
      isCryptographicallyValid: false,
      errorDetail: 'DKIM-Signature header is malformed for this verifier: v=1, a=, d=, s=, h= (must include from), bh= and b= are all required; duplicate tags are rejected; an h= list without from cannot authenticate the sender.',
      verifiedAt
    }
  }

  // l= (body length) would make the body hash cover only a prefix — reject it
  // rather than reporting a false body mismatch.
  if (/(?:^|;)\s*l\s*=/i.test(dkimEntry.value)) {
    return {
      status: 'MALFORMED_HEADER',
      isCryptographicallyValid: false,
      signingDomain: dkim.d,
      selector: dkim.s,
      errorDetail: 'DKIM-Signature carries an l= (body length) tag. This verifier does not support partial-body hashes and refuses to report a verdict rather than produce a false body-hash mismatch.',
      verifiedAt
    }
  }

  // Check algorithm support
  if (dkim.a !== 'rsa-sha256') {
    return {
      status: 'UNSUPPORTED_ALGORITHM',
      isCryptographicallyValid: false,
      signingDomain: dkim.d,
      selector: dkim.s,
      algorithm: dkim.a,
      errorDetail: `Algorithm ${dkim.a} is outside this verifier's scope. No verdict is issued.`,
      verifiedAt
    }
  }

  const [headerCanonType, bodyCanonType] = dkim.c.split('/')
  const canonHeader = headerCanonType || 'simple'
  const canonBody = bodyCanonType || 'simple'

  // Only relaxed header canonicalization is implemented faithfully (simple
  // header canon needs raw whitespace/folding, which this parser unfolds).
  // Reject honestly instead of reconstructing lossily and risking false results.
  if (canonHeader !== 'relaxed' || (canonBody !== 'relaxed' && canonBody !== 'simple')) {
    return {
      status: 'UNSUPPORTED_CANONIZATION',
      isCryptographicallyValid: false,
      signingDomain: dkim.d,
      selector: dkim.s,
      algorithm: dkim.a,
      canonicalization: dkim.c,
      errorDetail: `Canonicalization "${dkim.c}" is outside this verifier's scope (relaxed header canon required; body canon must be relaxed or simple). No verdict is issued.`,
      verifiedAt
    }
  }

  // Step 1: Canonicalize and verify body hash
  const canonicalBody = canonBody === 'relaxed'
    ? canonicalizeBodyRelaxed(bodyText)
    : canonicalizeBodySimple(bodyText)

  // bh= is mandatory per RFC 6376 §3.5 when a body hash exists — an absent or
  // unparseable one cannot be treated as a mismatch (a mismatch is a proven,
  // computed inequality). Treat absence as unknown integrity, not tampering.
  const hasUsableBodyHash = Boolean(dkim.bh) && /^[A-Za-z0-9+/]+={0,2}$/.test(dkim.bh)
  const computedBodyHash = await computeSha256Base64(canonicalBody)
  const expectedBodyHash = dkim.bh.replace(/\s+/g, '')
  const bodyHashMatches = hasUsableBodyHash ? computedBodyHash === expectedBodyHash : undefined

  if (!hasUsableBodyHash) {
    return {
      status: 'MALFORMED_HEADER',
      isCryptographicallyValid: false,
      signingDomain: dkim.d,
      selector: dkim.s,
      algorithm: dkim.a,
      canonicalization: dkim.c,
      computedBodyHash,
      expectedBodyHash,
      bodyHashMatches: undefined,
      signedHeadersList: dkim.h,
      signedHeadersCount: dkim.h.length,
      errorDetail: 'Header carries no parseable bh= body hash. Body integrity cannot be evaluated in either direction — neither tampered nor confirmed untampered.',
      verifiedAt
    }
  }

  if (bodyHashMatches === false) {
    return {
      status: 'BODY_HASH_MISMATCH',
      isCryptographicallyValid: false,
      signingDomain: dkim.d,
      selector: dkim.s,
      algorithm: dkim.a,
      canonicalization: dkim.c,
      computedBodyHash,
      expectedBodyHash,
      bodyHashMatches: false,
      signedHeadersList: dkim.h,
      signedHeadersCount: dkim.h.length,
      errorDetail: 'Body hash differs from bh=: the computed SHA-256 of this copy\'s body does not equal the hash the signature covers. This states a difference only — who or what caused it is not established by this check.',
      verifiedAt
    }
  }

  // Step 2: Retrieve DNS public key
  let dnsRecord: DkimDnsRecord
  if (
    presetDnsKey &&
    presetDnsKey.domain.toLowerCase() === dkim.d.toLowerCase() &&
    presetDnsKey.selector.toLowerCase() === dkim.s.toLowerCase()
  ) {
    dnsRecord = {
      selector: dkim.s,
      domain: dkim.d,
      queryName: `${dkim.s}._domainkey.${dkim.d}`,
      txtData: `v=DKIM1; k=rsa; p=${presetDnsKey.publicKeyDerB64}`,
      publicKeyDerB64: presetDnsKey.publicKeyDerB64,
      keyType: 'rsa',
      source: 'mock-preset'
    }
  } else {
    try {
      dnsRecord = await fetchDkimDnsRecord(dkim.s, dkim.d)
    } catch (dnsErr: any) {
      const lookupFailed = dnsErr?.cause === 'lookup_failed'
      return {
        status: lookupFailed ? 'DNS_LOOKUP_UNKNOWN' : 'DNS_KEY_NOT_FOUND',
        isCryptographicallyValid: false,
        signingDomain: dkim.d,
        selector: dkim.s,
        algorithm: dkim.a,
        canonicalization: dkim.c,
        computedBodyHash,
        expectedBodyHash,
        bodyHashMatches: true,
        signedHeadersList: dkim.h,
        signedHeadersCount: dkim.h.length,
        errorDetail: dnsErr?.message || `Could not retrieve a public key for ${dkim.s}._domainkey.${dkim.d}`,
        verifiedAt
      }
    }
  }

  // Step 3: Canonicalize signed headers
  let headersToSignString = ''

  // RFC 6376 §5.4: Headers must be selected from the bottom up if there are duplicates
  const headerMap: Record<string, Array<{ name: string; value: string }>> = {}
  for (const h of headerList) {
    const k = h.name.toLowerCase()
    if (!headerMap[k]) headerMap[k] = []
    headerMap[k].push({ name: h.name, value: h.value })
  }

  for (const fieldName of dkim.h) {
    const instances = headerMap[fieldName.toLowerCase()]
    if (instances && instances.length > 0) {
      const popped = instances.pop()!
      if (canonHeader === 'relaxed') {
        headersToSignString += canonicalizeHeaderRelaxed(popped.name, popped.value) + '\r\n'
      } else {
        headersToSignString += `${popped.name}:${popped.value}\r\n`
      }
    }
  }

  // Add the DKIM-Signature header itself with signature value (b=) stripped out
  // RFC 6376 §5.4.2
  const dkimWithoutBValue = dkimEntry.value.replace(/b\s*=[^;]+/i, 'b=')
  if (canonHeader === 'relaxed') {
    headersToSignString += canonicalizeHeaderRelaxed('dkim-signature', dkimWithoutBValue)
  } else {
    headersToSignString += `DKIM-Signature:${dkimWithoutBValue}`
  }

  // Step 4: Import public key and verify signature with WebCrypto
  try {
    const binaryDer = atob(dnsRecord.publicKeyDerB64)
    const derBytes = new Uint8Array(binaryDer.length)
    for (let i = 0; i < binaryDer.length; i++) {
      derBytes[i] = binaryDer.charCodeAt(i)
    }

    const cryptoKey = await crypto.subtle.importKey(
      'spki',
      derBytes,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    )

    const rawSigBinary = atob(dkim.b.replace(/\s+/g, ''))
    const sigBytes = new Uint8Array(rawSigBinary.length)
    for (let i = 0; i < rawSigBinary.length; i++) {
      sigBytes[i] = rawSigBinary.charCodeAt(i)
    }

    const encoder = new TextEncoder()
    const dataToVerify = encoder.encode(headersToSignString)

    const isSigValid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      cryptoKey,
      sigBytes,
      dataToVerify
    )

    if (isSigValid) {
      return {
        status: 'VALID',
        isCryptographicallyValid: true,
        signingDomain: dkim.d,
        selector: dkim.s,
        algorithm: dkim.a,
        canonicalization: dkim.c,
        computedBodyHash,
        expectedBodyHash,
        bodyHashMatches: true,
        dnsRecord,
        signedHeadersList: dkim.h,
        signedHeadersCount: dkim.h.length,
        verifiedAt
      }
    } else {
      return {
        status: 'SIGNATURE_INVALID',
        isCryptographicallyValid: false,
        signingDomain: dkim.d,
        selector: dkim.s,
        algorithm: dkim.a,
        canonicalization: dkim.c,
        computedBodyHash,
        expectedBodyHash,
        bodyHashMatches: true,
        dnsRecord,
        signedHeadersList: dkim.h,
        signedHeadersCount: dkim.h.length,
        errorDetail: 'RSASSA-PKCS1-v1_5 signature mathematical verification failed against DNS public key.',
        verifiedAt
      }
    }
  } catch (cryptoErr: any) {
    return {
      status: 'SIGNATURE_INVALID',
      isCryptographicallyValid: false,
      signingDomain: dkim.d,
      selector: dkim.s,
      algorithm: dkim.a,
      canonicalization: dkim.c,
      computedBodyHash,
      expectedBodyHash,
      bodyHashMatches: true,
      dnsRecord,
      signedHeadersList: dkim.h,
      signedHeadersCount: dkim.h.length,
      errorDetail: cryptoErr?.message || 'WebCrypto verification threw an error.',
      verifiedAt
    }
  }
}
