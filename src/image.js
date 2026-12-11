'use strict';

const SIGNATURES = {
  'image/jpeg': (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (b) => b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP',
};

const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** Type d'image d'après ses premiers octets (jamais d'après le nom ou le type annoncé par le client), ou null. */
function sniffImage(data) {
  if (!Buffer.isBuffer(data)) return null;
  return Object.keys(SIGNATURES).find((mime) => SIGNATURES[mime](data)) ?? null;
}

/**
 * Capture d'écran envoyée par l'appli → octets et type, ou null si ce n'est pas une image acceptée ou si elle est trop
 * lourde.
 *
 * @param {string|Buffer} input base64 (avec ou sans préfixe « data:image/…;base64, ») ou octets déjà lus
 * @param {{maxBytes?: number, types?: string[]}} [options] par défaut 3 Mo, JPEG, PNG et WebP
 * @returns {{data: Buffer, mime: string, extension: string}|null}
 */
function decodeImage(input, { maxBytes = 3 * 1024 * 1024, types = Object.keys(SIGNATURES) } = {}) {
  let data;
  if (Buffer.isBuffer(input)) data = input;
  else if (typeof input === 'string') data = Buffer.from(input.replace(/^data:[^,]*,/, ''), 'base64');
  else return null;
  if (!data.length || data.length > maxBytes) return null;
  const mime = sniffImage(data);
  return mime && types.includes(mime) ? { data, mime, extension: EXTENSIONS[mime] } : null;
}

module.exports = { decodeImage, sniffImage };
