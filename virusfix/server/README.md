# The VirusFix account server

Optional sign-in with email and password, and an email to the owner when someone weakens the protection of a device. Basic protection needs none of this.

| File | What |
|---|---|
| `schema.sql` | Two small tables and the sending limits. Closed to everyone but the function |
| `function/` | The `account` function: warnings on or off, sending, account deletion |
| `setup.mjs` | Creates or updates everything at Supabase, in Canada (Central). Run by `.github/workflows/virusfix-server.yml`, by hand |
| `awake.mjs` | Checks several times a day that the server answers. Run by `.github/workflows/virusfix-awake.yml`, with the public key only |
| `../account.js` | The screens and the queue of warnings, in the app |
| `../account-config.js` | Public address and key of the server. Empty = the account is not offered |

## Opening it

1. Create a free account at supabase.com with one organization (suggested name: MartinB OS) and no project. Then create an access token (Account, Access Tokens) that expires in 30 days, for that **organization**, with:
   - read and write: Project settings, Database, Auth config, Edge Functions, Edge function secrets, Organization projects
   - read only: Organizations, Projects (account-wide, if offered), API keys
2. Choose the mailbox that sends. With Gmail: a new address only for VirusFix, 2-Step Verification on, then an app password.
3. In this repository, Settings, Secrets and variables, Actions, add `SUPABASE_ACCESS_TOKEN`, `VF_SMTP_PASS` (the app password), and `VF_SMTP_USER` (the address) if it is not virusfix.os@gmail.com. For another service, also `VF_SMTP_HOST` and `VF_SMTP_FROM`; it must accept port 465.
4. Run the workflow "VirusFix account server". It prints the two public values for `account-config.js`, then sends real test emails to an alias of the sending mailbox and deletes the test account.
5. Fill in `account-config.js`, with the title and contact of the person in charge of personal information.
6. Delete the access token at Supabase once it works. A later update needs a new one.

Never put the token, the app password or a `sb_secret_` key in a file here: this repository is public.

## Limits (December 2026)

- Supabase Free: 50,000 people a month, 500,000 function calls, but **a project with little database activity for a week is paused**, and then nobody can sign in and no warning leaves (the app says so and keeps protecting). The daily check is activity, which is usually enough, but Supabase guarantees it only on the paid plan. A paused project comes back with "Resume project" in the dashboard, within a year. Before selling VirusFix, use the paid plan (from US$25 a month).
- Gmail: about 500 emails a day, and it is meant for a person, not for a product. This server stops at 400 warnings a day. Before selling, use a sending service with an own domain.
- Each person: 10 warnings an hour, 30 a day.
- A thief who keeps the device offline, erases it or uninstalls VirusFix sends no warning.

## Quebec's Law 25: assessment before opening

To be read and completed by the person in charge. This is a working document, not legal advice.

| Question | Answer |
|---|---|
| Purpose | Warn the owner when the protection of their device is weakened |
| Information | Email address, hashed password, on or off, time and type of warnings (30 days), sign-in records of the provider |
| Not collected | Files, messages, list of apps, location, fingerprint, face, PIN. No advertising, no tracking, no profile |
| By default | Nothing is collected without an account; warnings are off until switched on; consent box not ticked in advance |
| Outside Quebec | Database in Canada (Central), run by a US company; emails pass through the mail provider, likely in the US. Low sensitivity, encrypted on the way |
| Main risks | Password reuse (12 characters at least, sign-in limits), stolen session (cannot switch off, sign out or delete without the password; can only send fixed texts to the owner), leaked server key (kept as a secret, function only) |
| Deletion | In the app, at once |
| If something leaks | Write it in a register, judge the risk of serious harm, and if there is one tell the Commission d'accès à l'information and the people concerned promptly |
| Left to do | Accept the provider's data agreement, have a lawyer read the policy before selling |
