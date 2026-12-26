// Eggs other than Minecraft. Shared by the main panel and the node daemon.
// Egg fields: startup (what the first start runs), then (what it switches to when that succeeds), vars (shown in the Startup tab and
// passed to the process as environment variables), port (default primary port), arch ('x64' = needs an x86_64 machine).
const GIT = 'if [ -n "$GIT_REPO" ] && [ -z "$(ls -A . 2>/dev/null)" ]; then git clone --depth 1 ${GIT_BRANCH:+-b "$GIT_BRANCH"} "$GIT_REPO" .; fi';
const X64 = '[ "$(uname -m)" = x86_64 ] || { echo "This egg needs an x86_64 machine (a VPS). This device is $(uname -m)."; exit 1; }';
const STEAM = app => `${X64}; mkdir -p steamcmd && ( [ -x steamcmd/steamcmd.sh ] || curl -fsSL https://steamcdn-a.akamaihd.net/client/installer/steamcmd_linux.tar.gz | tar xz -C steamcmd ) && ./steamcmd/steamcmd.sh +force_install_dir "$PWD" +login anonymous +app_update ${app} validate +quit`;
const v = (key, name, desc, def = '') => ({ key, name, desc, def });
const GITVARS = [v('GIT_REPO', 'Git repository', 'Optional. A public Git repository (https://...) cloned into an empty server on its first start.'), v('GIT_BRANCH', 'Git branch', 'Optional. The branch to clone. Leave empty for the default branch.')];
const src = (name, app, game, map, extra = '', more = []) => ({
  name, group: 'Source Engine', arch: 'x64', port: 27015, startup: STEAM(app),
  then: `./srcds_run -game ${game} -console -port $SERVER_PORT +maxplayers $MAX_PLAYERS +map $MAP ${extra}`.trim(), thenStart: true,
  vars: [v('MAP', 'Map', 'The map the server starts on.', map), v('MAX_PLAYERS', 'Max players', 'Player slots.', '16'), ...more],
});
module.exports = {
  patch: {
    node: {
      startup: `${GIT}; npm install $NPM_PACKAGES`,
      then: `if [ -f package.json ] && grep -q '"start"' package.json; then npm start; else node "$MAIN_FILE"; fi`, thenStart: true,
      vars: [v('MAIN_FILE', 'Main file', 'The file Node.js runs when package.json has no start script, for example index.js or src/bot.js.', 'index.js'),
        v('NPM_PACKAGES', 'Extra npm packages', 'Packages installed on every start, separated by spaces, for example discord.js express. Leave empty if you use package.json.'), ...GITVARS],
    },
    python: {
      startup: `${GIT}; if [ -f requirements.txt ]; then pip install -r requirements.txt; fi; if [ -n "$PY_PACKAGES" ]; then pip install $PY_PACKAGES; fi; python "$MAIN_FILE"`,
      vars: [v('MAIN_FILE', 'Main file', 'The Python file that is run, for example main.py or bot.py.', 'main.py'),
        v('PY_PACKAGES', 'Extra pip packages', 'Packages installed on every start, separated by spaces. requirements.txt is installed automatically.'), ...GITVARS],
    },
  },
  extra: {
    rust: {
      name: 'Rust', group: 'Rust', arch: 'x64', port: 28015, startup: STEAM(258550),
      then: 'export LD_LIBRARY_PATH="$PWD/RustDedicated_Data/Plugins/x86_64:$PWD:$LD_LIBRARY_PATH"; ./RustDedicated -batchmode +server.port $SERVER_PORT +server.hostname "$SERVER_NAME" +server.identity default +server.maxplayers $MAX_PLAYERS +server.worldsize $WORLD_SIZE +server.seed $SEED +rcon.port $RCON_PORT +rcon.web 1 +rcon.password "$RCON_PASSWORD"', thenStart: true,
      vars: [v('SERVER_NAME', 'Server name', 'The name shown in the server browser.', 'My Rust Server'), v('MAX_PLAYERS', 'Max players', 'Player slots.', '50'), v('WORLD_SIZE', 'World size', 'Map size, 1000 to 6000.', '3000'), v('SEED', 'Map seed', 'The seed of the generated map.', '12345'), v('RCON_PORT', 'RCON port', 'Port for remote console access.', '28016'), v('RCON_PASSWORD', 'RCON password', 'Change this before you open the server.', 'changeme')],
    },
    cs2: { ...src('Counter-Strike 2', 730, 'cs2', 'de_dust2', '', [v('STEAM_TOKEN', 'Steam game server token', 'Optional. Needed to be listed publicly.')]),
      then: './game/bin/linuxsteamrt64/cs2 -dedicated -console -usercon -port $SERVER_PORT -maxplayers $MAX_PLAYERS +map $MAP ${STEAM_TOKEN:+ +sv_setsteamaccount "$STEAM_TOKEN"}' },
    gmod: src("Garry's Mod", 4020, 'garrysmod', 'gm_flatgrass', '+gamemode $GAMEMODE', [v('GAMEMODE', 'Gamemode', 'The gamemode to run.', 'sandbox')]),
    tf2: src('Team Fortress 2', 232250, 'tf', 'cp_dustbowl', '', []),
    l4d2: src('Left 4 Dead 2', 222860, 'left4dead2', 'c1m1_hotel', '', []),
    css: src('Counter-Strike: Source', 232330, 'cstrike', 'de_dust2', '', []),
    source: { ...src('Source Engine (custom)', 740, 'x', 'de_dust2', '', [v('APP_ID', 'Steam app ID', 'The SteamCMD app ID of the dedicated server to install.', '740'), v('GAME', 'Game folder', 'The value of -game, for example cstrike or tf.', 'csgo')]),
      startup: STEAM('$APP_ID'), then: './srcds_run -game $GAME -console -port $SERVER_PORT +maxplayers $MAX_PLAYERS +map $MAP' },
    ts3: {
      name: 'TeamSpeak 3', group: 'Voice Servers', arch: 'x64', port: 9987,
      startup: `${X64}; curl -fsSL https://files.teamspeak-services.com/releases/server/3.13.7/teamspeak3-server_linux_amd64-3.13.7.tar.bz2 | tar xj --strip-components=1`,
      then: './ts3server_minimal_runscript.sh default_voice_port=$SERVER_PORT query_port=$QUERY_PORT filetransfer_port=$FILE_PORT license_accepted=1', thenStart: true,
      vars: [v('QUERY_PORT', 'Query port', 'ServerQuery port.', '10011'), v('FILE_PORT', 'File transfer port', 'File transfer port.', '30033')],
    },
    mumble: {
      name: 'Mumble', group: 'Voice Servers', port: 64738,
      startup: 'M="$(command -v mumble-server || command -v murmurd)"; [ -n "$M" ] || { echo "Install the Mumble server first (Termux: pkg install murmur, Debian/Ubuntu: apt install mumble-server)"; exit 1; }; printf "port=%s\\nusers=%s\\nwelcometext=%s\\n" "$SERVER_PORT" "$MAX_USERS" "$WELCOME" > murmur.ini; exec "$M" -fg -ini murmur.ini',
      vars: [v('MAX_USERS', 'Max users', 'User slots.', '100'), v('WELCOME', 'Welcome text', 'Shown when someone connects.', 'Welcome to the server')],
    },
  },
};

// Pterodactyl egg (PTDL_v2 export) -> LocalServers egg. {{VAR}} in the startup becomes $VAR, variables become environment
// variables, and the installation script runs on the first start (then the startup command runs).
const PTDL_RESERVED = /^(PATH|HOME|SHELL|USER|LOGNAME|PWD|IFS|LD_.*|NODE_.*|SERVER_PORT|SERVER_IP|BASH_ENV|ENV|PYTHON.*|NPM_.*)$/i;
function fromPtdl(o) {
  const str = v => (v == null ? '' : String(v));
  const keyMap = {};
  const envName = raw => {
    let k = str(raw).toUpperCase().replace(/[^A-Z0-9_]/g, '_').replace(/^[^A-Z]+/, '');
    if (k && PTDL_RESERVED.test(k)) k = 'EGG_' + k;
    return k.slice(0, 31);
  };
  const vars = (Array.isArray(o.variables) ? o.variables : []).slice(0, 20).map((v, i) => {
    const orig = str(v && v.env_variable);
    const key = envName(orig) || 'VAR_' + (i + 1);
    keyMap[orig] = key;
    return {
      key,
      name: (str(v && v.name).trim() || key).slice(0, 40),
      desc: str(v && v.description).slice(0, 300),
      def: str(v && v.default_value).replace(/[^\w .:\/@=,+~-]/g, '').slice(0, 300),
    };
  });
  const toEnv = s => str(s).replace(/\{\{\s*(\w+)\s*\}\}/g, (m, n) => '$' + (keyMap[n] || (/^SERVER_(PORT|IP)$/.test(n) ? n : envName(n)) || 'VAR'));
  const start = toEnv(o.startup).trim();
  if (!start) throw new Error('This egg has no startup command');
  const install = str(o.scripts && o.scripts.installation && o.scripts.installation.script).replace(/\/mnt\/server/g, '.').trim();
  const out = {
    name: str(o.name).trim().slice(0, 40) || 'Imported egg',
    group: 'Pterodactyl',
    port: /minecraft/i.test(str(o.name)) ? 25565 : 3000,
    vars,
  };
  if (install) { out.startup = toEnv(install); out.then = start; } else out.startup = start;
  return out;
}
module.exports.fromPtdl = fromPtdl;
