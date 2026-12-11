'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { decodeImage, sniffImage } = require('../src');

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]);

test('base64 avec ou sans préfixe data:, ou octets déjà lus', () => {
  assert.deepEqual(decodeImage(JPEG.toString('base64')), { data: JPEG, mime: 'image/jpeg', extension: 'jpg' });
  assert.equal(decodeImage('data:image/png;base64,' + PNG.toString('base64')).mime, 'image/png');
  assert.equal(decodeImage(WEBP).extension, 'webp');
});

test('refusé : pas une image, type non accepté, trop lourde, vide', () => {
  assert.equal(decodeImage(Buffer.from('<script>alert(1)</script>').toString('base64')), null);
  assert.equal(decodeImage('data:image/jpeg;base64,' + Buffer.from('GIF89a').toString('base64')), null, 'type annoncé ignoré');
  assert.equal(decodeImage(WEBP, { types: ['image/jpeg', 'image/png'] }), null);
  assert.equal(decodeImage(JPEG, { maxBytes: 10 }), null);
  assert.equal(decodeImage(''), null);
  assert.equal(decodeImage(undefined), null);
  assert.equal(decodeImage(42), null);
  assert.equal(sniffImage('pas un buffer'), null);
});
