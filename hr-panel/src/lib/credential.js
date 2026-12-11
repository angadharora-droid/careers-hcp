// Same rule as the backend (credentialProblem in backend/src/utils/helpers.js): a login
// is a 6-digit PIN that is not one digit repeated or a straight run up or down
// (111111, 123456, 654321), or a password of at least 6 characters.
export const CREDENTIAL_HINT = 'A 6-digit PIN, or a password of at least 6 characters';

// '' when the value may be set, otherwise what is wrong with it.
export function credentialProblem(value) {
  const v = String(value ?? '');
  if (/^\d{6}$/.test(v)) {
    const steps = new Set([...v].slice(1).map((d, i) => Number(d) - Number(v[i])));
    const step = steps.size === 1 ? [...steps][0] : null;
    return step === 0 || step === 1 || step === -1
      ? 'That PIN is too easy to guess — avoid the same digit repeated or a run like 123456'
      : '';
  }
  return v.length < 6 ? 'Password must be at least 6 characters (or use a 6-digit PIN)' : '';
}

// Same rule as the backend (loginIdProblem in backend/src/utils/helpers.js): an optional
// login ID, trimmed and lower-cased, of 3-30 small letters, digits, dot, underscore or
// hyphen, starting with a letter. The person can then sign in with it instead of the email.
export const LOGIN_ID_HINT = 'Optional — lets this person sign in with it instead of the email';

// '' when the value may be set (blank included), otherwise what is wrong with it.
export function loginIdProblem(value) {
  const v = String(value ?? '').trim().toLowerCase();
  return v && !/^[a-z][a-z0-9._-]{2,29}$/.test(v)
    ? 'Login ID: 3 to 30 letters, numbers, dots, dashes or underscores, starting with a letter (for example rakesh.k).'
    : '';
}
