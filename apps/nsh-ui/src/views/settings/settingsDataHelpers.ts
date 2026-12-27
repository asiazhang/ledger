export const PASSPHRASE_MIN_LENGTH = 8;

export type SchemaCompat = "same" | "older" | "newer" | "unknown";

export type PassphraseStrengthTier = "weak" | "medium" | "strong" | "very-strong";

export interface PassphraseStrengthAssessment {
  score: 0 | 1 | 2 | 3 | 4;
  tier: PassphraseStrengthTier;
  percent: number;
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatSizeMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0.0 MB";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatIsoMinute(iso: string): string {
  const trimmed = iso.trim();
  if (!trimmed) return "";
  const match = /^(\d{4}-\d{2}-\d{2})[T\s](\d{2}:\d{2})/.exec(trimmed);
  if (match) return `${match[1]} ${match[2]}`;
  return trimmed;
}

export function resolveSchemaCompat(
  backupSchemaVersion: number | null | undefined,
  expectedSchemaVersion: number | null | undefined,
): SchemaCompat {
  if (backupSchemaVersion == null || expectedSchemaVersion == null) return "unknown";
  if (backupSchemaVersion > expectedSchemaVersion) return "newer";
  if (backupSchemaVersion < expectedSchemaVersion) return "older";
  return "same";
}

export function restoreCrossModeWarningKey(
  backupEncrypted: boolean,
  currentEncrypted: boolean,
): string | null {
  if (backupEncrypted === currentEncrypted) return null;
  return backupEncrypted
    ? "settings.data.msg.restoreToEncryptedWarn"
    : "settings.data.msg.restoreToPlaintextWarn";
}

export function isPassphraseTooShort(value: string): boolean {
  return value.length > 0 && value.length < PASSPHRASE_MIN_LENGTH;
}

export function assessPassphraseStrengthLocal(input: string): PassphraseStrengthAssessment | null {
  if (!input) return null;
  let points = 0;
  if (input.length >= PASSPHRASE_MIN_LENGTH) points += 1;
  if (input.length >= 12) points += 1;
  if (input.length >= 16) points += 1;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z0-9]/].filter((re) => re.test(input)).length;
  if (classes >= 2) points += 1;
  if (classes >= 3) points += 1;
  if (classes >= 4) points += 1;
  const uniqueCount = new Set(input).size;
  if (uniqueCount <= 3) points = Math.min(points, 1);
  if (/^(.)\1+$/.test(input)) points = 0;
  const lower = input.toLowerCase();
  if (
    lower === "password" ||
    lower === "12345678" ||
    lower === "qwerty123" ||
    lower === "abcdefgh"
  ) {
    points = 0;
  }
  const score = Math.max(0, Math.min(4, points - 1)) as 0 | 1 | 2 | 3 | 4;
  const tier: PassphraseStrengthTier =
    score <= 1 ? "weak" : score === 2 ? "medium" : score === 3 ? "strong" : "very-strong";
  return { score, tier, percent: (score + 1) * 20 };
}

export function computeNextCheckpointGeneration(
  checkpoint: { generation: number } | null,
  precheckFailed: boolean,
): number | null {
  if (checkpoint) return checkpoint.generation + 1;
  if (!precheckFailed) return 1;
  return null;
}
