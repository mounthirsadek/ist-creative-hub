import { Injectable } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { loadEnv } from '../config/env';

/**
 * AES-256-GCM envelope for secrets at rest (provider API keys, TOTP secrets).
 * Ciphertext format: `v<keyVersion>.<iv>.<tag>.<data>` (base64url parts).
 * Rotation: add a new higher-numbered key to ENCRYPTION_KEYS, then run the re-encrypt admin action.
 */
@Injectable()
export class CryptoService {
  private readonly keys = new Map<number, Buffer>();
  private readonly current: number;

  constructor() {
    for (const entry of loadEnv().ENCRYPTION_KEYS.split(',').map((s) => s.trim()).filter(Boolean)) {
      const idx = entry.indexOf(':');
      const version = Number(entry.slice(0, idx));
      const key = Buffer.from(entry.slice(idx + 1), 'base64');
      if (!Number.isInteger(version) || key.length !== 32) {
        throw new Error('ENCRYPTION_KEYS entries must be `<int>:<base64 of 32 bytes>`');
      }
      this.keys.set(version, key);
    }
    if (!this.keys.size) throw new Error('ENCRYPTION_KEYS is empty');
    this.current = Math.max(...this.keys.keys());
  }

  get currentKeyVersion() {
    return this.current;
  }

  encrypt(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.keys.get(this.current)!, iv);
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return ['v' + this.current, iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join('.');
  }

  decrypt(envelope: string): string {
    const [v, iv, tag, data] = envelope.split('.');
    const key = this.keys.get(Number(v?.slice(1)));
    if (!key || !iv || !tag || data === undefined) throw new Error('Unable to decrypt secret: unknown key version or malformed value');
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
  }

  keyVersionOf(envelope: string): number {
    return Number(envelope.split('.')[0].slice(1));
  }

  sha256(value: string | Buffer): string {
    return createHash('sha256').update(value).digest('hex');
  }

  hmac(secret: string, value: string): string {
    return createHmac('sha256', secret).update(value).digest('base64url');
  }

  safeEqual(a: string, b: string): boolean {
    const ab = Buffer.from(a);
    const bb = Buffer.from(b);
    return ab.length === bb.length && timingSafeEqual(ab, bb);
  }

  randomToken(bytes = 32): string {
    return randomBytes(bytes).toString('base64url');
  }
}
