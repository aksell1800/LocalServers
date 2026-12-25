#!/usr/bin/env sh
# LocalServers installer for Termux and Debian/Ubuntu. Run it again later to update.
#   curl -fsSL https://raw.githubusercontent.com/aksell1800/LocalServers/main/install.sh | sh
set -e
REPO="${LS_REPO:-https://github.com/aksell1800/LocalServers.git}"
DIR="${LS_DIR:-$HOME/LocalServers}"
say() { printf '\n\033[1;32m==>\033[0m %s\n' "$*"; }
have() { command -v "$1" >/dev/null 2>&1; }
node_ok() { have node && node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>18||(a===18&&b>=15)?0:1)'; }

if [ -d /data/data/com.termux/files/usr ]; then OS=termux
elif have apt-get; then OS=debian
else
  echo "This installer supports Termux and Debian/Ubuntu."
  echo "Install Node.js 18.15 or newer and git, then: git clone $REPO && cd LocalServers && sh install-command.sh"
  exit 1
fi
SUDO=""; [ "$(id -u)" != 0 ] && have sudo && SUDO=sudo

if [ -z "$LS_SKIP_DEPS" ]; then
  say "Installing packages"
  case "$OS" in
    termux) pkg update -y && pkg install -y git nodejs python unzip unrar xz-utils tar curl ;;
    debian)
      $SUDO apt-get update -y
      $SUDO apt-get install -y git curl unzip tar xz-utils bzip2 ca-certificates python3
      if ! node_ok; then
        curl -fsSL https://deb.nodesource.com/setup_22.x | $SUDO -E bash -
        $SUDO apt-get install -y nodejs
      fi ;;
  esac
fi
node_ok || { echo "Node.js 18.15 or newer is required."; exit 1; }

say "Getting LocalServers"
if [ -d "$DIR/.git" ]; then git -C "$DIR" pull --ff-only; else git clone --depth 1 "$REPO" "$DIR"; fi

say "Installing the 'server' command"
cd "$DIR"
sh install-command.sh
export PATH="$HOME/.local/bin:$PATH"

say "Starting the panel"
if have server; then server start; else echo "Run: server start (add $HOME/.local/bin to your PATH first)"; fi
