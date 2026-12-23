export const GZIP_BASE64_PREFIX = "gz:"

const BASE64_CHUNK_SIZE = 0x8000

export function isGzipBase64(value: string): boolean {
  return value.startsWith(GZIP_BASE64_PREFIX)
}

export function isGzipBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ""
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK_SIZE) {
    const chunk = bytes.subarray(i, i + BASE64_CHUNK_SIZE)
    binary += String.fromCharCode(...chunk)
  }
  return btoa(binary)
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

async function readStreamToBytes(
  stream: ReadableStream<Uint8Array>,
): Promise<Uint8Array<ArrayBuffer>> {
  const buffer = await new Response(stream).arrayBuffer()
  return new Uint8Array(buffer)
}

export async function compressGzipBytes(
  text: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([text])
    .stream()
    .pipeThrough(new CompressionStream("gzip"))
  return await readStreamToBytes(stream)
}

export async function decompressGzipBytes(bytes: Uint8Array): Promise<string> {
  const stream = new Blob([bytes.slice()])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"))
  const decompressed = await readStreamToBytes(stream)
  return new TextDecoder().decode(decompressed)
}

export async function compressGzipBase64(text: string): Promise<string> {
  const bytes = await compressGzipBytes(text)
  return `${GZIP_BASE64_PREFIX}${bytesToBase64(bytes)}`
}

export async function decompressGzipBase64(encoded: string): Promise<string> {
  if (!isGzipBase64(encoded)) {
    throw new Error("Invalid gzip-base64 payload prefix")
  }
  const bytes = base64ToBytes(encoded.slice(GZIP_BASE64_PREFIX.length))
  return await decompressGzipBytes(bytes)
}

// 统一解码同步文本/二进制内容：兼容明文 JSON、gz:<base64> 文本、以及原始 gzip 二进制流
export async function decodeSyncContent(
  raw: ArrayBufferLike | Uint8Array | string,
): Promise<string> {
  if (typeof raw === "string") {
    return isGzipBase64(raw) ? await decompressGzipBase64(raw) : raw
  }
  const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw)
  if (isGzipBytes(bytes)) {
    return await decompressGzipBytes(bytes)
  }
  const text = new TextDecoder().decode(bytes)
  return isGzipBase64(text) ? await decompressGzipBase64(text) : text
}
