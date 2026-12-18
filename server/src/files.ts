// Pictures and documents that staff upload. They are kept as files in server/uploads (never in the
// database, which would grow too big), under a random name, so nobody can guess one.
// server/uploads is not part of the code: back it up together with the database.

import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import express, { type Response } from 'express';
import { HttpError } from './validate.js';

const FOLDER = process.env.UPLOADS_DIR ?? fileURLToPath(new URL('../uploads/', import.meta.url));

// The kinds we accept, recognised by the first bytes of the file: what someone calls it ("photo.jpg")
// says nothing about what is really inside.
const KINDS = [
  { type: 'image/jpeg', extension: 'jpg', starts: (data: Buffer) => data.subarray(0, 3).toString('hex') === 'ffd8ff' },
  { type: 'image/png', extension: 'png', starts: (data: Buffer) => data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' },
  {
    type: 'image/webp',
    extension: 'webp',
    starts: (data: Buffer) => data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP',
  },
  { type: 'application/pdf', extension: 'pdf', starts: (data: Buffer) => data.toString('latin1', 0, 5) === '%PDF-' },
];

// Put this in front of an address that receives a file: the file is then in req.body as it is.
export const receiveFile = express.raw({ type: () => true, limit: '8mb' });

// Saves what was uploaded and gives back its name in the uploads folder.
export async function saveFile(data: unknown, allow: 'images' | 'images and pdf'): Promise<{ name: string; type: string }> {
  if (!Buffer.isBuffer(data) || data.length === 0) throw new HttpError(400, 'Choose a file');
  const kind = KINDS.find((item) => item.starts(data));
  if (!kind || (allow === 'images' && !kind.type.startsWith('image/'))) {
    throw new HttpError(400, allow === 'images' ? 'Choose a JPG, PNG or WEBP picture' : 'Choose a picture or a PDF file');
  }
  const name = `${randomUUID()}.${kind.extension}`;
  await mkdir(FOLDER, { recursive: true });
  await writeFile(`${FOLDER}/${name}`, data);
  return { name, type: kind.type };
}

export async function deleteFile(name: string) {
  await rm(`${FOLDER}/${name}`, { force: true });
}

// Sends a stored file. "nosniff" makes the browser believe the type we say, whatever is inside.
export async function sendFile(res: Response, name: string) {
  const data = await readFile(`${FOLDER}/${name}`).catch(() => null);
  if (!data) throw new HttpError(404, 'File not found');
  const kind = KINDS.find((item) => name.endsWith(`.${item.extension}`));
  res.set('X-Content-Type-Options', 'nosniff');
  res.type(kind?.type ?? 'application/octet-stream').send(data);
}
