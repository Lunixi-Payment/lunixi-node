'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { ApiError, ConfigurationError } = require('../errors');

/**
 * Bulk screening file upload, the parts `SanctionClient.uploadBatchFile()`
 * runs outside the gateway: reading the file, its sha256, and the PUT of each
 * part to the signed storage URL the upload session returned.
 */

const UPLOAD_URL_PROTOCOLS = ['https:', 'http:'];

/** Content type per accepted file extension (the sanction service reads the extension). */
const BATCH_FILE_CONTENT_TYPES = Object.freeze({
  csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
});

/**
 * Opens the file to upload: a path, a Buffer / Uint8Array / ArrayBuffer, or a
 * readable stream (any async iterable of chunks, read to the end first: the
 * session needs the size and the sha256 before the first byte is sent).
 *
 * Resolves with `{ declaration, bytes, read(offset, length), close() }`;
 * `declaration` is the upload-session body `{ fileName, contentType, bytes, sha256 }`.
 */
async function openUploadSource({ file, fileName, contentType } = {}) {
  if (typeof file === 'string') return openPath(file, fileName, contentType);
  const bytes = await toBytes(file);
  if (bytes.byteLength === 0) throw new ConfigurationError('The batch file is empty.');
  const name = requireFileName(fileName);
  return {
    declaration: declaration(name, contentType, bytes.byteLength, crypto.createHash('sha256').update(bytes).digest('hex')),
    bytes: bytes.byteLength,
    read: async (offset, length) => bytes.subarray(offset, offset + length),
    close: async () => {},
  };
}

async function openPath(filePath, fileName, contentType) {
  let stat;
  try {
    stat = await fs.promises.stat(filePath);
  } catch (error) {
    throw new ConfigurationError(`The batch file ${JSON.stringify(filePath)} cannot be read (${error.code || error.message}). Pass file contents as a Buffer.`);
  }
  if (!stat.isFile() || stat.size === 0) throw new ConfigurationError(`The batch file ${JSON.stringify(filePath)} is not a non-empty file.`);
  const name = requireFileName(fileName ?? path.basename(filePath));
  const sha256 = await hashFile(filePath);
  const handle = await fs.promises.open(filePath, 'r');
  return {
    declaration: declaration(name, contentType, stat.size, sha256),
    bytes: stat.size,
    read: async (offset, length) => {
      const buffer = Buffer.alloc(length);
      let filled = 0;
      while (filled < length) {
        const { bytesRead } = await handle.read(buffer, filled, length - filled, offset + filled);
        if (bytesRead === 0) throw new ConfigurationError('The batch file became shorter while it was being uploaded.');
        filled += bytesRead;
      }
      return buffer;
    },
    close: () => handle.close(),
  };
}

function hashFile(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    fs.createReadStream(filePath)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });
}

async function toBytes(file) {
  if (Buffer.isBuffer(file) || file instanceof Uint8Array) return Buffer.from(file.buffer, file.byteOffset, file.byteLength);
  if (file instanceof ArrayBuffer) return Buffer.from(file);
  if (file && typeof file[Symbol.asyncIterator] === 'function') {
    const chunks = [];
    for await (const chunk of file) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk));
    return Buffer.concat(chunks);
  }
  throw new ConfigurationError('file must be a path, a Buffer, a Uint8Array, an ArrayBuffer or a readable stream.');
}

function requireFileName(fileName) {
  const name = typeof fileName === 'string' ? fileName.trim() : '';
  if (!name) throw new ConfigurationError('fileName is required (its extension, .csv or .xlsx, decides how the file is read).');
  if (!extensionOf(name)) throw new ConfigurationError(`fileName must end in .csv or .xlsx; got ${JSON.stringify(name)}.`);
  return name;
}

function extensionOf(fileName) {
  const match = /\.([A-Za-z0-9]{1,8})$/.exec(fileName);
  const extension = match ? match[1].toLowerCase() : '';
  return Object.prototype.hasOwnProperty.call(BATCH_FILE_CONTENT_TYPES, extension) ? extension : null;
}

function declaration(fileName, contentType, bytes, sha256) {
  return { fileName, contentType: contentType || BATCH_FILE_CONTENT_TYPES[extensionOf(fileName)], bytes, sha256 };
}

/**
 * An upload session is used only if its parts can be sent as the contract
 * describes: an upload id, and parts 1..n with an http(s) URL whose sizes add
 * up to the file. Anything else fails before a byte is sent.
 */
function requireUploadSession(session, bytes) {
  const parts = Array.isArray(session?.parts) ? session.parts : null;
  const usable = typeof session?.uploadId === 'string' && session.uploadId !== ''
    && parts !== null && parts.length > 0
    && parts.every((part, index) => part && part.partNo === index + 1 && isUploadUrl(part.url)
      && Number.isSafeInteger(part.bytes) && part.bytes > 0)
    && parts.reduce((sum, part) => sum + part.bytes, 0) === bytes;
  if (!usable) {
    throw new ApiError('The batch upload session did not return usable upload parts.', { response: session ?? null });
  }
  return session;
}

function isUploadUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    return UPLOAD_URL_PROTOCOLS.includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

/**
 * The PUT of one part to its signed storage URL. It deliberately does NOT use
 * `ApiClient.request()`: that adds the bearer access token, which must never
 * reach the storage host (a signed URL also rejects a request that carries an
 * `Authorization` header). Only the body and its `Content-Length` are sent.
 * Resolves with the part's `ETag`, verbatim.
 */
async function putPart(config, part, body) {
  let response;
  try {
    response = await config.fetch(part.url, {
      method: 'PUT',
      headers: { 'Content-Length': String(body.byteLength) },
      body,
      signal: AbortSignal.timeout(config.timeoutMs),
    });
  } catch (error) {
    throw new ApiError(`Batch file upload to storage failed (part ${part.partNo}): ${error.message}`, { cause: error });
  }
  if (!response.ok) {
    const code = storageErrorCode(await readText(response));
    throw new ApiError(`Batch file upload to storage failed (part ${part.partNo}, HTTP ${response.status}${code ? `, ${code}` : ''}).`, {
      statusCode: response.status,
      code,
    });
  }
  const etag = response.headers?.get?.('etag');
  if (typeof etag !== 'string' || etag === '') {
    throw new ApiError(`Storage accepted part ${part.partNo} without an ETag.`, { statusCode: response.status });
  }
  return etag;
}

/** S3-compatible storage answers errors as XML: `<Error><Code>AccessDenied</Code>…`. */
function storageErrorCode(text) {
  const match = /<Code>([A-Za-z0-9.]{1,64})<\/Code>/.exec(text);
  return match ? match[1] : null;
}

async function readText(response) {
  try {
    return await response.text();
  } catch {
    return '';
  }
}

module.exports = { openUploadSource, requireUploadSession, putPart, BATCH_FILE_CONTENT_TYPES };
