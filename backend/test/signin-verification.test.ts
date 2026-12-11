import { matchesSigninEmailDigest, newSigninChallengeId, newSigninEmailCode, signinChallengeKey, signinEmailDigest } from '../lambdas/signin-verification';

test('creates opaque independent challenge IDs and padded eight-digit codes', () => {
 const a = newSigninChallengeId(), b = newSigninChallengeId();
 expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/); expect(a).not.toBe(b);
 expect(signinChallengeKey(a)).toBe(`signin#${a}`);
 expect(newSigninEmailCode()).toMatch(/^\d{8}$/);
 expect(() => signinChallengeKey('person@example.com')).toThrow();
});
test('binds the verification digest to the account, challenge, and code', () => {
 const id=newSigninChallengeId(), other=newSigninChallengeId();
 const digest=signinEmailDigest('secret',id,'account-1','01234567');
 expect(matchesSigninEmailDigest(digest,signinEmailDigest('secret',id,'account-1','01234567'))).toBe(true);
 expect(matchesSigninEmailDigest(digest,signinEmailDigest('secret',other,'account-1','01234567'))).toBe(false);
 expect(matchesSigninEmailDigest(digest,signinEmailDigest('secret',id,'account-2','01234567'))).toBe(false);
 expect(matchesSigninEmailDigest(digest,signinEmailDigest('secret',id,'account-1','01234568'))).toBe(false);
 expect(matchesSigninEmailDigest('invalid',digest)).toBe(false);
});
