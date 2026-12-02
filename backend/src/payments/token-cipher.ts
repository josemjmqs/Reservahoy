import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

// Cifra los tokens de Mercado Pago que se guardan en la base (AES-256-GCM): un
// respaldo o una copia de la base no alcanza para cobrar a nombre de un negocio.
// Guardado: "v1.<iv>.<etiqueta>.<texto cifrado>", cada parte en base64url
const VERSION = 'v1';

// PAYMENTS_ENC_KEY: 32 bytes en base64
// (node -e "console.log(require('crypto').randomBytes(32).toString('base64'))")
export function parseEncryptionKey(value: string | undefined): Buffer | null {
  if (!value) return null;
  const key = Buffer.from(value.trim(), 'base64');
  return key.length === 32 ? key : null;
}

export function encryptToken(key: Buffer, text: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const parts = [iv, cipher.getAuthTag(), data];
  return [VERSION, ...parts.map((p) => p.toString('base64url'))].join('.');
}

// Lanza si la clave no es la misma o si el texto fue alterado
export function decryptToken(key: Buffer, stored: string): string {
  const [version, iv, tag, data] = stored.split('.');
  if (version !== VERSION || !iv || !tag || !data) {
    throw new Error('Token cifrado con un formato desconocido');
  }
  const decipher = createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(iv, 'base64url'),
    { authTagLength: 16 },
  );
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(data, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}
