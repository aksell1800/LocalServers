#!/data/data/com.termux/files/usr/bin/sh
# Run once inside the local-servers folder: sh boot-setup.sh
DIR="$(pwd)"
mkdir -p ~/.termux/boot
cat > ~/.termux/boot/start-local-servers.sh <<EOT
#!/data/data/com.termux/files/usr/bin/sh
termux-wake-lock
cd "$DIR"
node server.js >> "$DIR/panel.log" 2>&1
EOT
chmod +x ~/.termux/boot/start-local-servers.sh
echo "Done. Boot script: ~/.termux/boot/start-local-servers.sh"
