import { createHash, X509Certificate } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFile, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// DER-encoded OIDs embedded in Authenticode PKCS#7 signatures.
const SHA256_OID_DER = Buffer.from([
  0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01,
])
// Authenticode RFC 3161 counter-signature (1.3.6.1.4.1.311.3.3.1) wrapping TSTInfo (1.2.840.113549.1.9.16.1.4).
const AUTHENTICODE_RFC3161_OID_DER = Buffer.from([
  0x06, 0x0a, 0x2b, 0x06, 0x01, 0x04, 0x01, 0x82, 0x37, 0x03, 0x03, 0x01,
])
const TST_INFO_OID_DER = Buffer.from([
  0x06, 0x0b, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x09, 0x10, 0x01, 0x04,
])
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

function commonNameFromSubject(subject) {
  for (const line of subject.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed.startsWith('CN=')) return trimmed.slice(3)
  }
  return null
}

function extractCertificates(pkcs7Der, run = execFileSync) {
  const pemBundle = run('openssl', ['pkcs7', '-inform', 'DER', '-print_certs'], {
    input: pkcs7Der,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    timeout: 30_000,
  })
  const matches = pemBundle.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g)
  if (!matches?.length) throw new Error('Authenticode PKCS#7 signature contains no certificates')
  return matches.map((pem) => new X509Certificate(pem))
}

function verifyCmsSignature(pkcs7Der, run = execFileSync) {
  // Authenticode embeds SpcIndirectDataContent as PKCS#7 v1.5 (SEQUENCE, not CMS OCTET STRING).
  // `openssl smime -verify` verifies the cryptographic signature and outputs the verified payload.
  return run('openssl', ['smime', '-verify', '-inform', 'DER', '-noverify', '-binary'], {
    input: pkcs7Der,
    stdio: ['pipe', 'pipe', 'pipe'],
    timeout: 30_000,
    maxBuffer: 16 * 1024 * 1024,
  })
}

/**
 * Verify a Windows PE embedded Authenticode signature on Linux (or any host with OpenSSL):
 * 1. Cryptographically verifies the PKCS#7/CMS signature over SpcIndirectDataContent.
 * 2. Computes the PE Authenticode SHA-256 hash and requires it inside the verified payload.
 * 3. Requires the leaf code-signing certificate's Common Name to equal expectedPublisher.
 * 4. Optionally requires an embedded RFC3161 timestamp counter-signature (default true).
 */
export async function verifyWindowsSignatureLinux(
  filePath,
  { expectedPublisher, requireTimestamp = true, run = execFileSync } = {},
) {
  if (!expectedPublisher?.trim()) throw new Error('Missing AZURE_SIGNING_PUBLISHER')
  const buffer = await readFile(filePath)
  const { digest, pkcs7Der } = inspectPeAuthenticode(buffer)

  let verifiedContent
  try {
    verifiedContent = verifyCmsSignature(pkcs7Der, run)
  } catch (error) {
    throw new Error(
      `Invalid embedded Authenticode PKCS#7 signature on ${filePath}: ${error.stderr?.toString('utf8').trim() || error.message}`,
    )
  }

  // Require the SHA-256 OID and the exact 32-byte PE Authenticode digest inside the verified
  // SpcIndirectDataContent payload.
  const digestOctetString = Buffer.concat([Buffer.from([0x04, 0x20]), digest])
  if (!verifiedContent.includes(SHA256_OID_DER) || !verifiedContent.includes(digestOctetString))
    throw new Error(
      `Authenticode SHA-256 digest mismatch for ${filePath} (expected ${digest.toString('hex')})`,
    )

  if (
    requireTimestamp &&
    (!pkcs7Der.includes(AUTHENTICODE_RFC3161_OID_DER) || !pkcs7Der.includes(TST_INFO_OID_DER))
  )
    throw new Error(`Missing RFC3161 timestamp counter-signature on ${filePath}`)

  const certificates = extractCertificates(pkcs7Der, run)
  const signers = certificates.filter(
    (cert) => !cert.ca && cert.keyUsage?.includes(CODE_SIGNING_EKU),
  )
  const candidates = signers.length ? signers : certificates.filter((cert) => !cert.ca)
  const publishers = candidates.map((cert) => commonNameFromSubject(cert.subject)).filter(Boolean)
  if (!publishers.includes(expectedPublisher))
    throw new Error(
      `Unexpected publisher for ${filePath}: found [${publishers.join(', ') || 'none'}], expected ${expectedPublisher}`,
    )
  return { digest: digest.toString('hex'), publisher: expectedPublisher }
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
