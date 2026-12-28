// Password hashing and session tokens. Only hashes are ever stored.
const ITERATIONS = 100000; // Workers' WebCrypto maximum for PBKDF2.
const text = new TextEncoder();

export class Problem extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export const hex = bytes => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
const unhex = value => Uint8Array.from(value.match(/../g), b => parseInt(b, 16));

export function randomToken() {
  return hex(crypto.getRandomValues(new Uint8Array(32)));
}

export async function digest(value) {
  return hex(await crypto.subtle.digest('SHA-256', text.encode(value)));
}

export async function derive(password, salt) {
  const key = await crypto.subtle.importKey('raw', text.encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: unhex(salt), iterations: ITERATIONS }, key, 256));
}

export async function newVerifier(password) {
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  return { salt, verifier: await derive(password, salt) };
}

export async function matches(password, record) {
  // Hash even for unknown users, so response time does not reveal valid IDs.
  const found = await derive(password, record?.salt ?? '00'.repeat(16));
  const wanted = record?.verifier ?? '00'.repeat(32);
  let difference = found.length ^ wanted.length;
  for (let i = 0; i < found.length; i++) difference |= found.charCodeAt(i) ^ wanted.charCodeAt(i);
  return difference === 0 && Boolean(record);
}
