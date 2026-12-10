import { createHash, verify as cryptoVerify, X509Certificate } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFile, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PKCS7_SIGNED_DATA_OID = '1.2.840.113549.1.7.2'
const SPC_INDIRECT_DATA_OID = '1.3.6.1.4.1.311.2.1.4'
const CONTENT_TYPE_ATTR_OID = '1.2.840.113549.1.9.3'
const MESSAGE_DIGEST_ATTR_OID = '1.2.840.113549.1.9.4'
const AUTHENTICODE_RFC3161_OID = '1.3.6.1.4.1.311.3.3.1'
const TST_INFO_OID_DER = Buffer.from([
  0x06, 0x0b, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x09, 0x10, 0x01, 0x04,
])
const DIGEST_ALGORITHM_BY_OID = {
  '2.16.840.1.101.3.4.2.1': 'sha256',
  '2.16.840.1.101.3.4.2.2': 'sha384',
  '2.16.840.1.101.3.4.2.3': 'sha512',
}
const CODE_SIGNING_EKU = '1.3.6.1.5.5.7.3.3'

/**
 * Parse a PE binary and compute its Microsoft Authenticode SHA-256 digest (whether currently
 * signed or unsigned), plus the optional certificate table slice if present.
 */
export function parsePeAuthenticode(buffer) {
  if (buffer.length < 64 || buffer.readUInt16LE(0) !== 0x5a4d)
    throw new Error('Not a valid Windows PE binary (missing MZ header)')
  const peOffset = buffer.readUInt32LE(0x3c)
  if (
    peOffset + 24 > buffer.length ||
    !buffer.subarray(peOffset, peOffset + 4).equals(Buffer.from([0x50, 0x45, 0, 0]))
  )
    throw new Error('Not a valid Windows PE binary (missing PE signature)')

  const numberOfSections = buffer.readUInt16LE(peOffset + 6)
  const sizeOfOptionalHeader = buffer.readUInt16LE(peOffset + 20)
  const optionalHeaderOffset = peOffset + 24
  if (optionalHeaderOffset + sizeOfOptionalHeader > buffer.length)
    throw new Error('Corrupt PE optional header')

  const magic = buffer.readUInt16LE(optionalHeaderOffset)
  if (magic !== 0x10b && magic !== 0x20b)
    throw new Error(`Unsupported PE optional header magic: 0x${magic.toString(16)}`)

  const checksumOffset = optionalHeaderOffset + 64
  const sizeOfHeaders = buffer.readUInt32LE(optionalHeaderOffset + 60)
  const dataDirOffset = optionalHeaderOffset + (magic === 0x20b ? 112 : 96)
  const numberOfRvaAndSizes = buffer.readUInt32LE(dataDirOffset - 4)
  if (numberOfRvaAndSizes <= 4)
    throw new Error('PE binary has no Authenticode certificate table directory entry')

  const certDirOffset = dataDirOffset + 4 * 8
  const certTableOffset = buffer.readUInt32LE(certDirOffset)
  const certTableSize = buffer.readUInt32LE(certDirOffset + 4)
  if (certTableSize > 0 && certTableOffset + certTableSize > buffer.length)
    throw new Error('PE certificate table extends past end of file')

  const hash = createHash('sha256')
  hash.update(buffer.subarray(0, checksumOffset))
  hash.update(buffer.subarray(checksumOffset + 4, certDirOffset))
  hash.update(buffer.subarray(certDirOffset + 8, sizeOfHeaders))

  const sectionTableOffset = optionalHeaderOffset + sizeOfOptionalHeader
  const sections = []
  for (let i = 0; i < numberOfSections; i++) {
    const entry = sectionTableOffset + i * 40
    const rawSize = buffer.readUInt32LE(entry + 16)
    const rawPointer = buffer.readUInt32LE(entry + 20)
    if (rawSize > 0) sections.push({ rawPointer, rawSize })
  }
  sections.sort((a, b) => a.rawPointer - b.rawPointer)

  let sumOfBytesHashed = sizeOfHeaders
  for (const { rawPointer, rawSize } of sections) {
    hash.update(buffer.subarray(rawPointer, rawPointer + rawSize))
    sumOfBytesHashed += rawSize
  }
  const extraSize = buffer.length - certTableSize - sumOfBytesHashed
  if (extraSize > 0) hash.update(buffer.subarray(sumOfBytesHashed, sumOfBytesHashed + extraSize))
  // Authenticode aligns the certificate table to an 8-byte boundary by zero-padding trailing data.
  if (certTableSize === 0) {
    const pad = (8 - (buffer.length % 8)) % 8
    if (pad > 0) hash.update(Buffer.alloc(pad))
  }

  return {
    digest: hash.digest(),
    certTableOffset,
    certTableSize,
  }
}

export function computePeAuthenticodeDigest(buffer) {
  return parsePeAuthenticode(buffer).digest.toString('hex')
}

/**
 * Parse a signed PE binary and compute its Authenticode SHA-256 digest plus raw PKCS#7 SignedData blob.
 * Follows the Microsoft Windows Authenticode Portable Executable Signature Format specification.
 */
export function inspectPeAuthenticode(buffer) {
  const { digest, certTableOffset, certTableSize } = parsePeAuthenticode(buffer)
  if (certTableOffset === 0 || certTableSize <= 8)
    throw new Error('PE binary has no embedded Authenticode signature')

  const dwLength = buffer.readUInt32LE(certTableOffset)
  const wRevision = buffer.readUInt16LE(certTableOffset + 4)
  const wCertificateType = buffer.readUInt16LE(certTableOffset + 6)
  if (wRevision !== 0x0200 || wCertificateType !== 0x0002)
    throw new Error(
      `Unsupported WIN_CERTIFICATE entry (revision=0x${wRevision.toString(16)}, type=0x${wCertificateType.toString(16)})`,
    )
  if (dwLength <= 8 || certTableOffset + dwLength > buffer.length)
    throw new Error('Invalid WIN_CERTIFICATE length')

  return {
    digest,
    pkcs7Der: buffer.subarray(certTableOffset + 8, certTableOffset + dwLength),
  }
}

function readDerNode(buffer, offset = 0, limit = buffer.length) {
  if (offset >= limit) throw new Error('Unexpected end of DER input')
  const tag = buffer[offset]
  let pos = offset + 1
  if (pos >= limit) throw new Error('Truncated DER length')
  let length = buffer[pos++]
  if (length === 0x80) throw new Error('Indefinite-length BER encoding is not supported')
  if (length & 0x80) {
    const count = length & 0x7f
    if (count === 0 || count > 4 || pos + count > limit) throw new Error('Invalid DER length')
    length = 0
    for (let i = 0; i < count; i++) length = length * 256 + buffer[pos++]
  }
  const end = pos + length
  if (end > limit) throw new Error('DER element extends past container boundary')
  return {
    tag,
    start: offset,
    valueStart: pos,
    end,
    raw: buffer.subarray(offset, end),
    value: buffer.subarray(pos, end),
  }
}

function readDerChildren(buffer, node) {
  const children = []
  let offset = node.valueStart
  while (offset < node.end) {
    const child = readDerNode(buffer, offset, node.end)
    children.push(child)
    offset = child.end
  }
  return children
}

function decodeDerOid(node) {
  if (!node || node.tag !== 0x06 || node.value.length === 0)
    throw new Error('Expected ASN.1 OBJECT IDENTIFIER')
  const arcs = [Math.floor(node.value[0] / 40), node.value[0] % 40]
  let current = 0
  for (let i = 1; i < node.value.length; i++) {
    const byte = node.value[i]
    current = current * 128 + (byte & 0x7f)
    if ((byte & 0x80) === 0) {
      arcs.push(current)
      current = 0
    }
  }
  return arcs.join('.')
}

function normalizeSerialHex(input) {
  const hex = typeof input === 'string' ? input : Buffer.from(input).toString('hex')
  return hex.replace(/^0+/, '').toUpperCase() || '0'
}

function commonNameFromSubject(subject) {
  for (const line of subject.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed.startsWith('CN=')) return trimmed.slice(3)
  }
  return null
}

/**
 * Cryptographically verify an Authenticode PKCS#7 SignedData blob in pure Node.js crypto.
 * Unlike OpenSSL 3.0's `smime -verify`, this follows Microsoft Authenticode's rule of hashing
 * the inner content bytes of SpcIndirectDataContent (excluding the outer SEQUENCE tag+length).
 */
export function verifyAuthenticodePkcs7(
  pkcs7Der,
  { expectedDigest, expectedPublisher, requireTimestamp = true } = {},
) {
  if (!expectedPublisher?.trim()) throw new Error('Missing AZURE_SIGNING_PUBLISHER')
  const root = readDerNode(pkcs7Der, 0)
  if (root.tag !== 0x30) throw new Error('Authenticode PKCS#7 blob must start with SEQUENCE')
  const [contentTypeNode, signedDataWrapper] = readDerChildren(pkcs7Der, root)
  if (decodeDerOid(contentTypeNode) !== PKCS7_SIGNED_DATA_OID || signedDataWrapper?.tag !== 0xa0)
    throw new Error('Authenticode blob is not a PKCS#7 SignedData container')

  const signedData = readDerNode(pkcs7Der, signedDataWrapper.valueStart, signedDataWrapper.end)
  if (signedData.tag !== 0x30) throw new Error('Malformed PKCS#7 SignedData body')
  const signedDataFields = readDerChildren(pkcs7Der, signedData)
  const encapContentInfo = signedDataFields[2]
  if (encapContentInfo?.tag !== 0x30) throw new Error('Missing SignedData contentInfo')

  const [encapTypeNode, encapContentWrapper] = readDerChildren(pkcs7Der, encapContentInfo)
  if (decodeDerOid(encapTypeNode) !== SPC_INDIRECT_DATA_OID || encapContentWrapper?.tag !== 0xa0)
    throw new Error('SignedData payload is not Authenticode SpcIndirectDataContent')

  const spcIndirectData = readDerNode(
    pkcs7Der,
    encapContentWrapper.valueStart,
    encapContentWrapper.end,
  )
  if (spcIndirectData.tag !== 0x30) throw new Error('Malformed SpcIndirectDataContent')
  const [, digestInfo] = readDerChildren(pkcs7Der, spcIndirectData)
  if (digestInfo?.tag !== 0x30) throw new Error('Missing DigestInfo in SpcIndirectDataContent')
  const [digestAlgSeq, digestOctet] = readDerChildren(pkcs7Der, digestInfo)
  const peDigestAlg =
    DIGEST_ALGORITHM_BY_OID[decodeDerOid(readDerChildren(pkcs7Der, digestAlgSeq)[0])]
  if (peDigestAlg !== 'sha256' || digestOctet?.tag !== 0x04)
    throw new Error('Authenticode DigestInfo must contain a SHA-256 PE digest')
  if (expectedDigest && !digestOctet.value.equals(expectedDigest))
    throw new Error(
      `Authenticode SHA-256 digest mismatch (embedded ${digestOctet.value.toString('hex')}, expected ${expectedDigest.toString('hex')})`,
    )

  const certsNode = signedDataFields.find((field) => field.tag === 0xa0)
  if (!certsNode) throw new Error('Authenticode PKCS#7 signature contains no certificates')
  const certificates = readDerChildren(pkcs7Der, certsNode)
    .filter((child) => child.tag === 0x30)
    .map((child) => new X509Certificate(child.raw))
  if (!certificates.length)
    throw new Error('Authenticode PKCS#7 signature contains no certificates')

  const signerInfosSet = signedDataFields.at(-1)
  if (signerInfosSet?.tag !== 0x31) throw new Error('Missing SignerInfos in PKCS#7 SignedData')
  const signerInfos = readDerChildren(pkcs7Der, signerInfosSet)
  if (!signerInfos.length) throw new Error('PKCS#7 SignedData has no SignerInfo entries')

  const signerInfo = signerInfos[0]
  const siFields = readDerChildren(pkcs7Der, signerInfo)
  const issuerAndSerial = siFields[1]
  if (issuerAndSerial?.tag !== 0x30) throw new Error('Missing IssuerAndSerialNumber in SignerInfo')
  const [, serialNode] = readDerChildren(pkcs7Der, issuerAndSerial)
  const signerSerial = normalizeSerialHex(serialNode.value)

  const digestAlgNode = siFields[2]
  const signerDigestAlg =
    DIGEST_ALGORITHM_BY_OID[decodeDerOid(readDerChildren(pkcs7Der, digestAlgNode)[0])]
  if (!signerDigestAlg) throw new Error('Unsupported or weak SignerInfo digest algorithm')

  let idx = 3
  const authAttrsNode = siFields[idx]?.tag === 0xa0 ? siFields[idx++] : null
  if (!authAttrsNode) throw new Error('Authenticode SignerInfo is missing authenticatedAttributes')
  const digestEncAlgNode = siFields[idx++]
  const encryptedDigestNode = siFields[idx++]
  const unauthAttrsNode = siFields[idx]?.tag === 0xa1 ? siFields[idx] : null
  if (!digestEncAlgNode || encryptedDigestNode?.tag !== 0x04)
    throw new Error('Malformed SignerInfo signature fields')

  let attrContentType = null
  let attrMessageDigest = null
  for (const attr of readDerChildren(pkcs7Der, authAttrsNode)) {
    const [oidNode, setNode] = readDerChildren(pkcs7Der, attr)
    const oid = decodeDerOid(oidNode)
    const firstVal = readDerChildren(pkcs7Der, setNode)[0]
    if (oid === CONTENT_TYPE_ATTR_OID && firstVal) attrContentType = decodeDerOid(firstVal)
    if (oid === MESSAGE_DIGEST_ATTR_OID && firstVal?.tag === 0x04)
      attrMessageDigest = firstVal.value
  }
  if (attrContentType !== SPC_INDIRECT_DATA_OID)
    throw new Error(`Unexpected authenticated contentType OID: ${attrContentType ?? 'missing'}`)

  const expectedContentDigest = createHash(signerDigestAlg).update(spcIndirectData.value).digest()
  if (!attrMessageDigest || !attrMessageDigest.equals(expectedContentDigest))
    throw new Error('Authenticode SpcIndirectDataContent messageDigest mismatch')

  // RFC 2315 §9.3: signature is computed over authenticatedAttributes encoded as a DER SET (0x31).
  const signedAttrsDer = Buffer.concat([Buffer.from([0x31]), authAttrsNode.raw.subarray(1)])
  const matchingCerts = certificates.filter(
    (cert) => normalizeSerialHex(cert.serialNumber) === signerSerial,
  )
  const signerCert = matchingCerts.find((cert) =>
    cryptoVerify(signerDigestAlg, signedAttrsDer, cert.publicKey, encryptedDigestNode.value),
  )
  if (!signerCert)
    throw new Error('Cryptographic verification of Authenticode SignerInfo signature failed')

  if (signerCert.ca) throw new Error('Authenticode signer certificate must not be a CA')
  if (signerCert.keyUsage && !signerCert.keyUsage.includes(CODE_SIGNING_EKU))
    throw new Error('Authenticode signer certificate lacks Code Signing EKU')

  const publisher = commonNameFromSubject(signerCert.subject)
  if (publisher !== expectedPublisher)
    throw new Error(
      `Unexpected publisher: found ${publisher ?? 'none'}, expected ${expectedPublisher}`,
    )

  if (requireTimestamp) {
    const rfc3161Attr = unauthAttrsNode
      ? readDerChildren(pkcs7Der, unauthAttrsNode).find(
          (attr) => decodeDerOid(readDerChildren(pkcs7Der, attr)[0]) === AUTHENTICODE_RFC3161_OID,
        )
      : null
    if (!rfc3161Attr || !rfc3161Attr.raw.includes(TST_INFO_OID_DER))
      throw new Error('Missing RFC3161 timestamp counter-signature')
  }

  return {
    digest: digestOctet.value.toString('hex'),
    publisher,
    signerDigestAlg,
  }
}

/**
 * Verify a Windows PE embedded Authenticode signature on Linux (or any POSIX host):
 * 1. Computes the PE Authenticode SHA-256 hash and extracts the WIN_CERTIFICATE PKCS#7 blob.
 * 2. Cryptographically verifies the PKCS#7 SignerInfo signature over SpcIndirectDataContent.
 * 3. Requires the embedded SHA-256 digest to equal the computed PE digest.
 * 4. Requires the signing leaf certificate's Common Name to equal expectedPublisher.
 * 5. Optionally requires an embedded RFC3161 timestamp counter-signature (default true).
 */
export async function verifyWindowsSignatureLinux(
  filePath,
  { expectedPublisher, requireTimestamp = true } = {},
) {
  if (!expectedPublisher?.trim()) throw new Error('Missing AZURE_SIGNING_PUBLISHER')
  const buffer = await readFile(filePath)
  const { digest, pkcs7Der } = inspectPeAuthenticode(buffer)
  try {
    return verifyAuthenticodePkcs7(pkcs7Der, {
      expectedDigest: digest,
      expectedPublisher,
      requireTimestamp,
    })
  } catch (error) {
    throw new Error(`Invalid embedded Authenticode signature on ${filePath}: ${error.message}`, {
      cause: error,
    })
  }
}

/** Verify a Windows PE signature with Windows SDK signtool.exe when invoked natively on Windows. */
function verifyWindowsSignatureNative(filePath, { expectedPublisher, run = execFileSync } = {}) {
  if (!expectedPublisher?.trim()) throw new Error('Missing AZURE_SIGNING_PUBLISHER')
  const script = `
$ErrorActionPreference = 'Stop'
$file = Get-Item -LiteralPath $env:DOVO_VERIFY_FILE
$signTool = Get-ChildItem "\${env:ProgramFiles(x86)}\\Windows Kits\\10\\bin\\*\\x64\\signtool.exe" | Sort-Object FullName -Descending | Select-Object -First 1
if (-not $signTool) { throw 'Windows SDK SignTool is missing' }
& $signTool.FullName verify /pa /v $file.FullName
if ($LASTEXITCODE -ne 0) { throw "Invalid embedded signature: $($file.FullName)" }
$signedCertificate = [System.Security.Cryptography.X509Certificates.X509Certificate]::CreateFromSignedFile($file.FullName)
$certificate = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($signedCertificate)
try {
  $publisher = $certificate.GetNameInfo([System.Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false)
  if ($publisher -cne $env:DOVO_VERIFY_PUBLISHER) { throw "Unexpected publisher for $($file.FullName): $publisher" }
} finally {
  $certificate.Dispose()
  $signedCertificate.Dispose()
}
`
  run(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    {
      stdio: 'inherit',
      env: {
        ...process.env,
        DOVO_VERIFY_FILE: resolve(filePath),
        DOVO_VERIFY_PUBLISHER: expectedPublisher,
      },
      timeout: 60_000,
    },
  )
}

export async function verifyWindowsSignature(filePath, options = {}) {
  const expectedPublisher = options.expectedPublisher ?? process.env.AZURE_SIGNING_PUBLISHER
  if (process.platform === 'win32')
    return verifyWindowsSignatureNative(filePath, { ...options, expectedPublisher })
  return verifyWindowsSignatureLinux(filePath, { ...options, expectedPublisher })
}

async function resolveCliFiles(args) {
  const files = []
  for (const arg of args) {
    if (arg.startsWith('--json=')) {
      const list = JSON.parse(await readFile(resolve(arg.slice('--json='.length)), 'utf8'))
      files.push(...list)
    } else if (arg.startsWith('--release-exes=')) {
      const dir = resolve(arg.slice('--release-exes='.length))
      const entries = (await readdir(dir, { withFileTypes: true }))
        .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.exe'))
        .map((entry) => join(dir, entry.name))
      if (!entries.length) throw new Error(`Missing signed installer .exe in ${dir}`)
      files.push(...entries)
    } else {
      files.push(resolve(arg))
    }
  }
  return [...new Set(files)]
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const targets = await resolveCliFiles(process.argv.slice(2))
  if (!targets.length)
    throw new Error(
      'Usage: verify-windows-signature.mjs [--json=work/windows-signing-files.json] [--release-exes=release] [file ...]',
    )
  for (const file of targets) {
    await verifyWindowsSignature(file)
  }
  console.log(
    `Verified embedded Authenticode signatures on ${targets.length} Windows PE file(s) for publisher "${process.env.AZURE_SIGNING_PUBLISHER}".`,
  )
}
