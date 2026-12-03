# Admin MFA enrollment: prep sheet for Chris

For enrolling your own Fit For Ministry admin account, once the approvals in the
delivery report land (push, deploy, resume). Enrollment takes about two minutes.
Only you can do this step: it needs your password, your phone, and your
authenticator app. Nobody enrolls your account for you, and nobody should ever
ask you for the secret or a code in chat.

## Before you start

- Have an authenticator app ready on your phone: Google Authenticator,
  1Password, Authy, or similar. Any standard TOTP app works.
- Make sure the phone clock is set to automatic. Codes change every 30 seconds
  and are checked against the phone time, with one step of drift allowed.
- Have your password manager (or another safe place) open for the backup codes
  in step 5. They are shown exactly once.
- Never send the secret, a code, or the backup codes in chat, email, or a file
  in this workspace. They are shown on the enrollment screen only, and the site
  stores the secret encrypted and the backup codes only as hashes.

## What you will see, step by step

1. Sign in on the live site with your admin email and password, as usual.
2. You are redirected automatically to the two-factor page (/auth/mfa) instead
   of the admin area. That redirect is the enforcement working: an admin who
   has not enrolled cannot open /admin yet.
3. The page says admin accounts must use two-factor authentication. Tap
   "Start setup".
4. The page shows your enrollment secret (32 characters) and an otpauth link.
   In your authenticator app, choose "Enter a setup key" (manual entry), name
   it Fit For Ministry, paste or type the secret, and make sure it is set to
   time-based. Keep this screen open; starting setup again generates a new
   secret and replaces the one before it.
5. Type the current 6-digit code from the app into the page and tap "Confirm
   and enable". A wrong code is safe to retry; attempts are rate limited
   (10 per 15 minutes).
6. The next screen shows 8 backup codes. This is the only time they are shown.
   Save them in your password manager before you continue. Each code works
   once, in place of the app, if you ever lose the phone.
7. Tap "Continue to admin". You land in the admin area, enrolled.

## After enrollment

- Every new sign-in is two steps: password first, then the current code from
  the app (or a backup code) on the challenge screen.
- A code cannot be reused, even in the next 30-second window.
- If you lose the app and the backup codes, there is no self-serve reset in
  this build; that recovery path is a follow-up item, so the backup codes
  matter.
