<div align="center">

<h1>LocalServers</h1>

<p><b>Turn an old phone or a VPS into your own hosting panel for bots, Minecraft and game servers.</b><br>
Lightweight. No database. No <code>npm install</code>.</p>

<p>
<img src="https://img.shields.io/badge/version-v2.0.1-4f8cff?style=for-the-badge" alt="version">
<img src="https://img.shields.io/badge/Termux-Android%207%2B-10b981?style=for-the-badge" alt="Termux">
<img src="https://img.shields.io/badge/Ubuntu%20%2F%20Debian-VPS-e95420?style=for-the-badge" alt="Ubuntu and Debian">
<img src="https://img.shields.io/badge/Node.js-%E2%89%A518.15-3c873a?style=for-the-badge" alt="Node.js">
<img src="https://img.shields.io/badge/dependencies-0-8b5cf6?style=for-the-badge" alt="no dependencies">
</p>

<p>
<a href="#install-in-one-command"><img src="https://img.shields.io/badge/INSTALL-ONE%20COMMAND-10b981?style=for-the-badge&logo=gnubash&logoColor=white" alt="Install in one command"></a>
<a href="https://github.com/aksell1800/LocalServers-Node"><img src="https://img.shields.io/badge/NODE%20DAEMON-LocalServers--Node-4f8cff?style=for-the-badge" alt="Node daemon"></a>
<a href="https://github.com/aksell1800/LocalServers-WhatsApp"><img src="https://img.shields.io/badge/WHATSAPP%20BOT-LocalServers--WhatsApp-25d366?style=for-the-badge&logo=whatsapp&logoColor=white" alt="WhatsApp bot"></a>
<a href="https://github.com/aksell1800/LocalServers/releases"><img src="https://img.shields.io/badge/ALL%20RELEASES-GITHUB-24292f?style=for-the-badge&logo=github&logoColor=white" alt="Releases"></a>
</p>

</div>

---

## Install in one command

```bash
curl -fsSL https://raw.githubusercontent.com/aksell1800/LocalServers/main/install.sh | sh
```

Works on **Termux** (Android) and **Debian / Ubuntu** (VPS). It installs the packages and Node.js, downloads LocalServers, installs the `server` command and starts the panel. The first admin login is printed at the end. Run the same command again to update.

- **Termux:** install it from [F-Droid](https://f-droid.org/packages/com.termux/) or [GitHub](https://github.com/termux/termux-app/releases) (the Google Play version is outdated).
- **VPS:** open the port in the firewall (`sudo ufw allow 3000/tcp`, and in your provider's panel too). Minecraft needs Java (`sudo apt install -y openjdk-21-jre-headless openjdk-17-jre-headless`). Steam eggs need 32-bit libraries (`sudo dpkg --add-architecture i386 && sudo apt update && sudo apt install -y lib32gcc-s1 lib32stdc++6`).

<details>
<summary><b>Manual install, systemd service and other options</b></summary>

```bash
git clone https://github.com/aksell1800/LocalServers.git
cd LocalServers
sh install-command.sh   # installs the `server` command
server start
```

Run it as a service on a VPS, so it starts on boot:

```ini
# /etc/systemd/system/localservers.service
[Unit]
Description=LocalServers
After=network-online.target

[Service]
User=ubuntu
WorkingDirectory=/home/ubuntu/LocalServers
ExecStart=/usr/bin/node server.js
Restart=always

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl enable --now localservers
sudo journalctl -u localservers -n 20   # shows the first admin password
```

Termux alternatives: `termux-wake-lock` and `tmux` keep the panel alive, and `sh boot-setup.sh` starts it when the phone boots (needs Termux:Boot).

</details>

---

## Dashboard Preview

### Dashboard

<img src="screenshots/dashboard.jpg" alt="Dashboard" width="100%">

### Console

<img src="screenshots/console.jpg" alt="Console" width="100%">

### Node

<img src="screenshots/node.jpg" alt="Node" width="100%">


## Appearance Preview

### Tactile Glass

<img src="screenshots/theme-glass.jpg" alt="Tactile Glass" width="100%">

### Neo-Brutalism

<img src="screenshots/theme-brutalism.jpg" alt="Neo-Brutalism" width="100%">

### Precision Dark

<img src="screenshots/theme-precision.jpg" alt="Precision Dark" width="100%">

A lightweight web panel that runs **entirely inside Termux** on your Android phone.
Host your own **Node.js bots**, **Python bots** and **Minecraft servers** (Vanilla, Paper, Purpur, Spigot, Fabric and Bedrock) and manage them from any browser.

No database, no `npm install`, no external dependencies — just Node.js.

---

## Features

- **Dashboard** with live status, CPU, memory and disk usage per server
- **Server boxes like Pterodactyl** — every server is a card with a status pill, address, live **CPU / memory / disk bars**, uptime, and quick **Start / Restart / Stop** buttons. A summary strip shows the number of servers, how many run, and the memory in use
- **Dropdowns that work on a phone** — the themed select list no longer opens the keyboard by itself, and when the keyboard opens for the search box the list moves up and stays visible
- **Live console** with command input and real-time CPU / memory graphs
- **Resource limits** — set a **RAM** limit and a custom **CPU limit (%)** when creating a server, and **edit them anytime** in *Settings → Resources*
- **Runtime** — how long a server has been running, shown as `y` years, `m` months, `w` weeks, `d` days, `h` hours, `m` minutes, `s` seconds
- **Dark / light mode** — a real toggle switch in the top bar; your choice is remembered
- **Node page and device dashboard** — device name, memory usage, storage usage and CPU architecture (ARM 64/32 Bit). Click a device to open its dashboard: **Total Server**, **CPU Used**, **Memory Used**, storage, uptime and quotas, refreshed every 5 seconds
- **File manager** — edit, upload, download, rename, move, copy, compress and extract (`zip`, `rar`, `tar`, `gz`, `xz`)
- **Import from phone** — admins can copy files and folders straight from the phone's storage (default `/sdcard/Download`) into a server, which works even when the browser cannot upload a file. Run `termux-setup-storage` once first
- **Backups** (`.tar.gz`, last 10 kept) and **Schedules** (cron: start / stop / restart / command / backup)
- **Startup command** and **environment variables** editor
- **Sub-users with permissions** — give a member access to one server with fine-grained permissions (console, files, backups, startup, schedules, databases, network, settings, activity)
- **Network allocations** — a primary port plus extra ports per server, unique per node, passed to your process as `SERVER_PORT`
- **Databases** — MySQL / MariaDB databases per server on a database host you add in *Admin → Databases*
- **Activity log** — who did what on each server
- **Startup variables** — main file, extra packages and Git repository / branch per server (`$MAIN_FILE`, `$NPM_PACKAGES`, `$GIT_REPO`, `$GIT_BRANCH`)
- **More eggs** — Rust, Source Engine (Counter-Strike 2, Garry's Mod, Team Fortress 2, Left 4 Dead 2, Counter-Strike: Source, custom) and Voice Servers (TeamSpeak 3, Mumble). The SteamCMD and TeamSpeak eggs need an x86_64 machine, so use them on a VPS node, not on an ARM phone
- **Languages** — English, Indonesian, Vietnamese and Chinese (*Account → Appearance → Language*)
- **Auto-restart on crash** with a limit, plus **notifications** (Telegram and webhook) for crashes, limits and node status
- **Statistics** — CPU, memory and disk history (24 h) per server, and a searchable, downloadable console log
- **Two-factor login (TOTP)**, **API keys** and **WebDAV** access to server files
- **HTTPS** built in (`server tls`, or your own certificate)
- **Move and clone** servers between nodes, **custom eggs** from JSON, **Pterodactyl egg import** (paste the whole egg JSON: variables, startup and config files are converted), **backups to S3 / WebDAV**, and **self-update**
- **Multiple nodes** — run servers on other phones or VPSes with the [LocalServers-Node](https://github.com/aksell1800/LocalServers-Node) daemon. Add a node with its connect code, give it a RAM and storage quota (MiB), and pick the node when you create a server
- **Startup automation** — new Node.js servers first run `npm install`, then switch to `npm start` by themselves (and start right away). You can set any "then" command per server in the Startup tab
- **Minecraft eggs:** Vanilla, Paper, Purpur, Spigot (BuildTools), Fabric, Bedrock (PowerNukkitX)
  - Pick any version; the server jar is downloaded automatically
  - The correct Java version is installed automatically (without touching your system Java)
  - **Add-ons** tab: install plugins, mods and resource packs from [Modrinth](https://modrinth.com), filtered by your server version
- Auto-start servers when the panel (or the phone) boots
- **Accounts** — username + password login, two roles (**Admin** / **Member**), and the login is remembered per device/browser (stays signed in until you press *Logout*)

---

## Android app (Kotlin) — the phone is the server

The APK runs the panel **inside the app on the phone**. It needs no Termux and no other device.

- **What it does:** the app starts a bundled **Node.js 24 runtime for Android** with the same `server.js` panel, then shows it in a WebView on `127.0.0.1:3000`. The panel also listens on the phone's IP, so another device on the same Wi-Fi can open `http://<phone-ip>:3000`.
- **Source:** `android/` (Kotlin, Gradle, no app libraries). The panel files are copied into the APK from this repo at build time, so the app always uses the same code.
- **Background:** a foreground service with a wake lock keeps the panel and its servers alive when the screen is off. A notification shows it is running and can stop it.
- **Android version:** Android 9 (API 28) or newer, arm64 phone or x86_64 emulator.
- **Build:** GitHub Actions builds the APK on every push that changes `android/` or the panel files, and adds it as the artifact **LocalServers-APK**. A published release gets the APK attached too (`.github/workflows/android.yml`).
- **Install:** download `LocalServers-debug.apk` from the workflow run, open it on the phone and allow installing from unknown sources. Keep the app installed: Android deletes the app data, and with it the servers, when you uninstall.

### Limits of the APK build

Everything the panel needs to manage **Node.js servers** is inside the APK: node, `sh`, `tar`, `du` and `gzip` from Android itself. These eggs do **not** work in the app, because the runtimes are not in the APK:

- **Minecraft** and other Java eggs — no Java runtime in the app.
- **Python** eggs — no Python in the app.
- `npm install`, `git clone` and `pkg`/`apt` commands — no npm, git or package manager.

For those, use the Termux install instead (the section above).

To build it yourself: `cd android && gradle assembleDebug` (Java 17, Android SDK, and the node runtime placed in `app/src/main/jniLibs/<abi>/libnodert.so` — the workflow shows where it comes from).

---

## Requirements

- An Android phone with **Termux** installed from **[F-Droid](https://f-droid.org/packages/com.termux/)** or **[GitHub](https://github.com/termux/termux-app/releases)** (the Google Play version is outdated and will not work)
- Internet connection (for installing packages and downloading Minecraft jars)
- Node.js **18.15 or newer** (installed below)
- Recommended for Minecraft: **4 GB RAM or more** and some free storage

---

## Updating

Any of these work:

```bash
server update          # downloads the latest version and restarts
```

or open **Admin → Updates** in the panel and press *Update now*, or run the install command again. Your servers and settings live in the `data/` folder, which is ignored by Git, so updates never overwrite them.

---

## Running in the background

Keep the panel alive when you close the Termux window:

```bash
pkg install tmux -y
termux-wake-lock
tmux new -s panel
node server.js
```

Detach with `Ctrl+B` then `D`. Re-attach later with `tmux attach -t panel`.

## Terminal command: `server`

Run the panel with short commands from anywhere. The install command sets it up for you (or run `sh install-command.sh` in the project folder).

| Command | What it does |
|---|---|
| `server start` | Starts the panel in the background, then prints the web link, the admin username and password, and the command list. You get your `$` prompt back right away. |
| `server stop` | Stops the panel and every server it started. |
| `server restart` | Stop, then start. |
| `server status` | Shows whether the panel is running, with the links and the password. |
| `server log` | Shows the last log lines (`server log -f` follows them live). |
| `server update` | Downloads the latest version and restarts. |
| `server tls [domain]` | Turns on HTTPS with a self-signed certificate. |
| `server 2fa-off <user>` | Turns off two-factor for a user who lost the device. |
| `server bot <TOKEN> <OWNER_ID>` | Sets up the Telegram bot (or use *Admin → Telegram Bot*). |

The admin password shown is the one generated on the first start. It is kept in `data/admin-password.txt` (readable only by you, never pushed to Git) and is removed automatically as soon as you change the admin password, after which the banner says `(the password you set)`.

## Auto-start when the phone boots

1. Install **Termux:Boot** from the same source as Termux (F-Droid / GitHub) and open it once.
2. Inside the `LocalServers` folder run:
   ```bash
   sh boot-setup.sh
   ```
3. Disable battery optimization for **Termux** and **Termux:Boot** in Android settings.

---

## Configuration

| Option | Example | Description |
| --- | --- | --- |
| `PORT` | `PORT=8080 node server.js` | Change the panel port (default `3000`) |
| `PANEL_PASSWORD` | `PANEL_PASSWORD=mypass node server.js` | Password of the first `admin` account (only used when no accounts exist yet) |
| `DEVICE_NAME` | `DEVICE_NAME=my-phone node server.js` | Override the name shown on the **Node** page |

---

## Accounts & roles

Sign in with a **username** and **password**. The login is saved in the browser of each device, so you stay signed in after closing the browser (up to one year, or until you press **Logout**). Every device has its own session.

| | Admin | Member |
| --- | :---: | :---: |
| Server List: open and manage existing servers (console, files, backups, schedules, settings…) | ✅ | ✅ |
| **Create** new servers | ✅ | ❌ |
| **Node** page | ✅ | ❌ |
| **Users** page (add / delete accounts, change role, reset password) | ✅ | ❌ |
| Change own password (*Account*) | ✅ | ✅ |

Admins manage accounts in **Users**: add an account, choose *Member* or *Admin* in the list at any time, reset a password or delete an account. At least one admin must always exist, and you cannot delete your own account.

Upgrading from an older version: your old panel password automatically becomes the password of the `admin` account.

---

## Security: two-factor, API keys, WebDAV and HTTPS

- **Two-factor login:** *Account → Two-factor authentication → Set up*. Add the key to an authenticator app, confirm with a code, and save the recovery codes. Locked out? Run `server 2fa-off <username>` on the device.
- **API keys:** *Account → API keys*. Send `Authorization: Bearer lsk_…` to any `/api/...` route. A key can be read-only.
- **WebDAV:** your server files are available at `https://your-panel/dav/<server id>/`. Map it as a network drive (Windows, macOS, Linux), or use Solid Explorer, WinSCP, Cyberduck or rclone. Sign in with your username and password, or with an API key as the password (required when two-factor is on). It follows the same permissions as the web file manager and works for servers on the main node.
- **HTTPS:** run `server tls your.domain` for a self-signed certificate, or put your own `cert.pem` and `key.pem` in `data/tls/` (for example from Let's Encrypt), then `server restart`. A reverse proxy such as Caddy or a Cloudflare Tunnel works too.

---

## Auto-restart, statistics and notifications

- *Server → Startup → Restart automatically if it crashes* restarts a crashed server after 3 seconds, and gives up after the chosen number of crashes in 10 minutes.
- *Server → Statistics* shows CPU, memory and disk for the last 1 h, 6 h or 24 h. The Console tab has a search box and a *Download log* button.
- *Admin → Notifications* sends a message to the Telegram admin and/or a webhook URL (the JSON has `content` and `text` fields, so Discord and Slack webhooks work) when a server crashes, auto-restart gives up, a limit stops a server, or a node goes offline or passes 90% of its quota.

---

## Custom eggs

*Admin → Eggs* imports an egg from JSON, and it shows up in **Create Server** under *Custom*. Example:

```json
{
  "name": "My Game",
  "group": "Custom",
  "startup": "echo Installing; touch installed.flag",
  "then": "./start.sh -port $SERVER_PORT -name \"$SERVER_NAME\"",
  "port": 7777,
  "arch": "x64",
  "vars": [{ "key": "SERVER_NAME", "name": "Server name", "desc": "Shown to players.", "def": "My Server" }],
  "files": { "start.sh": "#!/bin/sh\nsleep 3600\n" }
}
```

`startup` runs first. When it succeeds the server switches to `then` (and starts it). `vars` become environment variables and appear in the Startup tab. `files` are created in the new server. Use `"arch": "x64"` if it needs an x86_64 machine.

---

## Backups to remote storage

*Admin → Backup storage* copies every new backup to **S3-compatible storage** (AWS S3, Cloudflare R2, MinIO, Backblaze B2) or a **WebDAV** server (Nextcloud and others). It applies to the main node and every connected node. Backups also stay on the device.

---

## Telegram bot (optional)

Create accounts and servers from Telegram.

1. Create a bot with [@BotFather](https://t.me/BotFather) and copy the token.
2. Open **Admin Panel → Telegram Bot**, enter your Telegram ID (from [@userinfobot](https://t.me/userinfobot)) and the bot token, then press **Save** and **Start**. You can stop the bot there at any time. (The terminal command `server bot <TOKEN> <OWNER_ID>` still works too.)
3. Send `/start` to your bot.

Commands: `/start`, `/cancel`, `/id`, and for the owner `/allow <ID>` and `/disallow <ID>`.

The owner can assign a server to any account. Allowed users can only assign servers to accounts they created, and must set RAM, CPU and disk limits (max 4096 MB, 400%, 10240 MB). Accounts made by the bot are always **Member**.

**Security:** a member can change the startup command of their server in the web panel, which runs commands on your phone. Only `/allow` people you fully trust.

---

## Nodes (run servers on other devices)

Install [LocalServers-Node](https://github.com/aksell1800/LocalServers-Node) on another phone, VPS or Linux machine. It prints a **connect code**.

1. Open **Admin → Node → Add node**, paste the code, and set the node's **RAM** and **Storage** quota in MiB (0 = unlimited).
2. In **Create Server**, choose the node. The server's RAM and disk limits count against that quota, and the server runs and stores its files on that node.
3. Console, files, backups, schedules and the rest work as usual, through the main panel.

The panel must be able to reach the node (same network, Tailscale, or a public IP). The connect code holds the node's secret, so keep it private. Servers cannot be moved between nodes, and the Telegram and WhatsApp bots create servers on the main node.

---

## Resource limits (RAM, CPU % & disk)

**Disk limit** (MB, 0 = unlimited) is a soft limit: uploads and starts are refused when it is reached, and a running server that exceeds it is stopped. Backups are not counted. Only admins can change it in the web panel.

Set them in **Create Server**, or change them later in **Server → Settings → Resources**.

- **RAM limit (MB)** — `0` means unlimited, otherwise at least `128`. For Java servers it sets `-Xmx`; for every server the panel stops the process if its memory goes over the limit.
- **CPU limit (%)** — type any value (for example `50`, `150`, `300`); `0` = no limit. **100% = 1 core**, so the maximum is *cores × 100%*. The server page, graph and server list show `usage% / limit%`. Older servers that used a whole-core limit are converted automatically (1 core = 100%).

Notes:

- The **CPU limit applies immediately**, even while the server is running.
- A **RAM change** reaches the Java heap after a restart (use the **Save & restart** button).
- Android does not allow cgroups without root, so the CPU cap is a **soft limit**: the panel briefly pauses and resumes the server process so its average usage stays at the limit. Java servers also get `-XX:ActiveProcessorCount`, and Node/Python/native libraries get matching thread-count variables. Very low limits can cause short lag spikes on busy Minecraft servers.

---

## Node page

Tap **Node** in the top bar to see information about the device that hosts the panel:

```
Device name  : <your Termux user, e.g. u0_a123>
Memory       : Usage / Total
Storage      : Used / Total
Architecture : ARM 64 Bit  (or ARM 32 Bit)
```

The device name is your Termux username by default. Set `DEVICE_NAME` to show a custom name.

---

## Minecraft notes

- Pick the egg and version when creating the server. The jar and the right Java version are installed automatically (Java 17 for 1.17 – 1.20.4, Java 21 for 1.20.5+).
- Accept the Minecraft EULA in the create dialog, or you will be asked the first time you press **Start**.
- **Spigot** uses BuildTools and can take 10 – 30 minutes on a phone.
- **Bedrock** servers use [PowerNukkitX](https://github.com/PowerNukkitX/PowerNukkitX) (Java based).
- Use the **Add-ons** tab to install plugins (Paper / Purpur / Spigot), mods (Fabric) and resource packs.

---

## Project structure

```
LocalServers/
├── server.js          # Panel backend (HTTP API, accounts & roles, process manager, monitoring, CPU/RAM limits)
├── eggs.js            # Rust, Source Engine, voice server and Node/Python eggs with their variables
├── install.sh         # One-command installer (Termux, Debian, Ubuntu)
├── install-command.sh # Installs the `server` command
├── bin/server         # The `server` command
├── mc.js              # Minecraft helpers (versions, installers, Java, Modrinth add-ons)
├── public/
│   └── index.html     # Web interface (single file)
├── android/           # Kotlin app: runs the panel and Node.js on the phone
├── .github/workflows/
│   └── android.yml    # Builds the APK (includes the node runtime) and attaches it to a release
├── boot-setup.sh      # Termux:Boot auto-start helper
├── screenshots/       # Images used in the README preview
├── package.json
├── .gitignore
└── README.md
```

`data/` (servers, backups, accounts, sessions, JDKs) is created automatically on the first run.

---

## Security

- The panel listens on all network interfaces (`0.0.0.0`) and is protected only by account passwords (stored hashed with scrypt; 8 wrong logins from one address block further attempts for 5 minutes). Use it on trusted networks and do not expose the port to the internet.
- Change the generated admin password in **Account** after your first login. Only give **Admin** to people you fully trust: admins can run commands on your phone through server startup commands.
- Never commit the `data/` folder — it contains accounts, login sessions and server files (already covered by `.gitignore`).

## Troubleshooting

- **Forgot the admin password** — stop the panel, delete `data/users.json` and `data/sessions.json`, then start again. A new `admin` account is created (password from `PANEL_PASSWORD`, or a new one printed in the terminal). Other accounts must be added again; your servers are untouched.
- **Server stops with "RAM limit exceeded"** — raise the RAM limit in *Settings → Resources*.
- **Java not found / install failed** — run `pkg install openjdk-17` (or `openjdk-21`) manually and press **Reinstall**.
- **Panel stops when the screen turns off** — run `termux-wake-lock` and disable battery optimization for Termux.

---

## Bot Server Preview

### WhatsApp

<img src="screenshots/bot-whatsapp.jpg" alt="WhatsApp" width="100%">

### Telegram

<img src="screenshots/bot-telegram.jpg" alt="Telegram" width="100%">


The WhatsApp bot lives in its own repository: [LocalServers-WhatsApp](https://github.com/aksell1800/LocalServers-WhatsApp).

## License

Add a license of your choice (for example MIT) before publishing.
