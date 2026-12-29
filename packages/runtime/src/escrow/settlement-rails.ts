import { createHmac, timingSafeEqual } from 'node:crypto'
import type { EscrowSettlementReceipt } from '@dovo/protocol'
import { HttpError } from '../errors.js'
import { sha256 } from '../storage/runtime-records.js'

export interface SettlementRailOptions {
  stripeSecretKey?: string
  stripeApiBaseUrl?: string
  lndRestUrl?: string
  lndMacaroonHex?: string
  paymentRequest?: string
  debtorName?: string
  debtorIban?: string
  creditorName?: string
  creditorIban?: string
  fetchImpl?: typeof fetch
}

export interface SettlementRailExecutionResult {
  rail: EscrowSettlementReceipt['rail']
  mode: 'live' | 'ledger' | 'instruction'
  executed: boolean
  autoConfirm: boolean
  externalReference: string
  providerStatus: string
  sepaPain001Xml?: string
  instruction?: string
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/** Generate a standards-compliant ISO 20022 pain.001.001.03 SEPA Credit Transfer payload. */
export function buildSepaPain001Xml(
  receipt: EscrowSettlementReceipt,
  options?: Pick<
    SettlementRailOptions,
    'debtorName' | 'debtorIban' | 'creditorName' | 'creditorIban'
  >,
): string {
  const amount = (receipt.amountCents / 100).toFixed(2)
  const msgId = `DOVO-${receipt.id.replace(/[^A-Za-z0-9-]/g, '').slice(0, 28)}`
  const createdAt = receipt.createdAt.slice(0, 19)
  const execDate = receipt.createdAt.slice(0, 10)
  const debtorName = escapeXml(options?.debtorName?.trim() || 'Dovo Studio Client')
  const debtorIban = escapeXml(
    (options?.debtorIban?.trim() || 'NL00DOVO0000000001').replace(/\s+/g, ''),
  )
  const creditorName = escapeXml(options?.creditorName?.trim() || 'Dovo Studio Contractor')
  const creditorIban = escapeXml(
    (options?.creditorIban?.trim() || 'NL00DOVO0000000002').replace(/\s+/g, ''),
  )
  const invoiceRef = escapeXml(receipt.invoiceRef.slice(0, 120))
  const currency = escapeXml(receipt.currency)
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.03">',
    '  <CstmrCdtTrfInitn>',
    '    <GrpHdr>',
    `      <MsgId>${msgId}</MsgId>`,
    `      <CreDtTm>${createdAt}</CreDtTm>`,
    '      <NbOfTxs>1</NbOfTxs>',
    `      <CtrlSum>${amount}</CtrlSum>`,
    `      <InitgPty><Nm>${debtorName}</Nm></InitgPty>`,
    '    </GrpHdr>',
    '    <PmtInf>',
    `      <PmtInfId>${msgId}-PMT</PmtInfId>`,
    '      <PmtMtd>TRF</PmtMtd>',
    '      <NbOfTxs>1</NbOfTxs>',
    `      <CtrlSum>${amount}</CtrlSum>`,
    '      <PmtTpInf><SvcLvl><Cd>SEPA</Cd></SvcLvl></PmtTpInf>',
    `      <ReqdExctnDt>${execDate}</ReqdExctnDt>`,
    `      <Dbtr><Nm>${debtorName}</Nm></Dbtr>`,
    `      <DbtrAcct><Id><IBAN>${debtorIban}</IBAN></Id></DbtrAcct>`,
    '      <CdtTrfTxInf>',
    `        <PmtId><EndToEndId>${escapeXml(receipt.requestId.slice(0, 35))}</EndToEndId></PmtId>`,
    `        <Amt><InstdAmt Ccy="${currency}">${amount}</InstdAmt></Amt>`,
    `        <Cdtr><Nm>${creditorName}</Nm></Cdtr>`,
    `        <CdtrAcct><Id><IBAN>${creditorIban}</IBAN></Id></CdtrAcct>`,
    `        <RmtInf><Ustrd>${invoiceRef} (${escapeXml(receipt.proofHash.slice(0, 16))})</Ustrd></RmtInf>`,
    '      </CdtTrfTxInf>',
    '    </PmtInf>',
    '  </CstmrCdtTrfInitn>',
    '</Document>',
  ].join('\n')
}

/** Verify HMAC-SHA256 settlement webhook signatures (Stripe `t=...,v1=...` or `sha256=...`). */
export function verifySettlementWebhookSignature(
  rawBody: string,
  signatureHeader: string | undefined,
  secret: string,
): boolean {
  if (!signatureHeader || !secret) return false
  const trimmed = signatureHeader.trim()
  let expectedHex: string
  let providedHex: string
  if (trimmed.includes('v1=')) {
    const parts = Object.fromEntries(
      trimmed
        .split(',')
        .map((segment) => segment.split('='))
        .filter((pair) => pair.length === 2)
        .map(([k, v]) => [k.trim(), v.trim()]),
    )
    if (!parts.t || !parts.v1) return false
    expectedHex = createHmac('sha256', secret).update(`${parts.t}.${rawBody}`).digest('hex')
    providedHex = parts.v1
  } else {
    providedHex = trimmed.replace(/^sha256=/i, '')
    expectedHex = createHmac('sha256', secret).update(rawBody).digest('hex')
  }
  const a = Buffer.from(expectedHex, 'hex')
  const b = Buffer.from(providedHex, 'hex')
  if (a.length === 0 || a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

/** Execute a prepared conserved-escrow settlement over its configured rail (plain HTTP/HTTPS supported). */
export async function executeSettlementRail(
  receipt: EscrowSettlementReceipt,
  options?: SettlementRailOptions,
): Promise<SettlementRailExecutionResult> {
  const fetchFn = options?.fetchImpl ?? fetch

  if (receipt.rail === 'internal_ledger' || receipt.rail === 'escrow_voucher') {
    const externalReference = `ledger:${receipt.proofHash.slice(0, 16)}`
    return {
      rail: receipt.rail,
      mode: 'ledger',
      executed: true,
      autoConfirm: true,
      externalReference,
      providerStatus: 'settled_in_local_ledger',
    }
  }

  if (receipt.rail === 'manual_sepa') {
    const sepaPain001Xml = buildSepaPain001Xml(receipt, options)
    const digest = sha256(sepaPain001Xml).slice(0, 16)
    return {
      rail: receipt.rail,
      mode: 'instruction',
      executed: false,
      autoConfirm: false,
      externalReference: `sepa-pain001:${digest}`,
      providerStatus: 'pain001_generated',
      sepaPain001Xml,
      instruction: `Upload SEPA pain.001 XML (${(receipt.amountCents / 100).toFixed(2)} ${receipt.currency}) and confirm settlement once cleared.`,
    }
  }

  if (receipt.rail === 'stripe_link') {
    const secretKey =
      options?.stripeSecretKey ?? process.env.DOVO_STRIPE_SECRET_KEY ?? process.env.STRIPE_API_KEY
    const baseUrl = (
      options?.stripeApiBaseUrl ??
      process.env.DOVO_STRIPE_API_URL ??
      'https://api.stripe.com'
    ).replace(/\/+$/, '')
    if (!secretKey) {
      return {
        rail: receipt.rail,
        mode: 'instruction',
        executed: false,
        autoConfirm: false,
        externalReference: `stripe-pending:${receipt.requestId}`,
        providerStatus: 'credentials_not_configured',
        instruction:
          'Set DOVO_STRIPE_SECRET_KEY to execute Stripe PaymentIntent/Transfer directly, or confirm manually with the Stripe payout ID.',
      }
    }
    const form = new URLSearchParams({
      amount: String(receipt.amountCents),
      currency: receipt.currency.toLowerCase(),
      description: `${receipt.invoiceRef} (${receipt.milestoneKey})`,
      'metadata[dovo_receipt_id]': receipt.id,
      'metadata[dovo_channel_id]': receipt.channelId,
      'metadata[dovo_proof_hash]': receipt.proofHash,
    })
    const res = await fetchFn(`${baseUrl}/v1/payment_intents`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Idempotency-Key': receipt.requestId,
      },
      body: form.toString(),
    })
    if (!res.ok) {
      throw new HttpError(502, `Stripe settlement rail returned HTTP ${res.status}.`)
    }
    const body = (await res.json()) as { id?: string; status?: string }
    const externalReference = body.id?.trim() || `stripe:${receipt.requestId}`
    const providerStatus = body.status?.trim() || 'created'
    const autoConfirm = providerStatus === 'succeeded' || providerStatus === 'paid'
    return {
      rail: receipt.rail,
      mode: 'live',
      executed: true,
      autoConfirm,
      externalReference,
      providerStatus,
    }
  }

  if (receipt.rail === 'lightning') {
    const lndUrl = (options?.lndRestUrl ?? process.env.DOVO_LND_REST_URL)?.replace(/\/+$/, '')
    const macaroon = options?.lndMacaroonHex ?? process.env.DOVO_LND_MACAROON_HEX
    if (!lndUrl || !macaroon) {
      return {
        rail: receipt.rail,
        mode: 'instruction',
        executed: false,
        autoConfirm: false,
        externalReference: `ln-pending:${receipt.proofHash.slice(0, 16)}`,
        providerStatus: 'lnd_not_configured',
        instruction:
          'Set DOVO_LND_REST_URL (HTTP or HTTPS) and DOVO_LND_MACAROON_HEX to execute Lightning settlement directly.',
      }
    }
    const paymentRequest = options?.paymentRequest?.trim() || receipt.invoiceRef
    const res = await fetchFn(`${lndUrl}/v1/channels/transactions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Grpc-Metadata-macaroon': macaroon,
      },
      body: JSON.stringify({
        payment_request: paymentRequest,
        amt: String(receipt.amountCents),
      }),
    })
    if (!res.ok) {
      throw new HttpError(502, `Lightning settlement rail returned HTTP ${res.status}.`)
    }
    const body = (await res.json()) as { payment_hash?: string; payment_error?: string }
    if (body.payment_error) {
      throw new HttpError(502, `Lightning payment failed: ${body.payment_error}`)
    }
    const externalReference = body.payment_hash?.trim() || `ln:${receipt.requestId}`
    return {
      rail: receipt.rail,
      mode: 'live',
      executed: true,
      autoConfirm: true,
      externalReference,
      providerStatus: 'settled',
    }
  }

  throw new HttpError(400, `Unsupported settlement rail ${String(receipt.rail)}.`)
}
