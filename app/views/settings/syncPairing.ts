export const SYNC_PAIRING_PREFIX = "ledger-sync://pair/v";
export const SYNC_PAIRING_VERSION = 1;

export interface SyncPairingPayload {
  space_id: string;
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  access_key: string;
  secret_key: string;
  path_style: boolean;
}

export class SyncPairingError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "SyncPairingError";
    this.code = code;
  }
}

const B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function utf8Encode(text: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    let cp = text.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < text.length) {
      const low = text.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (low - 0xdc00);
        i += 1;
      }
    }
    if (cp < 0x80) {
      bytes.push(cp);
    } else if (cp < 0x800) {
      bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      bytes.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    }
  }
  return new Uint8Array(bytes);
}

function utf8Decode(bytes: Uint8Array): string {
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i++]!;
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if ((b0 & 0xe0) === 0xc0) {
      if (i >= bytes.length) throw new SyncPairingError("sync-pairing.invalid", "invalid utf8");
      const b1 = bytes[i++]!;
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0) {
      if (i + 1 >= bytes.length) {
        throw new SyncPairingError("sync-pairing.invalid", "invalid utf8");
      }
      const b1 = bytes[i++]!;
      const b2 = bytes[i++]!;
      out += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
    } else if ((b0 & 0xf8) === 0xf0) {
      if (i + 2 >= bytes.length) {
        throw new SyncPairingError("sync-pairing.invalid", "invalid utf8");
      }
      const b1 = bytes[i++]!;
      const b2 = bytes[i++]!;
      const b3 = bytes[i++]!;
      const cp =
        (((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f)) - 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    } else {
      throw new SyncPairingError("sync-pairing.invalid", "invalid utf8");
    }
  }
  return out;
}

function base64urlEncode(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!;
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1]! : 0;
    const b2 = has2 ? bytes[i + 2]! : 0;
    out += B64_ALPHABET[(b0 >> 2) & 0x3f];
    out += B64_ALPHABET[((b0 & 0x03) << 4) | (b1 >> 4)];
    if (has1) out += B64_ALPHABET[((b1 & 0x0f) << 2) | (b2 >> 6)];
    if (has2) out += B64_ALPHABET[b2 & 0x3f];
  }
  return out;
}

function base64urlDecode(input: string): Uint8Array {
  const cleaned = input.replace(/=+$/g, "");
  if (cleaned.length % 4 === 1) {
    throw new SyncPairingError("sync-pairing.invalid", "invalid base64url length");
  }
  const bytes: number[] = [];
  for (let i = 0; i < cleaned.length; i += 4) {
    const c0 = B64_ALPHABET.indexOf(cleaned[i]!);
    const c1 = B64_ALPHABET.indexOf(cleaned[i + 1]!);
    const has2 = i + 2 < cleaned.length;
    const has3 = i + 3 < cleaned.length;
    const c2 = has2 ? B64_ALPHABET.indexOf(cleaned[i + 2]!) : 0;
    const c3 = has3 ? B64_ALPHABET.indexOf(cleaned[i + 3]!) : 0;
    if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) {
      throw new SyncPairingError("sync-pairing.invalid", "invalid base64url character");
    }
    bytes.push((c0 << 2) | (c1 >> 4));
    if (has2) bytes.push(((c1 & 0x0f) << 4) | (c2 >> 2));
    if (has3) bytes.push(((c2 & 0x03) << 6) | c3);
  }
  return new Uint8Array(bytes);
}

function validateEndpointHttps(endpoint: string): void {
  if (!endpoint.toLowerCase().startsWith("https://")) {
    throw new SyncPairingError("sync-pairing.endpoint-insecure", "同步通道端点必须使用 https 地址");
  }
}

function normalizePayload(raw: Record<string, unknown>): SyncPairingPayload {
  const endpoint = typeof raw.endpoint === "string" ? raw.endpoint.trim() : "";
  const bucket = typeof raw.bucket === "string" ? raw.bucket.trim() : "";
  const accessKey = typeof raw.access_key === "string" ? raw.access_key.trim() : "";
  const secretKey = typeof raw.secret_key === "string" ? raw.secret_key : "";
  const spaceRaw = typeof raw.space_id === "string" ? raw.space_id.trim() : "";
  const region = typeof raw.region === "string" ? raw.region.trim() : "";
  const prefix = typeof raw.prefix === "string" ? raw.prefix.trim() : "";
  const pathStyle = Boolean(raw.path_style);
  if (!endpoint || !bucket || !accessKey || !secretKey) {
    throw new SyncPairingError(
      "sync-pairing.config-incomplete",
      "同步通道配置不完整，请补齐端点、桶名与访问密钥",
    );
  }
  validateEndpointHttps(endpoint);
  return {
    space_id: spaceRaw || "default",
    endpoint,
    region,
    bucket,
    prefix,
    access_key: accessKey,
    secret_key: secretKey,
    path_style: pathStyle,
  };
}

export function encodeSyncPairingUri(config: SyncPairingPayload): string {
  const clean = normalizePayload(config as unknown as Record<string, unknown>);
  const encoded = base64urlEncode(utf8Encode(JSON.stringify(clean)));
  return `${SYNC_PAIRING_PREFIX}${SYNC_PAIRING_VERSION}?payload=${encoded}`;
}

export function decodeSyncPairingUri(raw: string): SyncPairingPayload {
  const trimmed = raw.trim();
  if (!trimmed.startsWith(SYNC_PAIRING_PREFIX)) {
    throw new SyncPairingError("sync-pairing.invalid", "配对码格式无效");
  }
  const rest = trimmed.slice(SYNC_PAIRING_PREFIX.length);
  const qIndex = rest.indexOf("?");
  if (qIndex < 0) {
    throw new SyncPairingError("sync-pairing.invalid", "配对码缺少参数");
  }
  const versionText = rest.slice(0, qIndex);
  if (!/^\d+$/.test(versionText)) {
    throw new SyncPairingError("sync-pairing.invalid", "配对码版本号无效");
  }
  const version = Number(versionText);
  if (version !== SYNC_PAIRING_VERSION) {
    throw new SyncPairingError(
      "sync-pairing.version-unsupported",
      `不支持的配对码版本 v${version}`,
    );
  }
  const query = rest.slice(qIndex + 1);
  let payloadEncoded: string | null = null;
  for (const part of query.split("&")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const key = decodeURIComponent(part.slice(0, eq));
    if (key === "payload") {
      payloadEncoded = decodeURIComponent(part.slice(eq + 1));
      break;
    }
  }
  if (!payloadEncoded) {
    throw new SyncPairingError("sync-pairing.invalid", "配对码缺少载荷");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(utf8Decode(base64urlDecode(payloadEncoded)));
  } catch (err) {
    if (err instanceof SyncPairingError) throw err;
    throw new SyncPairingError("sync-pairing.invalid", "配对码载荷无法解析");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new SyncPairingError("sync-pairing.invalid", "配对码载荷结构无效");
  }
  return normalizePayload(parsed as Record<string, unknown>);
}
