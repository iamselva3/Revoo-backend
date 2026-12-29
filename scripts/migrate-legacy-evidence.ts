import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

const folders = ['requests', 'payments'];
const validKey = /^uploads\/(requests|payments)\/[a-z0-9_-]{1,120}\.(jpg|jpeg|png|gif|webp|avif)$/i;
const mediaFields = {
  buybackrequests: ['photoUrls'], deviceimages: ['imageUrl', 'thumbnailUrl'],
  inspections: ['evidencePhotoUrls'], doorstepchecks: ['photoUrls'], payments: ['paymentProofUrl'],
};
type ObjectData = { bytes: Buffer; contentType?: string };
type Store = {
  list(): Promise<string[]>;
  read(key: string): Promise<ObjectData | undefined>;
  writeNew(key: string, data: ObjectData): Promise<void>;
};
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const absent = (error: any) => ['ENOENT', 'NoSuchKey', 'NotFound'].includes(error.code || error.name);

function localStore(root: string): Store {
  const read = async (key: string) => {
    const file = path.join(root, key);
    try {
      const actual = await fs.realpath(file);
      const stat = await fs.stat(actual);
      if (actual !== file || !stat.isFile() || stat.size > 12 * 1024 * 1024) throw new Error('Unexpected local object.');
      return { bytes: await fs.readFile(file) };
    } catch (error) { if (!absent(error)) throw error; }
  };
  return {
    async list() {
      const keys: string[] = [];
      for (const folder of folders) {
        const dir = path.join(root, 'uploads', folder);
        const entries = await fs.readdir(dir).catch(error => { if (absent(error)) return []; throw error; });
        keys.push(...entries.map(name => 'uploads/' + folder + '/' + name));
      }
      return keys;
    },
    read,
    async writeNew(key, { bytes }) {
      const file = path.join(root, key);
      const dir = path.dirname(file);
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      if (await fs.realpath(dir) !== dir) throw new Error('Unexpected destination directory.');
      const temporary = await fs.mkdtemp(path.join(dir, '.migration-'));
      try {
        const payload = path.join(temporary, 'payload');
        await fs.writeFile(payload, bytes, { mode: 0o600 });
        await fs.link(payload, file);
      } finally {
        await fs.unlink(path.join(temporary, 'payload')).catch(error => { if (!absent(error)) throw error; });
        await fs.rmdir(temporary);
      }
    },
  };
}

function r2Store(client: S3Client, bucket: string): Store {
  return {
    async list() {
      const keys: string[] = [];
      for (const folder of folders) {
        let token: string | undefined;
        do {
          const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: 'uploads/' + folder + '/', ContinuationToken: token }));
          keys.push(...(page.Contents ?? []).flatMap(item => item.Key ? [item.Key] : []));
          token = page.NextContinuationToken;
        } while (token);
      }
      return keys;
    },
    async read(key) {
      try {
        const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        if (!object.Body || (object.ContentLength ?? 0) > 12 * 1024 * 1024) throw new Error('Unexpected evidence object size.');
        return { bytes: Buffer.from(await object.Body.transformToByteArray()), contentType: object.ContentType };
      } catch (error) { if (!absent(error)) throw error; }
    },
    async writeNew(key, { bytes, contentType }) {
      await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: bytes,
        ContentType: contentType, CacheControl: 'private, no-store', IfNoneMatch: '*' }));
    },
  };
}

async function referencedKeys(uri: string | undefined) {
  const keys = new Set<string>();
  const external: { collection: string; id: string; field: string }[] = [];
  if (!uri) return { keys, external, inventoried: false };
  const connection = await mongoose.createConnection(uri, { autoCreate: false, autoIndex: false }).asPromise();
  try {
    for (const [collection, fields] of Object.entries(mediaFields)) {
      const projection = Object.fromEntries(fields.map(field => [field, 1]));
      for await (const row of connection.collection(collection).find({}, { projection })) {
        for (const field of fields) {
          for (const value of [row[field]].flat()) {
            if (typeof value !== 'string' || !value || value.startsWith('/api/v1/evidence/')) continue;
            try {
              const url = new URL(value, 'https://local.invalid');
              const key = url.pathname.slice(1);
              if (validKey.test(key)) { keys.add(key); continue; }
            } catch { /* Count malformed or off-site references without logging their contents. */ }
            external.push({ collection, id: String(row._id), field });
          }
        }
      }
    }
  } finally { await connection.close(); }
  return { keys, external, inventoried: true };
}

async function main() {
  const args = process.argv.slice(2);
  const [kind, sourceName, destinationName] = args;
  const mode = args[3] ?? '--dry-run';
  const origins = args.slice(4).map(value => {
    const origin = new URL(value);
    if (origin.protocol !== 'https:' || value !== origin.origin) throw new Error('Use explicit HTTPS origins.');
    return origin.origin;
  });
  if (!['local', 'r2'].includes(kind) || !sourceName || !destinationName ||
    !['--dry-run', '--copy', '--verify', '--verify-cutover'].includes(mode) ||
    (mode === '--verify-cutover') !== (origins.length > 0)) {
    throw new Error('Usage: tsx scripts/migrate-legacy-evidence.ts local|r2 SOURCE DESTINATION [--dry-run|--copy|--verify|--verify-cutover HTTPS_ORIGIN ...]');
  }
  let source: Store;
  let destination: Store;
  if (kind === 'local') {
    const a = await fs.realpath(sourceName);
    const b = await fs.realpath(destinationName);
    const key = (value: string) => process.platform === 'win32' ? value.toLowerCase() : value;
    if (key(a) === key(b) || key(b).startsWith(key(a) + path.sep) || key(a).startsWith(key(b) + path.sep)) {
      throw new Error('Source and private destination must be disjoint directories.');
    }
    source = localStore(a);
    destination = localStore(b);
  } else {
    const account = process.env.EVIDENCE_R2_ACCOUNT_ID;
    if (!account || !/^[a-f0-9]{32}$/i.test(account) || sourceName === destinationName) throw new Error('Set an R2 account and two distinct buckets.');
    const client = new S3Client({ region: 'auto', endpoint: 'https://' + account + '.r2.cloudflarestorage.com' });
    source = r2Store(client, sourceName);
    destination = r2Store(client, destinationName);
  }
  const inventory = await referencedKeys(process.env.EVIDENCE_INVENTORY_MONGO_URI);
  const keys = [...new Set([...await source.list(), ...inventory.keys])].sort();
  const result = { inventory: inventory.inventoried, keys: keys.length, externalReferences: inventory.external.length,
    copied: 0, verified: 0, missing: 0, conflicts: 0, unsupported: 0, publicCheckFailed: 0 };
  const manifest: { key: string; sha256?: string }[] = [];
  for (const key of keys) {
    const entry: { key: string; sha256?: string } = { key };
    manifest.push(entry);
    if (!validKey.test(key)) { result.unsupported++; continue; }
    const from = await source.read(key);
    const to = await destination.read(key);
    if (!from) { result.missing++; continue; }
    const digest = sha256(from.bytes);
    entry.sha256 = digest;
    if (to && sha256(to.bytes) !== digest) { result.conflicts++; continue; }
    if (to) result.verified++;
    else if (mode === '--copy') {
      await destination.writeNew(key, from);
      const copy = await destination.read(key);
      if (!copy || sha256(copy.bytes) !== digest) throw new Error('Copy verification failed.');
      result.copied++;
      result.verified++;
    } else result.missing++;
    for (const origin of origins) {
      const response = await fetch(new URL('/' + key, origin), { headers: { Range: 'bytes=0-0', 'Cache-Control': 'no-cache' },
        redirect: 'manual', signal: AbortSignal.timeout(10000) });
      await response.body?.cancel();
      if (![403, 404, 410].includes(response.status)) result.publicCheckFailed++;
    }
  }
  if (process.env.EVIDENCE_MANIFEST_FILE) {
    await fs.writeFile(process.env.EVIDENCE_MANIFEST_FILE,
      JSON.stringify({ result, objects: manifest, externalReferences: inventory.external }, null, 2), { flag: 'wx', mode: 0o600 });
  }
  console.log(JSON.stringify(result));
  if (result.conflicts || result.unsupported || (mode !== '--dry-run' && (result.missing || result.publicCheckFailed))) process.exitCode = 1;
}
main().catch(error => { console.error('Evidence migration stopped:', error.code || error.name); process.exitCode = 1; });
