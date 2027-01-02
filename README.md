# HoldMyChat

[English](README.md) | [Bahasa Indonesia](README.id.md)

A local WhatsApp stand-in powered by Gemini. It runs on your own machine with Node.js and a web dashboard, supports multiple accounts in one app (for example, a daily personal number and a second number for OTP, business, or testing), and stays honest about being a bot. It refers to the account owner in the third person and does not accept or decline real-world invitations on their behalf.

<p align="center">
  <img src="docs/preview-desktop.png" alt="HoldMyChat dashboard on desktop" width="68%">
  <img src="docs/preview-mobile.png" alt="HoldMyChat dashboard on mobile" width="24%">
</p>

## Quickstart

### 1. Prerequisites

- Node.js 20 or newer
- Git
- A Gemini API key from Google AI Studio (sign in with Google, open the API keys menu, click **Create API key**, and copy the key)

### 2. Clone and configure

```powershell
git clone <HOLDMYCHAT_REPO_URL>
cd holdmychat
npm install
copy .env.example .env
```

Open `.env` in a text editor and paste your key:

```env
GEMINI_API_KEY=your_api_key_here
```

### 3. Run the bot

```powershell
npm run dev
```

For a production TypeScript build:

```powershell
npm run build
npm start
```

Open `http://127.0.0.1:3210` in your browser. Click **sambungkan** (or **rescan** in Manage Accounts), then scan the QR code from WhatsApp on your phone under **Linked Devices**. Sessions stay local in `data`.

### 4. First-time setup inside the dashboard

1. Open **Manage Accounts** and set your own owner name (plus label like Main or Second).
2. Open **Settings > Perilaku balas** to choose your **Gaya ngetik bot** (`lu/gue`, `aku/kamu`, `formal`, or `custom`) and **Zona waktu** (`WIB`, `WITA`, `WIT`, or `auto`).
3. Turn the bot on from the top bar badge or the **Bot** tab when you are ready for it to reply.
4. Set a PIN in **Settings > PIN dashboard** if you plan to access the dashboard from your phone over Tailscale.

## Features

- Multi-account isolation under `data/accounts/<id>/`, with a one-click bot toggle in the top bar that stays separate from the WhatsApp connection. Private chats still arrive in the dashboard when the bot is off, while group messages can be ignored or logged only.
- Three reply scope modes: `everyone`, `selected` (picked contacts and extra numbers), and `except`, with quick status and scope controls directly in the Chat sidebar.
- Offline WhatsApp history sync: messages sent or received on your phone while the dashboard was closed sync into the dashboard on reconnect without triggering auto-replies on old messages.
- Automatic contact and LID sync from WhatsApp (`messaging-history.set`, `contacts.upsert`, `contacts.update`, `lid-mapping.update`). Duplicate LID and phone entries merge automatically, manual contact edits stay untouched, and system accounts (`0@s.whatsapp.net`) plus Meta AI (`13135550002`) are filtered out.
- Global search in the Chat sidebar across chat names, contacts, and full message history in SQLite, grouped into chats and messages with highlighted snippets that jump directly to the matched bubble.
- Contact search bar in the Contacts tab, a 300-chat sidebar list, and SQLite indexes on `messages`, `chats`, and `contacts` for fast loading and search.
- Writing style presets in Settings: casual (`lu/gue`), friendly (`aku/kamu`), formal/business (`saya/Anda`), or a custom prompt.
- Configurable timezone (`WIB`, `WITA`, `WIT`, or automatic system timezone) so the bot knows the current date and time when asked.
- Gemini prompts with five closeness levels per contact, notes, inside jokes, relevant memories, and prompt-injection boundaries around untrusted contact text.
- Quick owner status (`Status lu`) in the Chat sidebar. Click the row to open a popup, tap a preset to activate it immediately, or set a custom status with an optional expiry timer.
- Message classifier separating casual chat, questions, invitations, sensitive topics, and spam. Invitations and sensitive topics are held according to your settings.
- Burst message merging, randomized reply delays, configurable read receipts, and typing indicators. When bubble splitting is enabled, line breaks (`\n`) become separate bubbles and lines over 180 characters split by sentence (up to 4 bubbles).
- Dashboard chat tools: reply/quote specific messages, emoji reactions (synced cleanly without creating `[reaksi]` text bubbles), save incoming stickers into the bot collection, and trigger a brief online presence check that returns to offline right after.
- Auto-stickers from your local collection (`[stiker:ID]`) with a 3-minute per-chat cooldown and automatic skip on short laughs (`wkwk`, `haha`, `ngakak`). For incoming stickers without text, the bot gives a brief reaction without describing the sticker image.
- Per-account model weights and enabled toggles, with daily quotas synced globally across accounts because they share one API key.
- Two-layer auto-learning: minor details save automatically, while personal details wait for approval in the dashboard.
- Security hardening: PIN login rate limiting (5 failed attempts per 15 minutes), 7-day session expiry, automatic session invalidation on PIN change, view-once media skipped from disk writes, and clean shutdown on `SIGINT`/`SIGTERM`.
- Theme settings split into Mode (`light` or `dark`) and Palette (`WhatsApp`, `Midnight`, `Sakura`, `Ocean`) with compact hex color pickers, reset button, and auto-save.
- Scheduled backups for settings, contacts, personas, and memories without storing API keys, WhatsApp sessions, or chat history.

## Running in the background on Windows

To start HoldMyChat automatically when you sign in to Windows without a visible terminal window:

1. Build the project with `npm run build`.
2. Create `scripts/run-hidden.vbs` pointing to `node dist\index.js` inside the project folder.
3. Place a shortcut to `wscript.exe "C:\Users\<your-user>\holdmychat\scripts\run-hidden.vbs"` in your Windows Startup folder (`shell:startup`).

## Mobile access over Tailscale

1. Install Tailscale on both your computer and phone using the same account.
2. Set a dashboard PIN in Settings first.
3. Change `HOST=127.0.0.1` to `HOST=0.0.0.0` in `.env`.
4. Restart the app.
5. Open your computer's Tailscale address on port 3210 (or your MagicDNS domain) from your phone and enter the PIN.

Keep access private through Tailscale and a PIN. Do not expose port 3210 to the public internet.

## Admin commands

Set an admin phone number in Settings. From that number, send these commands to the bot's WhatsApp number:

- `!status eating` to update the active status
- `!bot on` and `!bot off` to toggle replies
- `!ringkasan` for today's request count
- `!bantuan` to list available commands

## Clearing chat context and WhatsApp sessions

- To clear a chat's dashboard history so the bot starts fresh without deleting messages on your phone, open the chat, tap the three-dot menu in the top right (or Contact Info), and choose clear chat.
- To disconnect a WhatsApp session and scan a new QR code, open Manage Accounts and click rescan on that account.

## Backups and moving machines

Automatic backups follow the schedule in Settings and live in `data/backups`. You can download or restore them from the dashboard. Backups include settings, contacts, personas, inside jokes, memories, pending memory proposals, and simulator examples.

API keys, WhatsApp sessions, and chat messages are excluded from backups. When moving to another machine, copy both `data` and `.env`, or restore a backup and re-scan the QR code with your API key configured.

## Local tests

```powershell
npm run build
npm test
```

Tests run against a mock model and mock sender, so they require no API key and send no real WhatsApp messages.

## Clean uninstall

1. Stop the running process with `Ctrl+C` (or stop the background `node.exe` process and remove your Startup shortcut / Task Scheduler entry if you created one).
2. On your phone, open WhatsApp > **Linked Devices** and log out of the HoldMyChat session.
3. Delete the project folder along with its local `data`, `.env`, and `node_modules` directories:

```powershell
cd ..
Remove-Item -Recurse -Force holdmychat
```

4. Optionally revoke your Gemini API key in Google AI Studio if you no longer use it.

## Privacy

The `data` directory, `.env` file, WhatsApp sessions, chat messages, contact numbers, and private memories are excluded from GitHub. The repository only contains source code, an empty env template, and documentation.

## License

MIT, see [LICENSE](LICENSE).
