#!/data/data/com.termux/files/usr/bin/sh
# Installs the `server` command into Termux. Run once from the project folder:  sh install-command.sh
DIR="$(cd "$(dirname "$0")" && pwd)"
TARGET="${PREFIX:-/data/data/com.termux/files/usr}/bin/server"
sed "s|__DIR__|$DIR|" "$DIR/bin/server" > "$TARGET" && chmod +x "$TARGET" || { echo "Could not write $TARGET"; exit 1; }
echo "Installed. Try:  server start"
