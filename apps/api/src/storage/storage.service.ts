import { DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Injectable } from '@nestjs/common';
import { promises as fs } from 'fs';
import * as net from 'net';
import * as path from 'path';
import { CryptoService } from '../common/crypto.service';
import { AppError } from '../common/http';
import { loadEnv } from '../config/env';

export type ScanVerdict = 'CLEAN' | 'INFECTED' | 'SKIPPED' | 'ERROR';

/** Allowed upload types, verified by magic bytes — the client-declared MIME type is never trusted. */
const SIGNATURES: { mime: string; ext: string[]; test: (b: Buffer) => boolean }[] = [
  { mime: 'image/png', ext: ['png'], test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: 'image/jpeg', ext: ['jpg', 'jpeg'], test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/gif', ext: ['gif'], test: (b) => b.subarray(0, 4).toString('latin1') === 'GIF8' },
  { mime: 'image/webp', ext: ['webp'], test: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
  { mime: 'application/pdf', ext: ['pdf'], test: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-' },
  { mime: 'video/mp4', ext: ['mp4', 'mov', 'm4v'], test: (b) => b.subarray(4, 8).toString('latin1') === 'ftyp' },
  { mime: 'application/zip', ext: ['zip', 'docx', 'xlsx', 'pptx', 'ai', 'indd'], test: (b) => b[0] === 0x50 && b[1] === 0x4b && (b[2] === 0x03 || b[2] === 0x05) },
  { mime: 'image/vnd.adobe.photoshop', ext: ['psd'], test: (b) => b.subarray(0, 4).toString('latin1') === '8BPS' },
  { mime: 'application/postscript', ext: ['eps', 'ai'], test: (b) => b.subarray(0, 4).toString('latin1') === '%!PS' },
];

export function detectFileType(buffer: Buffer, fileName: string): { mime: string } | null {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  for (const sig of SIGNATURES) if (sig.test(buffer) && sig.ext.includes(ext)) return { mime: sig.mime };
  // SVG is text: accept only when it parses as SVG and contains no active content.
  if (ext === 'svg') {
    const text = buffer.subarray(0, 512_000).toString('utf8');
    if (/<svg[\s>]/i.test(text) && !/<script|on\w+\s*=|javascript:|<foreignObject/i.test(text)) return { mime: 'image/svg+xml' };
  }
  return null;
}

@Injectable()
export class StorageService {
  private readonly env = loadEnv();
  private readonly s3?: S3Client;
  private readonly s3Public?: S3Client;

  constructor(private readonly crypto: CryptoService) {
    if (this.env.STORAGE_DRIVER === 's3') {
      const base = {
        region: this.env.S3_REGION,
        forcePathStyle: this.env.S3_FORCE_PATH_STYLE,
        credentials: this.env.S3_ACCESS_KEY ? { accessKeyId: this.env.S3_ACCESS_KEY, secretAccessKey: this.env.S3_SECRET_KEY ?? '' } : undefined,
      };
      this.s3 = new S3Client({ ...base, endpoint: this.env.S3_ENDPOINT });
      // Presigned URLs must be signed for the host the browser will call.
      this.s3Public = new S3Client({ ...base, endpoint: this.env.S3_PUBLIC_ENDPOINT ?? this.env.S3_ENDPOINT });
    }
  }

  private localPath(key: string) {
    const root = path.resolve(this.env.STORAGE_LOCAL_DIR);
    const full = path.resolve(root, key);
    if (!full.startsWith(root + path.sep)) throw new AppError(400, 'INVALID_KEY', 'Invalid storage key');
    return full;
  }

  async put(key: string, body: Buffer, contentType: string) {
    if (this.s3) {
      await this.s3.send(new PutObjectCommand({ Bucket: this.env.S3_BUCKET, Key: key, Body: body, ContentType: contentType, ServerSideEncryption: undefined }));
      return;
    }
    const file = this.localPath(key);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, body);
  }

  async get(key: string): Promise<Buffer> {
    if (this.s3) {
      const out = await this.s3.send(new GetObjectCommand({ Bucket: this.env.S3_BUCKET, Key: key }));
      return Buffer.from(await out.Body!.transformToByteArray());
    }
    return fs.readFile(this.localPath(key));
  }

  async delete(key: string) {
    if (this.s3) await this.s3.send(new DeleteObjectCommand({ Bucket: this.env.S3_BUCKET, Key: key }));
    else await fs.rm(this.localPath(key), { force: true });
  }

  /** Short-lived signed URL. Objects are never publicly readable. */
  async signedUrl(key: string, opts: { fileName?: string; contentType?: string; inline?: boolean; ttlSeconds?: number } = {}): Promise<string> {
    const ttl = opts.ttlSeconds ?? this.env.SIGNED_URL_TTL_SECONDS;
    const safeName = (opts.fileName ?? 'file').replace(/[^\w.\- ]/g, '_');
    const disposition = `${opts.inline ? 'inline' : 'attachment'}; filename="${safeName}"`;
    if (this.s3Public) {
      return getSignedUrl(this.s3Public, new GetObjectCommand({ Bucket: this.env.S3_BUCKET, Key: key, ResponseContentDisposition: disposition, ResponseContentType: opts.contentType }), { expiresIn: ttl });
    }
    const exp = Math.floor(Date.now() / 1000) + ttl;
    const params = new URLSearchParams({ key, exp: String(exp), name: safeName, type: opts.contentType ?? 'application/octet-stream', inline: opts.inline ? '1' : '0' });
    params.set('sig', this.signLocal(params));
    return `${this.env.API_PUBLIC_URL}/api/v1/files/local?${params}`;
  }

  private signLocal(params: URLSearchParams) {
    const secret = this.env.STORAGE_SIGNING_SECRET;
    if (!secret) throw new Error('STORAGE_SIGNING_SECRET is required for the local storage driver');
    return this.crypto.hmac(secret, ['key', 'exp', 'name', 'type', 'inline'].map((k) => params.get(k)).join('\n'));
  }

  /** Validates a local-driver signed URL and returns the file. */
  async readLocalSigned(query: Record<string, string>) {
    if (this.s3) throw new AppError(404, 'NOT_FOUND', 'Not found');
    const params = new URLSearchParams(query);
    const sig = params.get('sig') ?? '';
    if (!this.crypto.safeEqual(sig, this.signLocal(params)) || Number(params.get('exp')) < Date.now() / 1000) throw new AppError(403, 'URL_EXPIRED', 'This link is invalid or has expired');
    return { body: await this.get(params.get('key')!), name: params.get('name')!, type: params.get('type')!, inline: params.get('inline') === '1' };
  }

  async health(): Promise<boolean> {
    try {
      if (this.s3) await this.s3.send(new HeadBucketCommand({ Bucket: this.env.S3_BUCKET }));
      else await fs.mkdir(path.resolve(this.env.STORAGE_LOCAL_DIR), { recursive: true });
      return true;
    } catch {
      return false;
    }
  }

  /** Streams the buffer to clamd (INSTREAM). Returns SKIPPED when no scanner is configured. */
  async scan(buffer: Buffer): Promise<ScanVerdict> {
    if (!this.env.CLAMAV_HOST) return 'SKIPPED';
    return new Promise<ScanVerdict>((resolve) => {
      const socket = net.createConnection({ host: this.env.CLAMAV_HOST!, port: this.env.CLAMAV_PORT });
      let reply = '';
      const done = (v: ScanVerdict) => { socket.destroy(); resolve(v); };
      socket.setTimeout(60_000, () => done('ERROR'));
      socket.on('error', () => done('ERROR'));
      socket.on('data', (d) => (reply += d.toString()));
      socket.on('end', () => done(/\bOK\b/.test(reply) && !/FOUND/.test(reply) ? 'CLEAN' : /FOUND/.test(reply) ? 'INFECTED' : 'ERROR'));
      socket.on('connect', () => {
        socket.write('zINSTREAM\0');
        for (let i = 0; i < buffer.length; i += 65536) {
          const chunk = buffer.subarray(i, i + 65536);
          const len = Buffer.alloc(4);
          len.writeUInt32BE(chunk.length);
          socket.write(len);
          socket.write(chunk);
        }
        socket.write(Buffer.alloc(4));
      });
    });
  }
}
