const { randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');

const derive = promisify(scrypt);
const keyLength = 64;

async function hashStaffPassword(password) {
  const salt = randomBytes(16);
  const hash = await derive(password, salt, keyLength);
  return salt.toString('hex') + ':' + hash.toString('hex');
}

async function verifyStaffPassword(password, stored) {
  if (typeof password !== 'string' || password.length > 256 ||
      typeof stored !== 'string' || !/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(stored)) return false;
  const [salt, hash] = stored.split(':');
  const actual = await derive(password, Buffer.from(salt, 'hex'), keyLength);
  return timingSafeEqual(actual, Buffer.from(hash, 'hex'));
}

module.exports = { hashStaffPassword, verifyStaffPassword };
