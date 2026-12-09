import crypto from "node:crypto";

function getR2Config() {
  const accountId = (process.env.R2_ACCOUNT_ID || "").trim();
  const bucket = (process.env.R2_BUCKET_NAME || "").trim();
  const accessKeyId = (process.env.R2_ACCESS_KEY_ID || "").trim();
  const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || "").trim();
  const publicUrl = (process.env.R2_PUBLIC_URL || "").trim().replace(/\/+$/, "");

  return { accountId, bucket, accessKeyId, secretAccessKey, publicUrl };
}

export function isR2PresignConfigured(): boolean {
  const { accountId, bucket, accessKeyId, secretAccessKey } = getR2Config();
  return Boolean(accountId && bucket && accessKeyId && secretAccessKey);
}

const ALLOWED_KEY_PREFIXES = ["ads/", "brands/", "uploads/"];

export function extractAllowedR2Key(input: string): string | null {
  const raw = (input || "").trim();
  if (!raw) return null;

  let pathname = raw;
  if (/^https?:\/\//i.test(raw)) {
    try {
      const parsed = new URL(raw);
      const { publicUrl } = getR2Config();
      const publicHost = publicUrl ? new URL(publicUrl).hostname.toLowerCase() : "";
      const host = parsed.hostname.toLowerCase();
      if (!host.endsWith(".r2.dev") && (!publicHost || host !== publicHost)) {
        return null;
      }
      pathname = parsed.pathname;
    } catch {
      return null;
    }
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    decoded = pathname;
  }

  const key = decoded.replace(/^\/+/, "");
  if (!key || key.includes("..") || /[\x00-\x1f\x7f\\]/.test(key)) {
    return null;
  }

  if (!ALLOWED_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))) {
    return null;
  }

  return key;
}

function hmacSha256(key: crypto.BinaryLike, data: string): Buffer {
  return crypto.createHmac("sha256", key).update(data).digest();
}

function sha256Hex(data: string): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function encodeR2Path(key: string): string {
  return key
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

export function createPresignedR2GetUrl(
  key: string,
  expiresSec = 3600
): string | null {
  const { accountId, bucket, accessKeyId, secretAccessKey } = getR2Config();
  if (!accountId || !bucket || !accessKeyId || !secretAccessKey) {
    return null;
  }

  const cleanKey = extractAllowedR2Key(key);
  if (!cleanKey) return null;

  const host = `${accountId}.r2.cloudflarestorage.com`;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const scope = `${dateStamp}/auto/s3/aws4_request`;
  const canonicalUri = `/${bucket}/${encodeR2Path(cleanKey)}`;

  const params = new URLSearchParams({
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${accessKeyId}/${scope}`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(Math.max(60, Math.min(86400, expiresSec))),
    "X-Amz-SignedHeaders": "host",
  });

  const canonicalQS = [...params.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");

  const canonicalReq = `GET\n${canonicalUri}\n${canonicalQS}\nhost:${host}\n\nhost\nUNSIGNED-PAYLOAD`;
  const strToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${sha256Hex(canonicalReq)}`;
  const kSigning = hmacSha256(
    hmacSha256(
      hmacSha256(hmacSha256("AWS4" + secretAccessKey, dateStamp), "auto"),
      "s3"
    ),
    "aws4_request"
  );
  const signature = crypto
    .createHmac("sha256", kSigning)
    .update(strToSign)
    .digest("hex");

  return `https://${host}${canonicalUri}?${canonicalQS}&X-Amz-Signature=${signature}`;
}
