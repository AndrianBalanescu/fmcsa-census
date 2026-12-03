/**
 * useEmlAudit.ts — Open Technical Docket .eml Header Parser & Technical Audit Dossier Generator
 *
 * Combines deterministic RFC 5322 header parsing with RFC 6376 WebCrypto DKIM verification
 * to produce machine-checkable channel-correspondence records. This dossier records
 * observable technical facts about a communication channel (A4 layer 1 + RFC 6376
 * integrity). Admissibility as evidence is decided by a court, not by a generator:
 * this output is input to a legal process, never a certificate of admissibility.
 */

import type { DkimVerificationResult } from '~/composables/useDkimVerify'

export interface ParsedEmlHeaders {
  fromRaw: string
  fromEmail: string
  fromDomain: string
  replyTo?: string
  returnPath?: string
  subject: string
  /** Sender-supplied Date header, verbatim. Undefined when absent — never fabricated. */
  date?: string
  messageId?: string
  originatingIp?: string
  dkimDomain?: string
  dkimSelector?: string
  dkimResult?: 'pass' | 'fail' | 'none'
  hasDkimSignatureBlock?: boolean
  hasBodyHash?: boolean
  spfResult?: 'pass' | 'fail' | 'neutral' | 'none'
  dmarcResult?: 'pass' | 'fail' | 'none'
  rawHeaders: Record<string, string>
}

export interface EmlHeaderAuditReport {
  isMismatchDetected: boolean
  /** Always false. No header observation can infer impersonation: a different
   * domain or mailbox may be a third-party delegate, a provider, or a new
   * legitimate address. Correspondence failure and mismatch are channel facts;
   * attributing them to a person is out of scope (A4). Retained only for
   * interface compatibility — consumers must not branch on it. */
  isImpersonationDetected: boolean
  correspondenceState: 'DOMAIN_MISMATCH' | 'MAILBOX_MISMATCH' | 'EXACT_RECORD_MATCH' | 'NOT_ON_FILE'
  verdictState: 'DOMAIN_MISMATCH' | 'MAILBOX_MISMATCH' | 'EXACT_RECORD_MATCH' | 'NOT_ON_FILE'
  /** How the official/comparison email was obtained — 'federal_record' means it
   * was pulled from the census lookup; any manual entry is 'operator_input' and
   * the dossier labels the comparison as unanchored. */
  officialEmailSource: 'federal_record' | 'operator_input' | 'none'
  /** Provenance of the DNS key used for the DKIM check (DoH resolver or manual paste). */
  dkimKeySource?: string
  claimedUsdot?: number
  officialEmail?: string
  officialDomain?: string
  senderEmail: string
  senderDomain: string
  findings: string[]
  dossierMarkdown: string
  dkimVerification?: DkimVerificationResult
}

// Backward-compatibility alias
export type EmlExonerationReport = EmlHeaderAuditReport

/**
 * Extracts header key-values from raw RFC 5322 .eml text
 */
export function parseRawEmlText(emlText: string): ParsedEmlHeaders {
  const lines = emlText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')
  const headers: Record<string, string> = {}
  let currentKey = ''
  let currentValue = ''
  let inBody = false

  for (const line of lines) {
    if (inBody) break
    if (line.trim() === '') {
      if (currentKey) headers[currentKey.toLowerCase()] = currentValue.trim()
      inBody = true
      break
    }

    if (/^[A-Za-z0-9_-]+:/.test(line)) {
      if (currentKey) {
        headers[currentKey.toLowerCase()] = currentValue.trim()
      }
      const colonIdx = line.indexOf(':')
      currentKey = line.substring(0, colonIdx).trim()
      currentValue = line.substring(colonIdx + 1).trim()
    } else if (/^\s+/.test(line) && currentKey) {
      currentValue += ' ' + line.trim()
    }
  }
  if (currentKey && !headers[currentKey.toLowerCase()]) {
    headers[currentKey.toLowerCase()] = currentValue.trim()
  }

  const fromRaw = headers['from'] || ''
  const emailMatch = fromRaw.match(/<([^>]+)>/) || fromRaw.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/)
  const fromEmail = emailMatch ? emailMatch[1]!.toLowerCase().trim() : ''
  const fromDomain = fromEmail.includes('@') ? fromEmail.slice(fromEmail.indexOf('@') + 1) : ''

  // DKIM Extraction
  const dkimHeader = headers['dkim-signature'] || ''
  const dkimDomainMatch = dkimHeader.match(/d=([a-zA-Z0-9.-]+)/i)
  const dkimSelectorMatch = dkimHeader.match(/s=([a-zA-Z0-9._-]+)/i)
  const dkimDomain = dkimDomainMatch ? dkimDomainMatch[1]!.toLowerCase() : undefined
  const dkimSelector = dkimSelectorMatch ? dkimSelectorMatch[1]! : undefined
  const hasDkimSignatureBlock = /b=[a-zA-Z0-9+/=]+/i.test(dkimHeader)
  const hasBodyHash = /bh=[a-zA-Z0-9+/=]+/i.test(dkimHeader)

  // Authentication-Results Extraction (advisory hop data only, not judicial proof)
  const authResults = headers['authentication-results'] || ''
  let dkimResult: 'pass' | 'fail' | 'none' = 'none'
  if (/dkim=pass/i.test(authResults)) dkimResult = 'pass'
  else if (/dkim=fail/i.test(authResults)) dkimResult = 'fail'

  let spfResult: 'pass' | 'fail' | 'neutral' | 'none' = 'none'
  if (/spf=pass/i.test(authResults)) spfResult = 'pass'
  else if (/spf=fail/i.test(authResults)) spfResult = 'fail'
  else if (/spf=neutral/i.test(authResults)) spfResult = 'neutral'

  let dmarcResult: 'pass' | 'fail' | 'none' = 'none'
  if (/dmarc=pass/i.test(authResults)) dmarcResult = 'pass'
  else if (/dmarc=fail/i.test(authResults)) dmarcResult = 'fail'

  // Extract originating IP from Received headers
  const received = headers['received'] || ''
  const ipMatch = received.match(/\[(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})\]/)
  const originatingIp = ipMatch ? ipMatch[1] : undefined

  return {
    fromRaw,
    fromEmail,
    fromDomain,
    replyTo: headers['reply-to'],
    returnPath: headers['return-path'],
    subject: headers['subject'] || '(No Subject)',
    // Sender-supplied and untrusted. Never fabricate a timestamp when the header
    // is absent — an invented Date would put words in the sender's mouth.
    date: headers['date'],
    messageId: headers['message-id'],
    originatingIp,
    dkimDomain,
    dkimSelector,
    dkimResult,
    hasDkimSignatureBlock,
    hasBodyHash,
    spfResult,
    dmarcResult,
    rawHeaders: headers
  }
}

/**
 * Generates an Open Technical Docket Header Discrepancy Evidence Report
 */
export function generateHeaderAuditReport(
  parsed: ParsedEmlHeaders,
  claimedUsdot: number,
  officialFederalEmail?: string,
  dkimVerification?: DkimVerificationResult,
  officialEmailSourceOverride?: EmlHeaderAuditReport['officialEmailSource']
): EmlHeaderAuditReport {
  const officialEmailClean = (officialFederalEmail || '').toLowerCase().trim()
  const officialDomain = officialEmailClean.includes('@') ? officialEmailClean.split('@')[1] : ''
  const senderDomain = parsed.fromDomain

  const findings: string[] = []
  let isMismatch = false
  let correspondenceState: EmlHeaderAuditReport['correspondenceState'] = 'NOT_ON_FILE'
  const hasOfficialEmail = Boolean(officialEmailClean)
  // Provenance of the comparison address: 'federal_record' only when the caller
  // states it came from the census lookup; anything else is operator input and
  // the dossier must label the comparison as unanchored.
  const officialEmailSource: EmlHeaderAuditReport['officialEmailSource'] = officialEmailSourceOverride ?? (hasOfficialEmail ? 'operator_input' : 'none')

  if (!officialEmailClean) {
    correspondenceState = 'NOT_ON_FILE'
    findings.push(officialEmailSource === 'federal_record'
      ? 'The federal census snapshot for this USDOT publishes no email address (NOT_ON_FILE). No comparison was possible; the absence is a government data void, not evidence about the sender or the carrier. Call the official number on file.'
      : officialEmailSource === 'operator_input'
        ? 'No comparison address was supplied for this run (operator input empty). Nothing was compared; no conclusion about the sender or the carrier follows from this absence.'
        : 'No comparison address is available in this run (not loaded from the census, or none published). Nothing was compared; this is an absence of data, not evidence about anyone.')
  } else if (parsed.fromEmail === officialEmailClean) {
    correspondenceState = 'EXACT_RECORD_MATCH'
    findings.push(`Correspondence (A4 layer 1): sender email string equals the comparison address (source: ${officialEmailSource === 'federal_record' ? 'federal census az4n-8mr2' : 'operator input — NOT verified against the census in this run'}). This proves the address strings match — it does NOT prove who currently controls the mailbox, who authored this message, or that they are authorized for any specific load (A4 layers 2–4).`)
  } else if (senderDomain !== officialDomain) {
    isMismatch = true
    correspondenceState = 'DOMAIN_MISMATCH'
    findings.push(`THIRD-PARTY DOMAIN (address not on file): Message sender domain "${senderDomain}" differs from the domain of the comparison address ("${officialDomain}", source: ${officialEmailSource === 'federal_record' ? 'federal census az4n-8mr2' : 'operator input — NOT verified against the census'}). The sender address does not correspond to the comparison address; from headers alone this does not distinguish an impostor from an unlisted second mailbox or a legitimate delegate.`)
  } else {
    isMismatch = true
    correspondenceState = 'MAILBOX_MISMATCH'
    findings.push(`MAILBOX MISMATCH (SAME DOMAIN): Domain matches ("${officialDomain}"), but the specific mailbox ("${parsed.fromEmail}") is not the comparison address ("${officialEmailClean}", source: ${officialEmailSource === 'federal_record' ? 'federal census az4n-8mr2' : 'operator input — NOT verified against the census'}). Correspondence for this sender string fails specifically at the mailbox level. It may be the carrier's secondary mailbox or an impersonator using the right domain — from headers alone the two are indistinguishable. Treat as unverified and call the official number.`)
  }

  // Cryptographic DKIM Evaluation findings
  if (dkimVerification) {
    if (dkimVerification.status === 'VALID') {
      if (dkimVerification.signingDomain === officialDomain) {
        findings.push(`DKIM VALID FOR REGISTERED DOMAIN: Valid RFC 6376 signature verified against the DNS public key for "${officialDomain}" (SHA-256 body hash matches). This proves the message was transmitted by equipment authorized to sign for that domain, at signing time. It does NOT prove the human author: a message signed by the official infrastructure of a compromised or app-password-shared mailbox (BEC, A50) passes DKIM completely.`)
      } else {
        findings.push(`DKIM SIGNING DOMAIN IS THIRD-PARTY: Valid RFC 6376 signature verified for domain "${dkimVerification.signingDomain}". Evidence: the signing infrastructure belongs to "${dkimVerification.signingDomain}" — a domain distinct from the one the carrier published on the federal record. Message integrity within that domain's signing setup is confirmed; the channel-correspondence failure stands on its own below.`)
      }
    } else if (dkimVerification.status === 'BODY_HASH_MISMATCH') {
      findings.push('BODY HASH MISMATCH: The computed SHA-256 of the canonicalized body differs from the header bh= value. This is cryptographic evidence that the body text does not match the body covered by the signature. Attribution (who altered it, when) is not established by this result.')
    } else if (dkimVerification.status === 'SIGNATURE_INVALID') {
      findings.push('SIGNATURE CHECK FAILED: The RSASSA-PKCS1-v1_5 signature did not verify against the DNS public key for this selector/domain. This result alone does not establish forgery — key rotation, canonicalization defects, or relay modification can produce the same observable; it does establish that this copy of the message carries no verifiable signature.')
    } else if (dkimVerification.status === 'DNS_KEY_NOT_FOUND') {
      findings.push(`DNS PUBLIC KEY ABSENT: The resolver answered and published no valid public key at ${dkimVerification.selector}._domainkey.${dkimVerification.signingDomain}. Unable to execute cryptographic verification.`)
    } else if (dkimVerification.status === 'DNS_LOOKUP_UNKNOWN') {
      findings.push(`DNS LOOKUP INCONCLUSIVE: Could not reach a resolver for ${dkimVerification.selector}._domainkey.${dkimVerification.signingDomain}. Key presence is UNKNOWN — this is neither absence nor presence of a signature key.`)
    } else if (dkimVerification.status === 'UNSUPPORTED_CANONIZATION') {
      findings.push(`UNSUPPORTED CANONIZATION: The signature uses canonicalization "${dkimVerification.canonicalization || 'unknown'}", which is outside this verifier's scope. No verdict is issued rather than a guessed one.`)
    }
  }

  const dossierTimestamp = new Date().toISOString()
  const bhIntegrity = dkimVerification
    ? (dkimVerification.bodyHashMatches === true
        ? 'MATCH (body identical to the body covered by the signature; message integrity confirmed only where the signature itself also verified)'
        : dkimVerification.bodyHashMatches === false
          ? 'MISMATCH (computed body hash differs from bh=; who or what changed the body is not established by this check alone)'
          : 'NOT EVALUABLE (no parseable bh= — unknown, not tampered)')
    : null
  const dkimSummary = dkimVerification
    ? `- **DKIM Cryptographic Status:** \`${dkimVerification.status}\` (Valid: ${dkimVerification.isCryptographicallyValid ? 'YES' : 'NO'})\n- **Signing Domain (d=):** \`${dkimVerification.signingDomain || 'None'}\` (Selector: \`${dkimVerification.selector || 'None'}\`)\n- **Body Hash Integrity (bh=):** ${bhIntegrity}`
    : `- **DKIM Static Header Presence:** ${parsed.hasDkimSignatureBlock ? 'Signature present' : 'None'}`

  const dkimDnsKeySource = dkimVerification?.dnsRecord?.source
  const dkimSourceSummary = dkimDnsKeySource === 'mock-preset'
    ? '- **DKIM Public Key Provenance:** MANUAL OVERRIDE — the operator pasted a public key into this tool. No DNS lookup was performed and domain ownership of this key was NOT established; this is a self-supplied check, not an independent one.'
    : dkimDnsKeySource
      ? `- **DKIM Public Key Provenance:** Resolved over DNS-over-HTTPS (${dkimDnsKeySource === 'cloudflare' ? 'Cloudflare' : 'Google'} public resolver).`
      : parsed.hasDkimSignatureBlock
        ? '- **DKIM Public Key Provenance:** Not resolved (verification did not reach a key lookup).'
        : ''

  const dossierMarkdown = `# Open Technical Docket — Channel Correspondence Audit Dossier
**Docket ID:** OTT-EVIDENCE-${claimedUsdot}-${Date.now().toString(36).toUpperCase()}  
**Generated:** ${dossierTimestamp} UTC  
**Standard applied:** RFC 5322 / RFC 6376 technical comparison. Evidentiary weight and admissibility (e.g. under FRE 902) are matters for counsel and the court — this document records reproducible observations, it does not certify admissibility.

---

## 1. Factual Technical Finding
- **Claimed Entity:** USDOT #${claimedUsdot}
- **Official Email Used for Comparison, source: ${officialEmailSource}:** \`${officialEmailClean || 'NOT_ON_FILE'}\`${officialEmailSource === 'operator_input' ? ' (typed into this tool by the operator; it was NOT re-verified against the census in this run — confirm it against az4n-8mr2 before relying on this comparison)' : ''}
- **Actual Message Sender:** \`${parsed.fromEmail}\`
- **Header Correspondence State:** **${correspondenceState}**
- **Technical Observation:** ${!hasOfficialEmail ? (officialEmailSource === 'federal_record' ? 'The federal census snapshot publishes NO email address for this USDOT. No correspondence comparison was possible; absence of the federal field is not evidence about this sender or the carrier. Verify by phone on a number you looked up yourself.' : 'No comparison address is available in this run (not loaded from the census, or the record publishes none). No correspondence comparison was possible; this is an absence of data, not evidence about the sender or the carrier.') : correspondenceState === 'DOMAIN_MISMATCH' ? `Sender domain "${senderDomain}" does NOT match the domain of the comparison address on file ("${officialDomain}").` : correspondenceState === 'MAILBOX_MISMATCH' ? `Domain matches ("${officialDomain}"), but the sender mailbox ("${parsed.fromEmail}") differs from the official address on file. Mailbox-level correspondence for this sender is unverified — secondary mailbox or impersonator are indistinguishable from headers alone.` : 'Sender address string equals the comparison address on file.'}

---

## 2. Cryptographic & Technical Header Audit (RFC 5322 / RFC 6376)
- **Received chain, first recorded hop (not conclusively the origin host):** \`${parsed.originatingIp || 'No IPv4 hop captured'}\`
- **Sender Domain:** \`${parsed.fromDomain}\`
- **Comparison Domain Used, source: ${officialEmailSource}:** \`${officialDomain || 'N/A (NOT_ON_FILE)'}\`
${dkimSummary}
${dkimSourceSummary}
- **Message Date Header (sender-controlled, untrusted):** \`${parsed.date || 'None'}\`
- **SPF Authentication (hop-by-hop, from the viewer's Authentication-Results header only):** \`${parsed.spfResult}\` (advisory relay metadata, not independently reverified here)
- **DMARC Authentication (hop):** \`${parsed.dmarcResult}\`
- **Message-ID (unverified, sender-supplied):** \`${parsed.messageId || 'None'}\`

> **Boundary of this audit (A4):** This dossier evaluates CORRESPONDENCE (layer 1) and message integrity (RFC 6376). It cannot answer CONTROL (who holds the mailbox now — see BEC / app-password persistence, webmail SLN15241), AUTHORITY (delegation for this load), or BINDING (this specific shipment). A domain/DKIM match therefore implies nothing about who wrote the message or their entitlement.

---

## 3. Discrepancy Findings
${findings.map((f, i) => `${i + 1}. ${f}`).join('\n')}

---

## 4. Statement of Observed Facts (input to counsel, not a legal opinion)
> *"The objective, reproducible header comparison in Section 1–3 shows [what the state shows: either domain non-correspondence with the comparison address recorded for this USDOT, mailbox-level non-correspondence on a matching domain, exact string correspondence of the sender address with the comparison address, or that no comparison address was available so no comparison was made]. Where the comparison address's provenance is 'operator_input', the comparison itself is unanchored until the operator confirms that address against the federal census. This observation is about the communication channel; it does not by itself adjudicate fraud, carrier participation, or authorization for any load."*

---

## 5. Chain of Custody Notes
- **Cryptographic Signature Status:** ${parsed.hasDkimSignatureBlock ? 'Cryptographic signature block (b=) present in header' : 'No direct cryptographic signature block detected'} (Body Hash: ${parsed.hasBodyHash ? 'Present (bh=)' : 'None'})
- **Custody requirements for any legal use:**
  1. The .eml must be exported directly from the receiving mail system with internal \`Received:\` headers intact; intermediate hops may otherwise be lost.
  2. Modifying the message body changes the computed body hash; treat any locally edited copy as unfit for comparison and re-export the original.
  3. Any use in defense of a carrier additionally needs the carrier's independent physical records for the relevant window (ELD/GPS positioning and signed POD) — none of which is contained in this file.

*Generated by TransparentDOT — We are not the noise. We are the receipts.*
`

  return {
    isMismatchDetected: isMismatch,
    // Never true: see field docs. A mismatch is a channel observation, not an
    // impersonation finding — even DOMAIN_MISMATCH can be a legitimate delegate.
    isImpersonationDetected: false,
    correspondenceState,
    verdictState: correspondenceState,
    officialEmailSource,
    dkimKeySource: dkimVerification?.dnsRecord?.source,
    claimedUsdot,
    officialEmail: officialEmailClean,
    officialDomain,
    senderEmail: parsed.fromEmail,
    senderDomain: parsed.fromDomain,
    findings,
    dossierMarkdown,
    dkimVerification
  }
}

// Backward-compatibility alias
export const generateExonerationReport = generateHeaderAuditReport
