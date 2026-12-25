#!/usr/bin/env sh
# Installs the `server` command. Run once from the project folder:  sh install-command.sh
DIR="$(cd "$(dirname "$0")" && pwd)"
if [ -d /data/data/com.termux/files/usr/bin ]; then TARGET="${PREFIX:-/data/data/com.termux/files/usr}/bin/server"   # Termux
elif [ -w /usr/local/bin ]; then TARGET="/usr/local/bin/server"                                                      # Linux as root
else mkdir -p "$HOME/.local/bin"; TARGET="$HOME/.local/bin/server"; fi                                               # Linux as a normal user
sed "s|__DIR__|$DIR|" "$DIR/bin/server" > "$TARGET" && chmod +x "$TARGET" || { echo "Could not write $TARGET"; exit 1; }
echo "Installed to $TARGET"
case ":$PATH:" in *":$(dirname "$TARGET"):"*) ;; *) echo "Add $(dirname "$TARGET") to your PATH to use the command." ;; esac
echo "Installed. Try:  server start"
