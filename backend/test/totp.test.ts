import { base32, decryptTotpSecret, encryptTotpSecret, totp, verifyTotp } from '../lambdas/totp';

test('matches RFC 6238 SHA-1 test vectors', () => {
 const secret = Buffer.from('12345678901234567890');
 for (const [seconds, expected] of [[59,'94287082'],[1111111109,'07081804'],[1111111111,'14050471'],[1234567890,'89005924'],[2000000000,'69279037'],[20000000000,'65353130']] as const)
   expect(totp(secret, Math.floor(seconds/30), 8)).toBe(expected);
});
test('encodes an authenticator secret in base32', () => {
 expect(base32(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
});
test('accepts limited clock drift but rejects a reused or malformed code', () => {
 const secret=Buffer.from('12345678901234567890'), counter=100;
 const code=totp(secret,counter);
 expect(verifyTotp(secret,code,99,counter*30000)).toBe(counter);
 expect(verifyTotp(secret,code,100,counter*30000)).toBeNull();
 expect(verifyTotp(secret,code,0,(counter+2)*30000)).toBeNull();
 expect(verifyTotp(secret,'12x456',0,counter*30000)).toBeNull();
});
test('encrypts the secret with a random nonce and account binding', () => {
 const secret=Buffer.from('secret-value');
 const first=encryptTotpSecret(secret,'master','account-a');
 expect(first).not.toBe(encryptTotpSecret(secret,'master','account-a'));
 expect(decryptTotpSecret(first,'master','account-a')).toEqual(secret);
 expect(()=>decryptTotpSecret(first,'master','account-b')).toThrow();
 expect(()=>decryptTotpSecret(first,'other','account-a')).toThrow();
});
