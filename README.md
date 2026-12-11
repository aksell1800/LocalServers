# LocalServers - Panel Termux

## Dashboard Preview

<table>
  <tr>
    <td align="center"><b>Dashboard</b></td>
    <td align="center"><b>Create Server</b></td>
    <td align="center"><b>Node</b></td>
  </tr>
  <tr>
    <td><img src="screenshots/242649.jpg" alt="Dashboard" width="260"></td>
    <td><img src="screenshots/242650.jpg" alt="Create Server with RAM and CPU limit" width="260"></td>
    <td><img src="screenshots/242647.jpg" alt="Node page: device name, memory, storage, architecture" width="260"></td>
  </tr>
</table>

A lightweight, Pterodactyl-style web panel that runs **entirely inside Termux** on your Android phone.
Host your own **Node.js bots**, **Python bots** and **Minecraft servers** (Vanilla, Paper, Purpur, Spigot, Fabric and Bedrock) and manage them from any browser.

No database, no `npm install`, no external dependencies — just Node.js.

---

## Features

- **Dashboard** with live status, CPU, memory and disk usage per server
- **Live console** with command input and real-time CPU / memory graphs
- **Resource limits** — set a **RAM** limit and a custom **CPU limit (%)** when creating a server, and **edit them anytime** in *Settings → Resources*
- **Runtime** — how long a server has been running, shown as `y` years, `m` months, `w` weeks, `d` days, `h` hours, `m` minutes, `s` seconds
- **Dark / light mode** — a real toggle switch in the top bar; your choice is remembered
- **Node page** — device name, memory usage, storage usage and CPU architecture (ARM 64/32 Bit) at a glance
- **File manager** — edit, upload, download, rename, move, copy, compress and extract (`zip`, `rar`, `tar`, `gz`, `xz`)
- **Backups** (`.tar.gz`, last 10 kept) and **Schedules** (cron: start / stop / restart / command / backup)
- **Startup command** and **environment variables** editor
- **Minecraft eggs:** Vanilla, Paper, Purpur, Spigot (BuildTools), Fabric, Bedrock (PowerNukkitX)
  - Pick any version; the server jar is downloaded automatically
  - The correct Java version is installed automatically (without touching your system Java)
  - **Add-ons** tab: install plugins, mods and resource packs from [Modrinth](https://modrinth.com), filtered by your server version
- Auto-start servers when the panel (or the phone) boots
- **Accounts** — username + password login, two roles (**Admin** / **Member**), and the login is remembered per device/browser (stays signed in until you press *Logout*)

---

## Requirements

- An Android phone with **Termux** installed from **[F-Droid](https://f-droid.org/packages/com.termux/)** or **[GitHub](https://github.com/termux/termux-app/releases)** (the Google Play version is outdated and will not work)
- Internet connection (for installing packages and downloading Minecraft jars)
- Node.js **18.15 or newer** (installed below)
- Recommended for Minecraft: **4 GB RAM or more** and some free storage

---

## Installation (with Git)

### 1. Update Termux and install the required packages

```bash
pkg update && pkg upgrade -y
pkg install git nodejs python unzip unrar xz-utils tar -y
```

> Java is **not** required up front. It is installed automatically the first time you create a Minecraft server.

### 2. Clone the repository

```bash
git clone https://github.com/YOUR_USERNAME/LocalServers.git
cd LocalServers
```

> Replace `YOUR_USERNAME` with the GitHub account that hosts this repository.

### 3. Start the panel

```bash
node server.js
```

On the very first run the terminal prints the address and the first **admin login**:

```
Local Servers running at http://localhost:3000
First login -> username: admin   password: a1b2c3d4
```

### 4. Open the panel

Open a browser on your phone and go to:

```
http://localhost:3000
```

To open it from another device on the same Wi-Fi, use the phone's IP address instead, for example `http://192.168.1.20:3000`.
Accounts are stored (passwords hashed) in `data/users.json`.

---

## Updating

```bash
cd LocalServers
git pull
node server.js
```

Your servers and settings live in the `data/` folder, which is ignored by Git, so updates never overwrite them.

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

## Resource limits (RAM & CPU %)

Set them in **Create Server**, or change them later in **Server → Settings → Resources**.

- **RAM limit (MB)** — `0` means unlimited, otherwise at least `128`. For Java servers it sets `-Xmx`; for every server the panel stops the process if its memory goes over the limit.
- **CPU limit (%)** — type any value (for example `50`, `150`, `300`) or tap a preset; `0` / `Unlimited` = no limit. **100% = 1 core**, so the maximum is *cores × 100%*. The server page, graph and server list show `usage% / limit%`. Older servers that used a whole-core limit are converted automatically (1 core = 100%).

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
├── mc.js              # Minecraft helpers (versions, installers, Java, Modrinth add-ons)
├── public/
│   └── index.html     # Web interface (single file)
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

## License

Add a license of your choice (for example MIT) before publishing.
