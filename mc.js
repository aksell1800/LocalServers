// Minecraft helpers for Local Servers: version lists, auto-install, Modrinth add-ons
const fs=require('fs'),path=require('path'),{pipeline}=require('stream/promises'),{Readable}=require('stream');
const E=process.env,A={mojang:E.MC_MOJANG||'https://piston-meta.mojang.com',paper:E.MC_PAPER||'https://fill.papermc.io',purpur:E.MC_PURPUR||'https://api.purpurmc.org',fabric:E.MC_FABRIC||'https://meta.fabricmc.net',spigot:E.MC_SPIGOT||'https://hub.spigotmc.org',modrinth:E.MC_MODRINTH||'https://api.modrinth.com',gh:E.MC_GH||'https://api.github.com'};
const UA={'User-Agent':'LocalServers/1.0 (Termux panel)'},enc=encodeURIComponent;
const get=async u=>{const r=await fetch(u,{headers:UA});if(!r.ok)throw new Error('HTTP '+r.status+' from '+new URL(u).host);return r.json()};
const cache={},memo=async(k,f)=>{const c=cache[k];if(c&&Date.now()-c.t<6e5)return c.v;const v=await f();cache[k]={v,t:Date.now()};return v};
const cmp=(a,b)=>{const x=a.split('.').map(Number),y=b.split('.').map(Number);for(let i=0;i<3;i++){const d=(x[i]||0)-(y[i]||0);if(d)return d}return 0},rel=v=>/^\d+\.\d+(\.\d+)?$/.test(v)&&cmp(v,'1.17')>=0;
const EGGS={vanilla:{},paper:{plug:['paper','spigot','bukkit']},purpur:{plug:['purpur','paper','spigot','bukkit']},spigot:{plug:['spigot','bukkit']},fabric:{mod:1},bedrock:{bedrock:1}};
const gh=()=>memo('gh',()=>get(A.gh+'/repos/PowerNukkitX/PowerNukkitX/releases?per_page=30')),mojang=()=>memo('mj',()=>get(A.mojang+'/mc/game/version_manifest_v2.json'));
async function versions(egg){if(!EGGS[egg])throw new Error('Unknown egg');return memo('v:'+egg,async()=>{
  if(egg==='bedrock')return(await gh()).filter(r=>!r.draft).map(r=>r.tag_name);
  if(egg==='paper'){const j=await get(A.paper+'/v3/projects/paper');return(Array.isArray(j.versions)?j.versions:Object.values(j.versions).flat()).filter(rel).sort((a,b)=>cmp(b,a))}
  if(egg==='purpur')return(await get(A.purpur+'/v2/purpur')).versions.filter(rel).sort((a,b)=>cmp(b,a));
  return(await mojang()).versions.filter(v=>v.type==='release'&&rel(v.id)).map(v=>v.id)})}
async function jarUrl(egg,v){
  if(egg==='vanilla'){const e=(await mojang()).versions.find(x=>x.id===v);if(!e)throw new Error('Unknown version '+v);return(await get(e.url)).downloads.server.url}
  if(egg==='paper'){const b=await get(`${A.paper}/v3/projects/paper/versions/${v}/builds/latest`),d=b.downloads||{};return(d['server:default']||Object.values(d)[0]).url}
  if(egg==='purpur')return`${A.purpur}/v2/purpur/${v}/latest/download`;
  if(egg==='fabric'){const[l,i]=await Promise.all([get(A.fabric+'/v2/versions/loader'),get(A.fabric+'/v2/versions/installer')]);return`${A.fabric}/v2/versions/loader/${v}/${(l.find(x=>x.stable)||l[0]).version}/${(i.find(x=>x.stable)||i[0]).version}/server/jar`}
  const r=(await gh()).find(x=>x.tag_name===v),a=((r&&r.assets)||[]).filter(x=>/\.jar$/.test(x.name)&&!/sources|javadoc/i.test(x.name)),b=a.find(x=>/shaded|all/i.test(x.name))||a.sort((p,q)=>q.size-p.size)[0];
  if(!b)throw new Error('No .jar asset found in release '+v);return b.browser_download_url}
async function dl(url,dest,log){log('Downloading '+url.split('?')[0]+'\n');const r=await fetch(url,{headers:UA});if(!r.ok)throw new Error('Download failed: HTTP '+r.status);
  await pipeline(Readable.fromWeb(r.body),fs.createWriteStream(dest));log('Saved '+path.basename(dest)+' ('+(fs.statSync(dest).size/1048576).toFixed(1)+' MB)\n')}
// ---- Java selection: pick the right JDK per Minecraft version (or from the jar itself) ----
const{execFile,execFileSync}=require('child_process'),PREFIX=process.env.PREFIX||'/data/data/com.termux/files/usr';
const javaNeed=v=>+v.split('.')[0]>=26?25:cmp(v,'1.20.5')>=0?21:17;
const jv=bin=>new Promise(r=>execFile(bin,['-version'],{timeout:20000},(e,so,se)=>{const m=/version "(\d+)/.exec(se+so);r(m?+m[1]:0)}));
function jarMajor(jar){try{const mf=execFileSync('unzip',['-p',jar,'META-INF/MANIFEST.MF'],{encoding:'utf8',maxBuffer:1<<20}),c=/Main-Class:\s*(\S+)/.exec(mf);if(!c)return 0;
  const b=execFileSync('unzip',['-p',jar,c[1].replace(/\./g,'/')+'.class'],{maxBuffer:1<<24});return b.length>8&&b.readUInt32BE(0)===0xCAFEBABE?b.readUInt16BE(6)-44:0}catch{return 0}}
const IS_TERMUX=fs.existsSync('/data/data/com.termux');
// Debian and Ubuntu keep JDKs in /usr/lib/jvm, for example java-21-openjdk-amd64
const linuxJvms=n=>{try{return fs.readdirSync('/usr/lib/jvm').filter(d=>new RegExp('^(java-'+n+'-|jdk-?'+n+'|temurin-'+n+')').test(d)).map(d=>path.join('/usr/lib/jvm',d,'bin','java'))}catch{return[]}};
async function findJava(n,root){for(const c of[path.join(root,String(n),'bin','java'),path.join(PREFIX,'lib','jvm','java-'+n+'-openjdk','bin','java'),...linuxJvms(n),'java']){if(c!=='java'&&!fs.existsSync(c))continue;if(await jv(c)===n)return c}return null}
async function ensureJava(n,{jdkRoot,log,sh}){let j=await findJava(n,jdkRoot);if(j)return j;log('Java '+n+' not found, installing…\n');
  if(!IS_TERMUX)throw new Error('Java '+n+' is not installed. Install it first: sudo apt install -y openjdk-'+n+'-jre-headless');
  if(!await jv('java')){if(await sh('pkg install -y openjdk-'+n))throw new Error('Could not install Java '+n+' (try: pkg install openjdk-'+n+')')}
  else{const D=path.join(jdkRoot,String(n));if(await sh(`set -e; T=$(mktemp -d); cd "$T"; apt download openjdk-${n}; dpkg-deb -x openjdk-${n}_*.deb x; mkdir -p "${jdkRoot}"; rm -rf "${D}"; mv "x${PREFIX}/lib/jvm/java-${n}-openjdk" "${D}"; cd /; rm -rf "$T"`))throw new Error('Java '+n+' is not available in the Termux repo (check: pkg search openjdk)')}
  j=await findJava(n,jdkRoot);if(!j)throw new Error('Java '+n+' was installed but does not run');return j}
async function install(s,v,eula,{dir,log,sh,jdkRoot}){const e=s.type,jar=path.join(dir,'server.jar');
  if(!EGGS[e]||!(await versions(e)).includes(v))throw new Error('Unknown version '+v);
  const need=EGGS[e].bedrock?0:javaNeed(v);let n=need,java;const J={jdkRoot,log,sh};
  log('\x1b[36m[panel] Installing '+e+' '+v+'\x1b[0m\n');
  if(e==='spigot'){java=await ensureJava(n,J);if(await sh('command -v git >/dev/null 2>&1 || pkg install -y git'))throw new Error('Could not install git');
    await dl(A.spigot+'/jenkins/job/BuildTools/lastSuccessfulBuild/artifact/target/BuildTools.jar',path.join(dir,'BuildTools.jar'),log);log('Running BuildTools, this can take 10-30 minutes on a phone…\n');
    const pre=java.includes('/')?`export PATH="${path.dirname(java)}:$PATH"; `:'';
    if(await sh(pre+`"${java}" -Xmx1024M -jar BuildTools.jar --rev ${v} && mv -f spigot-${v}.jar server.jar`))throw new Error('BuildTools failed')}
  else{await dl(await jarUrl(e,v),jar,log);n=Math.max(need,jarMajor(jar))||21;log('Required Java: '+n+'\n');java=await ensureJava(n,J)}
  if(eula&&!EGGS[e].bedrock)fs.writeFileSync(path.join(dir,'eula.txt'),'eula=true\n');
  s.mcver=v;s.java=java;s.jmajor=n;s.startup='{JAVA} -Xms128M -Xmx{MEM}M -XX:ActiveProcessorCount={CORES} -jar server.jar'+(EGGS[e].bedrock?'':' nogui')}
// ---- add-ons (Modrinth), filtered by the server's Minecraft version ----
function ld(s,t){const e=EGGS[s.type]||{};if(!s.mcver)throw new Error('Server version unknown');
  if(t==='resourcepack'&&!e.bedrock)return[];if(t==='plugin'&&e.plug)return e.plug;if(t==='mod'&&e.mod)return['fabric'];throw new Error(t+'s are not supported on '+s.type)}
function setProp(f,o){let L=[];try{L=fs.readFileSync(f,'utf8').split('\n')}catch{}for(const[k,v]of Object.entries(o)){const i=L.findIndex(l=>l.startsWith(k+'='));i>=0?L[i]=k+'='+v:L.push(k+'='+v)}fs.writeFileSync(f,L.join('\n').replace(/\n*$/,'\n'))}
async function search(s,t,q){const l=ld(s,t),f=[['project_type:'+t],['versions:'+s.mcver]];if(l.length)f.push(l.map(x=>'categories:'+x));
  const j=await get(`${A.modrinth}/v2/search?limit=20&query=${enc(q||'')}&facets=${enc(JSON.stringify(f))}`);return j.hits.map(h=>({id:h.project_id,title:h.title,desc:h.description,dl:h.downloads}))}
async function addon(s,t,p,dir){const l=ld(s,t);if(!p)throw new Error('No project selected');
  const vs=await get(`${A.modrinth}/v2/project/${enc(p)}/version?game_versions=${enc(JSON.stringify([s.mcver]))}`+(l.length?`&loaders=${enc(JSON.stringify(l))}`:''));
  if(!vs.length)throw new Error('No compatible version for Minecraft '+s.mcver);const f=vs[0].files.find(x=>x.primary)||vs[0].files[0],name=path.basename(f.filename);
  if(t==='resourcepack'){setProp(path.join(dir,'server.properties'),{'resource-pack':f.url,'resource-pack-sha1':(f.hashes&&f.hashes.sha1)||''});return name+' set as the server resource pack. Restart to apply.'}
  const sub=t==='plugin'?'plugins':'mods';fs.mkdirSync(path.join(dir,sub),{recursive:true});await dl(f.url,path.join(dir,sub,name),()=>{});return'Installed '+name+' into '+sub+'/'}
module.exports={EGGS,versions,install,search,addon};
