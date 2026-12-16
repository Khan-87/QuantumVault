import {
  encryptFile,
  decryptFile,
  encryptMetadata,
  decryptMetadata,
  deserializeWrappedKey,
  unwrapDek,
  zeroFill,
  serializeWrappedKey,
  wrapDekForRecipient, base64ToUint8, deriveDeterministicUUID,
  type WrappedKey,
  type Argon2Params,
  MAX_FILE_SIZE,
  deriveWrappingKey, createPrivateKeyBackup, restorePrivateKey, DEFAULT_ARGON2_PARAMS,
} from './crypto';
import type { SharePermission } from './share-permissions';

const API_URL = process.env.NEXT_PUBLIC_API_URL || '';
// The local preview proxies this one storage bucket to avoid browser CORS errors.
function storageRequestUrl(url: string): string {
  if (API_URL !== '/api-proxy/') return url;
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'quantumvaultfresh-quantumvaultstoraged4f3428e-opgckhpdtyya.s3.us-east-1.amazonaws.com') return url;
  return `/storage-proxy${parsed.pathname}${parsed.search}`;
}

// ─── Type Definitions ────────────────────────────────────────────────────────

export interface FileRecord {
  fileId: string;
  ownerID?: string;
  /** Populated client-side by decrypting `encryptedMetadata`. */
  fileName?: string;
  fileSize: number;
  originalSize?: number;
  mimeType?: string;
  encryptedMetadata?: string;
  /** Base64-encoded owner key envelope (kemCT ‖ wrappedDEK) — see crypto.ts. */
  wrappedKey?: string;
  s3CiphertextKey?: string;
  s3WrappedKeyRef?: string;
  iv?: string; // base64-encoded AES-GCM IV (legacy)
  fileStatus: 'pending' | 'uploaded' | 'deleting';
  uploadTimestamp: string;
  modifiedAt?: string;
  lastAccessedAt?: string;
}

export interface SharedFile extends FileRecord { ownerEmail: string; permission: SharePermission; permissionVersion?: number; expiresAt?: number }
export interface ShareAccess { recipient: string; permission: 'view'; expiresAt?: number }

async function shareRequest(token: string, path: string, options: RequestInit = {}) {
  const response = await fetch(`${API_URL}${path}`, { ...options, headers: { ...getAuthHeader(token), ...options.headers } });
  if (!response.ok) { let message = 'Sharing is unavailable. Please try again.'; try { message = (await response.json()).error || message; } catch {} throw new Error(message); }
  return response.json();
}
export async function listFileShares(token: string, fileId: string): Promise<ShareAccess[]> {
  return (await shareRequest(token, `files/${encodeURIComponent(fileId)}/shares`)).shares;
}
export async function revokeFileShare(token: string, fileId: string, email: string) {
  await shareRequest(token, `files/${encodeURIComponent(fileId)}/shares`, { method: 'DELETE', body: JSON.stringify({ email }) });
}
export async function shareFileWithUser(token: string, fileId: string, email: string, expiresAt?: number) {
  const normalized = email.trim().toLowerCase();
  const recipient = await shareRequest(token, `shares/recipient?email=${encodeURIComponent(normalized)}`);
  const owned = await shareRequest(token, `files/${encodeURIComponent(fileId)}/download`);
  const { sessionPrivateKey } = await import('./session-keys');
  const dek = await unwrapDek(sessionPrivateKey(), deserializeWrappedKey(owned.wrappedKey), fileId);
  try {
    const wrappedKey = serializeWrappedKey(await wrapDekForRecipient(dek, base64ToUint8(recipient.publicKey), fileId));
    await shareRequest(token, `files/${encodeURIComponent(fileId)}/shares`, { method: 'POST', body: JSON.stringify({ email: normalized, permission: 'view', expiresAt, recipientPublicKey: recipient.publicKey, wrappedKey }) });
  } finally { zeroFill(dek); }
}
export async function fetchSharedFiles(token: string): Promise<SharedFile[]> {
  const records = (await shareRequest(token, 'shares/received')).shares as SharedFile[];
  const { sessionPrivateKey } = await import('./session-keys');
  return Promise.all(records.map(async record => (await resolveFileRecords([record], sessionPrivateKey(), deriveDeterministicUUID(record.ownerEmail)))[0] as SharedFile));
}
export async function fetchSentShareIds(token: string): Promise<string[]> {
  return (await shareRequest(token, 'shares/sent')).fileIds;
}

// ─── Auth Header ─────────────────────────────────────────────────────────────

function getAuthHeader(token: string) {
  return {
    'Authorization': `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

// ─── 1. Fetch User Salt ──────────────────────────────────────────────────────

export async function fetchUserSalt(
  email: string
): Promise<{ salt: string; argon2Params?: Argon2Params } | null> {
  try {
    const res = await fetch(`${API_URL}auth/salt?email=${encodeURIComponent(email)}`);
    if (!res.ok) {
      if (res.status === 404) return null;
      throw new Error('Failed to fetch salt');
    }
    const data = await res.json();
    return { salt: data.salt, argon2Params: data.argon2Params };
  } catch (error) {
    console.error('Error fetching salt:', error);
    return null;
  }
}

// ─── 2. User Registration (Zero-Knowledge) ──────────────────────────────────

export async function registerUser(
  email: string,
  authHash: string,
  salt: string,
  kyberPublicKey: string,
  encryptedPrivateKey: string,
  privateKeyNonce: string,
  argon2Params: Argon2Params,
  verificationCode: string,
  firstName?: string,
  lastName?: string,
  recoveryBackup?: import("./recovery-key").RecoveryBackup,
  recoveryVerifier?: string
): Promise<{ token: string; email: string }> {
  const res = await fetch(`${API_URL}auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      authHash,
      salt,
      kyberPublicKey,
      encryptedPrivateKey,
      privateKeyNonce,
      argon2Params,
      verificationCode,
      firstName,
      lastName,
      recoveryBackup,
      recoveryVerifier,
    }),
  });

  if (!res.ok) {
    const errorData = await res.json();
    throw new Error(errorData.error || 'Registration failed');
  }

  return res.json();
}

export async function requestVerificationCode(email: string): Promise<void> {
  const res = await fetch(`${API_URL}auth/request-verification`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email.trim().toLowerCase() }),
  });
  if (!res.ok) {
    let message = 'Could not send a verification code. Please try again.';
    try { message = (await res.json()).error || message; } catch { /* use fallback */ }
    throw new Error(message);
  }
}

// ─── 3. User Login (Zero-Knowledge) ─────────────────────────────────────────

export interface LoginResult {
  token: string; email: string; kyberPublicKey: string;
  encryptedPrivateKey: string; privateKeyNonce: string;
}
export interface SigninChallenge { requiresTwoFactor: true; challengeId: string; expiresIn: number; emailRequired?: boolean; authenticatorRequired?: boolean }
export type CompleteSigninChallenge = (challenge: SigninChallenge) => Promise<LoginResult>;

export async function verifySigninCode(challengeId: string, code: string, authenticatorCode?: string): Promise<LoginResult> {
  const res = await fetch(`${API_URL}auth/login`, {method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({action: 'verify', challengeId, code, ...(authenticatorCode ? {authenticatorCode} : {})})});
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Could not verify the code.');
  return data;
}

export async function loginUser(email: string, authHash: string, completeChallenge?: CompleteSigninChallenge, sessionToken?: string): Promise<LoginResult> {
  const res = await fetch(`${API_URL}auth/login`, {
    method: 'POST', headers: sessionToken ? getAuthHeader(sessionToken) : {'Content-Type': 'application/json'},
    body: JSON.stringify({ email, authHash, ...(sessionToken ? {action: 'reauthenticate'} : {}) }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Login failed');
  if (data.requiresTwoFactor) {
    if (!completeChallenge) throw new Error('Please sign in again to complete two-step verification.');
    return completeChallenge(data);
  }
  return data;
}

export async function twoStepSettings(token: string, data?: object): Promise<{emailEnabled?: boolean; authenticatorEnabled?: boolean; challengeId?: string; success?: boolean; provisioningUri?: string; backupCodes?: string[]; expiresIn?: number}> {
  const res = await fetch(`${API_URL}auth/two-step`, {
    method: data ? 'POST' : 'GET', headers: getAuthHeader(token), ...(data ? {body: JSON.stringify(data)} : {}),
  });
  const result = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(result.error || 'Two-step verification is not available yet.');
  return result;
}

// ─── 4. Get User Files ──────────────────────────────────────────────────────

export async function fetchUserFiles(token: string): Promise<FileRecord[]> {
  const files: FileRecord[] = [];
  let cursor: string | undefined;
  const seen = new Set<string>();
  do {
    const res = await fetch(`${API_URL}files${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`, { headers: getAuthHeader(token) });
    if (!res.ok) throw new Error('Failed to fetch files');
    const data = await res.json();
    files.push(...data.files);
    cursor = data.cursor;
    if (cursor && seen.has(cursor)) throw new Error('Server repeated a file-list cursor');
    if (cursor) seen.add(cursor);
  } while (cursor);
  return files;
}

/**
 * Decrypt each file's metadata locally so the UI can show filenames.
 *
 * The server stores only `encryptedMetadata` and the ML-KEM `wrappedKey`. We
 * unwrap each file's DEK with the user's in-memory private key, decrypt the
 * metadata, and immediately zero the DEK. No plaintext filename ever leaves the
 * browser.
 */
export async function resolveFileRecords(
  records: FileRecord[],
  kyberPrivateKey: Uint8Array,
  ownerId: string
): Promise<FileRecord[]> {
  return Promise.all(
    records.map(async (record) => {
      if (!record.encryptedMetadata || !record.wrappedKey) return record;

      let dek: Uint8Array | undefined;
      try {
        const wrappedKey = deserializeWrappedKey(record.wrappedKey);
        dek = await unwrapDek(kyberPrivateKey, wrappedKey, record.fileId);
        const metadata = await decryptMetadata(
          record.encryptedMetadata,
          dek,
          record.fileId,
          ownerId
        );
        return { ...record, fileName: metadata.fileName, originalSize: metadata.originalSize, mimeType: metadata.mimeType, modifiedAt: metadata.modifiedAt };
      } catch (error) {
        console.warn(`Could not decrypt metadata for file ${record.fileId}`, error);
        return { ...record, fileName: record.fileName || 'File unavailable' };
      } finally {
        if (dek) zeroFill(dek);
      }
    })
  );
}

// ─── 5. Encrypted Upload Pipeline (v1: ML-KEM + HKDF + AES-GCM + S3 Blob) ────

export type ProgressCallback = (percent: number, stage?: string) => void;

export async function uploadEncryptedFile(
  token: string,
  file: File,
  kyberPublicKey: Uint8Array,
  ownerId: string,
  _vaultKey?: CryptoKey, // Retained for positional compatibility with callers.
  onProgress?: ProgressCallback,
  signal?: AbortSignal,
  confirmInFolder?: (fileId: string) => Promise<void>,
  prepareFolder?: (fileId: string) => Promise<void>
): Promise<FileRecord> {
  const fileId = crypto.randomUUID();
  const checkCancelled = () => { if (signal?.aborted) throw new DOMException('Upload cancelled', 'AbortError'); };

  // 1. Read plaintext and encrypt client-side
  if (onProgress) onProgress(10, 'Compressing');
  if (file.size > MAX_FILE_SIZE) throw new Error(`Files must be ${MAX_FILE_SIZE / (1024 * 1024)} MB or smaller.`);
  const plaintext = await file.arrayBuffer();
  checkCancelled();

  if (onProgress) onProgress(25, 'Encrypting');
  const { blob, wrappedKey, dek, compressed, originalSize } = await encryptFile(
    plaintext,
    file.name,
    kyberPublicKey,
    fileId,
    ownerId
  );

  // 2. Encrypt metadata under a key derived from the file DEK, then drop the DEK.
  let encryptedMetadata = '';
  try {
    encryptedMetadata = await encryptMetadata(
      {
        fileName: file.name,
        modifiedAt: new Date().toISOString(),
        mimeType: file.type || 'application/octet-stream',
        originalSize,
        compressed,
      },
      dek,
      fileId,
      ownerId
    );
  } finally {
    zeroFill(dek);
  }
  checkCancelled();

  // 3. Create the v2 file record and request a pre-signed S3 PUT URL.
  if (onProgress) onProgress(40, 'Uploading');
  const wrappedKeyString = serializeWrappedKey(wrappedKey);

  // Persist the encrypted destination before creating a recoverable upload.
  await prepareFolder?.(fileId);
  checkCancelled();
  const res = await fetch(`${API_URL}files`, {
    method: 'POST',
    headers: getAuthHeader(token),
    body: JSON.stringify({
      fileId,
      fileSize: blob.length,
      encryptedMetadata,
      wrappedKey: wrappedKeyString,
    }),
  });

  if (!res.ok) {
    let message = 'Failed to create file record';
    try {
      const errorData = await res.json();
      if (errorData?.error) message = errorData.error;
    } catch {
      // Keep the generic message.
    }
    throw new Error(message);
  }

  const data = await res.json();
  const uploadUrl: string = data.uploadUrl || data.url || data.ciphertextUrl;
  if (!uploadUrl) throw new Error('Server did not return an upload URL');

  try {
  checkCancelled();
  // 4. PUT the blob to S3 (Content-Type: application/octet-stream)
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', storageRequestUrl(uploadUrl), true);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');

    if (onProgress) {
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          const pct = 40 + (event.loaded / event.total) * 55;
          onProgress(Math.round(pct), 'Uploading');
        }
      };
    }

    xhr.onload = () => (xhr.status === 200 ? resolve() : reject(new Error(`S3 upload failed: ${xhr.status}`)));
    xhr.onerror = () => reject(new Error('S3 upload error'));
    xhr.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'));
    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(blob);
  });

  } catch (error) {
    // Best-effort cleanup applies only before confirmation was attempted.
    try { await deleteFile(token, fileId); } catch { /* leave pending for retry */ }
    throw error;
  }

  if (signal?.aborted) {
    try { await deleteFile(token, fileId); } catch { /* leave pending for retry */ }
    throw new DOMException('Upload cancelled', 'AbortError');
  }

  // 5. POST /files/{fileId}/confirm. An ambiguous response must not delete
  // a file that may already have been successfully confirmed.
  if (confirmInFolder) {
    await confirmInFolder(fileId);
  } else {
  const confirmRes = await fetch(`${API_URL}files/${fileId}/confirm`, {
    method: 'POST',
    headers: getAuthHeader(token),
  });

  if (!confirmRes.ok) {
    let message = 'Failed to confirm upload';
    try {
      const errorData = await confirmRes.json();
      if (errorData?.error) message = errorData.error;
    } catch {
      // Keep the generic message.
    }
    throw new Error(message);
  }

  }

  if (onProgress) onProgress(100, 'Done');

  return {
    fileId,
    ownerID: ownerId,
    fileName: file.name,
    fileSize: blob.length,
    encryptedMetadata,
    wrappedKey: wrappedKeyString,
    fileStatus: 'uploaded',
    uploadTimestamp: new Date().toISOString(),
  };
}

// ─── 6. Delete File ─────────────────────────────────────────────────────────

export async function deleteFile(token: string, fileId: string): Promise<void> {
  let res = await fetch(`${API_URL}files/${fileId}`, {
    method: 'DELETE',
    headers: getAuthHeader(token),
  });

  if (!res.ok) {
    // Compatibility for older API deployments.
    res = await fetch(`${API_URL}files/delete`, {
      method: 'POST',
      headers: getAuthHeader(token),
      body: JSON.stringify({ fileId }),
    });
  }

  if (!res.ok) {
    throw new Error('Failed to delete file');
  }
}

// ─── 7. Encrypted Download Pipeline (v1: Fetch blob + decryptFile + metadata) ─

export async function getDecryptedFileBuffer(
  token: string,
  fileId: string,
  defaultFileName: string,
  kyberPrivateKey: Uint8Array,
  ownerId: string,
  _vaultKey?: CryptoKey, // Retained for positional compatibility with callers.
  encryptedMetadataStr?: string,
  shareKey?: WrappedKey,
  folderId?: string
): Promise<{ data: Uint8Array; fileName: string; mimeType: string }> {
  // 1. GET /files/{fileId}/download -> pre-signed GET URL + encrypted metadata.
  let downloadUrl = '';
  let metaStr = encryptedMetadataStr;
  let serverWrappedKey: WrappedKey | undefined;

  const folderQuery = folderId ? `?folderId=${encodeURIComponent(folderId)}` : '';
  let res = await fetch(`${API_URL}files/${encodeURIComponent(fileId)}/download${folderQuery}`, {
    method: 'GET',
    headers: getAuthHeader(token),
  });

  if (!res.ok && !folderId) {
    // Compatibility for older API deployments.
    res = await fetch(`${API_URL}files/download-url`, {
      method: 'POST',
      headers: getAuthHeader(token),
      body: JSON.stringify({ fileId }),
    });
  }

  if (!res.ok) {
    let message = 'Failed to get download URL';
    try {
      const errorData = await res.json();
      if (errorData?.error) message = errorData.error;
    } catch {
      // Keep the generic message.
    }
    throw new Error(message);
  }

  const data = await res.json();
  downloadUrl = data.downloadUrl || data.url || data.ciphertextUrl;
  if (data.encryptedMetadata) metaStr = data.encryptedMetadata;
  if (data.wrappedKey) serverWrappedKey = deserializeWrappedKey(data.wrappedKey);

  if (!downloadUrl) {
    throw new Error('No download URL available');
  }

  // 2. Fetch the encrypted blob from S3.
  const blobRes = await fetch(storageRequestUrl(downloadUrl));
  if (!blobRes.ok) throw new Error('Failed to download encrypted file from S3');
  const blob = new Uint8Array(await blobRes.arrayBuffer());

  // 3. Client-side decrypt: ML-KEM unwraps the DEK, AES-GCM decrypts the data.
  const { plaintext, dek } = await decryptFile(
    blob,
    kyberPrivateKey,
    fileId,
    ownerId,
    shareKey ?? serverWrappedKey
  );

  // 4. Decrypt metadata with the same DEK, then drop the DEK.
  let fileName = defaultFileName;
  let mimeType = 'application/octet-stream';

  try {
    if (metaStr) {
      const meta = await decryptMetadata(metaStr, dek, fileId, ownerId);
      fileName = meta.fileName;
      mimeType = meta.mimeType;
    }
  } finally {
    zeroFill(dek);
  }

  return {
    data: plaintext,
    fileName,
    mimeType,
  };
}

export async function downloadEncryptedFile(
  token: string,
  fileId: string,
  defaultFileName: string,
  kyberPrivateKey: Uint8Array,
  ownerId: string,
  vaultKey?: CryptoKey,
  encryptedMetadataStr?: string,
  folderId?: string
): Promise<void> {
  const { data, fileName, mimeType } = await getDecryptedFileBuffer(
    token,
    fileId,
    defaultFileName,
    kyberPrivateKey,
    ownerId,
    vaultKey,
    encryptedMetadataStr,
    undefined,
    folderId
  );

  const fileBlob = new Blob([data as any], { type: mimeType });
  const url = URL.createObjectURL(fileBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}



export async function verifyCurrentPassword(email: string, password: string, token?: string): Promise<void> {
  const account = await fetchUserSalt(email);
  if (!account) throw new Error('Could not load account parameters');
  const current = await deriveWrappingKey(password, account.salt, account.argon2Params || DEFAULT_ARGON2_PARAMS);
  const backup = await loginUser(email, current.authKey, undefined, token);
  const privateKey = await restorePrivateKey(backup.encryptedPrivateKey, backup.privateKeyNonce, current.wrappingKey);
  zeroFill(privateKey);
}

export async function requestPasswordChangeCode(token: string, email: string, currentPassword: string): Promise<void> {
  const account = await fetchUserSalt(email);
  if (!account) throw new Error('Could not load account parameters');
  const current = await deriveWrappingKey(currentPassword, account.salt, account.argon2Params || DEFAULT_ARGON2_PARAMS);
  const response = await fetch(`${API_URL}auth/request-verification`, {
    method: 'POST', headers: getAuthHeader(token),
    body: JSON.stringify({purpose: 'change-password', currentAuthHash: current.authKey}),
  });
  if (!response.ok) throw new Error((await response.json()).error || 'Could not send verification code');
}

export interface PasswordChangeResult {
  /** True only when the server confirmed that sessions on other devices were ended. */
  otherSessionsSignedOut: boolean;
  /** Replacement token for this device, issued when other sessions were signed out. */
  token?: string;
}

export async function changePassword(token: string, email: string, currentPassword: string, newPassword: string, verificationCode: string, signOutOtherSessions = false): Promise<PasswordChangeResult> {
  const { passwordPolicyError } = await import('./password-policy');
  const policyError = passwordPolicyError(newPassword);
  if (policyError) throw new Error(policyError);
  const account = await fetchUserSalt(email);
  if (!account) throw new Error('Could not load account parameters');
  const current = await deriveWrappingKey(currentPassword, account.salt, account.argon2Params || DEFAULT_ARGON2_PARAMS);
  const backup = await loginUser(email, current.authKey, undefined, token);
  const privateKey = await restorePrivateKey(backup.encryptedPrivateKey, backup.privateKeyNonce, current.wrappingKey);
  try {
    const salt = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
    const next = await deriveWrappingKey(newPassword, salt, DEFAULT_ARGON2_PARAMS);
    const encrypted = await createPrivateKeyBackup(privateKey, next.wrappingKey);
    const response = await fetch(`${API_URL}auth/change-password`, {
      method: 'POST', headers: getAuthHeader(token), body: JSON.stringify({
        currentAuthHash: current.authKey, authHash: next.authKey, salt,
        encryptedPrivateKey: encrypted.backup, privateKeyNonce: encrypted.nonce, argon2Params: DEFAULT_ARGON2_PARAMS, verificationCode, signOutOtherSessions,
      }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Password change failed');
    // A server without this feature returns no token; the current token then remains valid.
    const replacement = result.otherSessionsSignedOut === true && typeof result.token === 'string' ? result.token : undefined;
    return { otherSessionsSignedOut: !!replacement, token: replacement };
  } finally { zeroFill(privateKey); }
}

export async function renameEncryptedFile(token: string, fileId: string, name: string, privateKey: Uint8Array, ownerId: string): Promise<void> {
  if (!name.trim() || name.length > 255) throw new Error('Use a filename between 1 and 255 characters');
  const response = await fetch(`${API_URL}files/${encodeURIComponent(fileId)}/download`, { headers: getAuthHeader(token) });
  if (!response.ok) throw new Error('Could not load file metadata');
  const record = await response.json();
  const dek = await unwrapDek(privateKey, deserializeWrappedKey(record.wrappedKey), fileId);
  try {
    const metadata = await decryptMetadata(record.encryptedMetadata, dek, fileId, ownerId);
    metadata.fileName = name.trim();
    metadata.modifiedAt = new Date().toISOString();
    const encryptedMetadata = await encryptMetadata(metadata, dek, fileId, ownerId);
    const updated = await fetch(`${API_URL}files/${encodeURIComponent(fileId)}/metadata`, {
      method: 'POST', headers: getAuthHeader(token),
      body: JSON.stringify({ encryptedMetadata, previousMetadata: record.encryptedMetadata }),
    });
    if (!updated.ok) throw new Error((await updated.json()).error || 'Rename failed');
  } finally { zeroFill(dek); }
}


// UI-facing operations keep the unlocked private key within the service layer.
export async function resolveSessionFileRecords(records: FileRecord[], ownerId: string) {
  const { sessionPrivateKey } = await import('./session-keys');
  return resolveFileRecords(records, sessionPrivateKey(), ownerId);
}
export async function downloadSessionFile(token: string, fileId: string, name: string, ownerId: string, folderId?: string) {
  const { sessionPrivateKey } = await import('./session-keys');
  return downloadEncryptedFile(token, fileId, name, sessionPrivateKey(), ownerId, undefined, undefined, folderId);
}
export async function previewSessionFile(token: string, fileId: string, name: string, ownerId: string, folderId?: string) {
  const { sessionPrivateKey } = await import('./session-keys');
  return getDecryptedFileBuffer(token, fileId, name, sessionPrivateKey(), ownerId, undefined, undefined, undefined, folderId);
}
export async function renameSessionFile(token: string, fileId: string, name: string, ownerId: string) {
  const { sessionPrivateKey } = await import('./session-keys');
  return renameEncryptedFile(token, fileId, name, sessionPrivateKey(), ownerId);
}
