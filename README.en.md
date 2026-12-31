# gayagaya

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/gaya-dark.gif"><img src="docs/assets/gaya-light.gif" alt="gayagaya" width="120"></picture>

**English** | [日本語](README.md)

It's definitely gonna be a blast.

gayagaya is an app where comments and reactions from the audience flow across the host's screen.
The host creates a room that lasts 24 hours from the desktop app. People join from a link or QR code with just a nickname.
The server only relays messages. Comments are kept on the host's Mac, and the server can't read them: each comment is encrypted in the participant's browser for the host's app.

## How it works

- **Rooms.** The desktop app asks the server for a room. It lasts 24 hours, then everything the server holds for it is deleted.
  There are no accounts: participants only pick a nickname. A room can optionally require Google sign-in first (see below).
- **Relay, ack, local file.** Comments go from the participant's phone to the server and on to the host's app.
  The app writes each comment to a file on the Mac, then tells the server it has it, and the server deletes its copy.
  If the app is offline, the server holds up to 2,000 comments for it.
- **Encrypted comments.** The app makes a key pair when it creates a room and keeps the private key on the Mac (encrypted with the OS keychain).
  It sends only the public key to the server. The participant's page encrypts each comment for that key (ECDH P-256, HKDF-SHA-256, AES-256-GCM) before sending it,
  and only the host's app can open it. Comments the app can't open are dropped.
- **What the server stores.** The room's creation time, a hash of the host key, the host's public key, and comments the app hasn't acknowledged yet, still encrypted.
  For rate limits it also keeps room-creation times under a keyed hash of the network address, never the address itself.
- **What the server can still see.** Nicknames, direction, speed, text size, tip amounts, reactions, when each comment was sent, the length of its ciphertext, and (during a quiz) which letter each person picked and when.
  Only the comment text is encrypted.
- **The limit of this protection.** The participant page's JavaScript is served by the same server, so a server that served malicious JavaScript could read comments before they are encrypted.
  The encryption protects against comments leaking from the server's storage, logs or the network, not against a server that is willing to attack its own users.
  It keeps comments secret but doesn't prove who wrote them: anyone who has the public key, the server included, can make a sealed comment.
  For the same reason the public key is held by the server and isn't put in the link or QR code.
  The page needs HTTPS (or `localhost`) because browsers only offer encryption there.
- **Limits.** One comment every 3 seconds per person. Per network (IP address): up to 3 rooms per 24 hours,
  and caps on comments, reactions and joins per room, sized for a venue of 100 to 200 people behind one Wi-Fi.
  Local development on `localhost` is not limited by network.
- **Tip amounts.** A comment can carry an amount (100 to 10,000) shown in color. Amounts are shown with 💰 and are not money; nothing is charged.
- **Effects.** Short comments are drawn bigger, and each poster can also pick small, medium, or large. The same text repeated by several people turns into a wall of 弾幕.
  Busy moments trigger FEVER. Reactions have their own effects when many pile up.
- **Sound.** Big moments (large tips, a wall of 弾幕, FEVER, a total-amount milestone, and each step of a quiz) also play a short sound, only on the host's Mac: recorded sounds for large tips, FEVER, milestones and the quiz ranking, synthesized ones for the rest. Turn it off with **Sound** in the control window.
- **Quiz.** The host can run a question with two to four choices from the desktop app. The question and choices appear on the host's screen,
  the audience taps one of the lettered buttons (A up to D, one per choice) on their phones (the host sets 5–60 seconds per question, 30 by default; they can change their pick until it closes), and the screen shows the correct answer, how many picked each choice,
  who got it right fastest, and a ranking. People who got it right see a "Correct!" on their phone with their rank and streak.
  The question text, the choices and the correct answer stay on the host's Mac until the reveal: the server only sees how many choices there are, who picked which letter and when,
  and the one correct letter at the end. Scores live in the app's memory for the current room and are lost when the room ends or the app quits.

## Use it

As the host (macOS app):

1. Press **Create room**. The join link and QR code appear.
2. Share the link or show the QR code.
3. Turn **Show overlay** on or off to show or hide the transparent window the comments flow in. Clicks pass through it. **Sound** turns the sound effects on or off.
4. Browse **Comments** and **People** (each person's super chat total). **Delete** removes a comment from this Mac.
5. **Export (JSON)** saves the room's comments. **End room** makes the app let go of the room; the server's copy disappears when the room expires.

Comments are stored in the app's data folder (usually `~/Library/Application Support/gayagaya`) in `rooms/<room id>.ndjson`.
The app never deletes them.

As a participant (any phone browser):

1. Open the link or scan the QR code.
2. Enter a nickname (up to 20 characters) and press **Join**.
3. Type a comment (up to 140 characters), pick a direction, speed, and text size (small, medium, or large) under **Flow settings**, optionally pick an amount under **Tip**, and press **Send**.
4. Tap the reaction buttons at the bottom to send reactions.

## Run locally

You need Node.js and pnpm. From the repository root:

```sh
pnpm install
cp apps/server/.dev.vars.example apps/server/.dev.vars
```

Put a random value in `SESSION_SECRET` in `apps/server/.dev.vars` (`openssl rand -base64 32`). It is the only required secret, and the file is gitignored.

Start the server on <http://localhost:5180>:

```sh
pnpm --filter @gayagaya/server run dev
```

In another terminal, start the app. Unpackaged, it connects to `http://localhost:5180`.

```sh
pnpm --filter @gayagaya/desktop run start
```

Press **Create room**, then open the join link in a browser.
A phone can't reach `localhost`, so to try it on a phone you need to deploy (below).

Checks and tests: `pnpm run check`.

## Deploy your own

You need a Cloudflare account. The design aims to fit the Workers Free plan.

```sh
cd apps/server
pnpm exec wrangler login
# First time only: send the one required secret (SESSION_SECRET) in a file with the deploy, then delete the file
(umask 077; printf 'SESSION_SECRET=%s\n' "$(openssl rand -base64 32)" > .prod.vars)
pnpm run build && pnpm exec wrangler deploy --secrets-file .prod.vars
rm .prod.vars
```

It prints the URL, such as `https://gayagaya.<subdomain>.workers.dev`.
The secret stays on Cloudflare, so later deploys are just `pnpm run deploy` (it builds the page and sends the Worker), with no secrets file on your machine.
The first deploy needs the file because a deploy to a Worker that doesn't exist yet is refused without the required secret.
Then build the app against it, from the repository root:

```sh
GAYAGAYA_SERVER_URL=https://gayagaya.<subdomain>.workers.dev pnpm --filter @gayagaya/desktop run make
```

The dmg lands in `apps/desktop/out/make/dmg/arm64/`.
A packaged app only accepts an `https://` server URL, because the host key would otherwise travel unencrypted.
Without `GAYAGAYA_SERVER_URL`, a packaged app shows an error and can't create rooms.

Not verified: a real deployment has not been tested yet, nor has joining by scanning the QR code with a phone.

## Optional: Google sign-in for a room

A host can require Google sign-in for a room, with an optional list of allowed email domains (for example, to keep a room to one organisation).
The option shows up in the app only when the server has Google credentials. Without them nothing changes.

1. In the [Google Cloud Console](https://console.cloud.google.com/apis/credentials), create an OAuth client ID of type **Web application**.
2. Add this authorized redirect URI: `<your server origin>/api/auth/google/callback`, such as `https://gayagaya.<subdomain>.workers.dev/api/auth/google/callback`.
   For local development, use `http://localhost:5180/api/auth/google/callback`.
3. Register the client ID and secret on Cloudflare, from `apps/server`. Paste each value when asked. They take effect right away, with no redeploy:

   ```sh
   pnpm exec wrangler secret put GOOGLE_CLIENT_ID
   pnpm exec wrangler secret put GOOGLE_CLIENT_SECRET
   ```

   Registered secrets survive later deploys: `wrangler.jsonc` doesn't declare either name, so a deploy never replaces them with an empty value. For local development, put `GOOGLE_CLIENT_ID=` and `GOOGLE_CLIENT_SECRET=` lines in `apps/server/.dev.vars` (`vite.config.ts` declares both names only for the dev server, so they are read from that file).
4. In the app, tick **Require Google sign-in** before **Create room**, and optionally list the allowed domains, comma separated.

A participant signs in with Google, then picks a nickname as usual. The server checks the Google account's verified email domain and then throws the email address away.
It never stores the address or the Google account ID, and the nickname is not tied to the account.
The sign-in is requested with the `openid email` scope only.

Not verified: sign-in with real Google credentials has not been tested; the flow is tested against stubbed Google endpoints.

## Project layout

- `packages/shared`: types, validation schemas and constants shared by the server and the app.
- `apps/server`: the Cloudflare Worker (relay, Durable Objects) and the participant web page.
- `apps/desktop`: the Electron host app (control window and overlay).

The design document is [docs/design.md](docs/design.md). It is written in Japanese.

The recorded sound effects are CC0; their sources and authors are in [apps/desktop/src/overlay/sound/assets/CREDITS.md](apps/desktop/src/overlay/sound/assets/CREDITS.md).

The lettering of the name is the outline of the font Lilita One, Copyright (c) 2011 Juan Montoreano (Reserved Font Name "Lilita"), under the [SIL Open Font License 1.1](https://openfontlicense.org/). The font file itself is not included.

## Status

Pre-release. macOS only. Releases are signed with a Developer ID and notarized by Apple (see Releasing); you can also build the app yourself, unsigned, on the Mac you use it on.
Capacity: the free plan's daily quota is the limit to watch. 100 people posting once every 10 seconds would use up the day's 100,000 row writes in about 80 minutes, and the per-network limits don't protect that quota (details in the design document).

## Releasing

A release is built, signed, notarized and published by GitHub Actions (`.github/workflows/release.yml`), as two dmgs (Apple silicon and Intel) with checksums.

1. Once per repository: run `scripts/setup-release-env.sh`. It creates the `signing` and `release` environments, deployable from `main` only. Then set the secrets and the variable it prints: the Developer ID certificate and App Store Connect API key (secrets of `signing`), and `GAYAGAYA_SERVER_URL` (a repository variable, since it ends up in the app).
2. Raise `version` in `apps/desktop/package.json` and push to `main`. A tag `v<version>` that already has a release, draft or tag is skipped. Any push that changes that file starts a release while its version has no tag yet, so the first one releases the current version.
3. The workflow runs the CI checks on that commit, builds a draft release, then waits for your approval of the `release` environment.
4. Approve it. The workflow checks the draft against the build's checksums, attests it and publishes it. If you reject it, delete the draft: while it exists, later runs skip that version.
