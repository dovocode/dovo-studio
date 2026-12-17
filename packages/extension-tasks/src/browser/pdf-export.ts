/**
 * Pure, dependency-free PDF 1.4 generator that packages rendered annotated page
 * images (JPEG) into a valid multi-page PDF document with accurate xref offsets.
 */
export type PdfJpegPage = {
  jpegBytes: Uint8Array
  width: number
  height: number
}

const encoder = new TextEncoder()

function concatChunks(chunks: Uint8Array[]): Uint8Array {
  let total = 0
  for (const chunk of chunks) total += chunk.length
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

export function buildPdfFromJpegPages(pages: readonly PdfJpegPage[]): Uint8Array {
  if (!pages.length) throw new Error('At least one page is required to build a PDF.')
  const chunks: Uint8Array[] = []
  let byteOffset = 0
  const pushText = (text: string) => {
    const bytes = encoder.encode(text)
    chunks.push(bytes)
    byteOffset += bytes.length
  }
  const pushBytes = (bytes: Uint8Array) => {
    chunks.push(bytes)
    byteOffset += bytes.length
  }

  // Binary comment header signals binary streams per PDF 1.4 spec.
  pushText('%PDF-1.4\n')
  pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]))

  // Object 1: Catalog, Object 2: Pages
  // Per page i (0-based): Image XObject = 3 + i*3, Content = 4 + i*3, Page = 5 + i*3
  const offsets: number[] = [0] // index 0 unused (free object 0)
  const totalObjects = 2 + pages.length * 3

  const beginObj = (objNum: number) => {
    offsets[objNum] = byteOffset
    pushText(`${objNum} 0 obj\n`)
  }
  const endObj = () => {
    pushText('\nendobj\n')
  }

  beginObj(1)
  pushText('<< /Type /Catalog /Pages 2 0 R >>')
  endObj()

  const kidRefs = pages.map((_, i) => `${5 + i * 3} 0 R`).join(' ')
  beginObj(2)
  pushText(`<< /Type /Pages /Kids [${kidRefs}] /Count ${pages.length} >>`)
  endObj()

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i]!
    const w = Math.max(1, Math.round(page.width))
    const h = Math.max(1, Math.round(page.height))
    const imgObj = 3 + i * 3
    const contentObj = 4 + i * 3
    const pageObj = 5 + i * 3

    beginObj(imgObj)
    pushText(
      `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpegBytes.length} >>\nstream\n`,
    )
    pushBytes(page.jpegBytes)
    pushText('\nendstream')
    endObj()

    // Fit image to PDF points (72 DPI relative to CSS/canvas pixels at 0.75 scale, capped cleanly).
    const ptW = Math.round(w * 0.75 * 100) / 100
    const ptH = Math.round(h * 0.75 * 100) / 100
    const stream = `q\n${ptW} 0 0 ${ptH} 0 0 cm\n/Im0 Do\nQ\n`
    const streamBytes = encoder.encode(stream)

    beginObj(contentObj)
    pushText(`<< /Length ${streamBytes.length} >>\nstream\n`)
    pushBytes(streamBytes)
    pushText('endstream')
    endObj()

    beginObj(pageObj)
    pushText(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${ptW} ${ptH}] /Resources << /XObject << /Im0 ${imgObj} 0 R >> >> /Contents ${contentObj} 0 R >>`,
    )
    endObj()
  }

  const xrefOffset = byteOffset
  pushText(`xref\n0 ${totalObjects + 1}\n`)
  pushText('0000000000 65535 f \n')
  for (let objNum = 1; objNum <= totalObjects; objNum++) {
    pushText(`${String(offsets[objNum] ?? 0).padStart(10, '0')} 00000 n \n`)
  }
  pushText(
    `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  )

  return concatChunks(chunks)
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}
