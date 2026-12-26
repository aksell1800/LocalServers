// Local Servers - panel ala Pterodactyl untuk Termux (tanpa dependency, cuma Node.js)
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto'),{spawn}=require('child_process'),os=require('os'),mc=require('./mc'),startBot=process.env.LS_NODE==='1'?null:require('./telegram'),https=require('https');
const NODE_MODE=process.env.LS_NODE==='1',PORT=+process.env.PORT||(NODE_MODE?3100:3000),ROOT=path.join(__dirname,'data'),SV=path.join(ROOT,'servers'),DB=path.join(ROOT,'servers.json'),CFG=path.join(ROOT,'config.json');
fs.mkdirSync(SV,{recursive:true});
// ---- accounts (username + password, roles: admin / member) ----
const ADMPW=path.join(ROOT,'admin-password.txt'),USERS=path.join(ROOT,'users.json'),SESS=path.join(ROOT,'sessions.json'),SESS_MS=365*864e5;
let cfg={};try{cfg=JSON.parse(fs.readFileSync(CFG))}catch{}
const hashPw=(pw,salt=crypto.randomBytes(16).toString('hex'))=>({salt,hash:crypto.scryptSync(String(pw),salt,32).toString('hex')});
const forgetPw=u=>{if(u.username==='admin')try{fs.unlinkSync(ADMPW)}catch{}}; // the saved first-run password is removed once it is changed
const pwOK=(u,pw)=>{try{return crypto.timingSafeEqual(Buffer.from(u.hash,'hex'),crypto.scryptSync(String(pw),u.salt,32))}catch{return false}};
const wr=(f,d)=>fs.writeFileSync(f,JSON.stringify(d,null,1),{mode:0o600});
let users=[];try{users=JSON.parse(fs.readFileSync(USERS))}catch{}
const saveUsers=()=>wr(USERS,users);
// ---- history of CPU, memory and disk (30 s samples, 24 h, kept in data/history) ----
const HIST={},HIST_DIR=path.join(ROOT,'history');fs.mkdirSync(HIST_DIR,{recursive:true});
const histOf=id=>HIST[id]||(HIST[id]=(()=>{try{return JSON.parse(fs.readFileSync(path.join(HIST_DIR,id+'.json')))}catch{return[]}})());
let hTick=0;setInterval(async()=>{hTick++;for(const sv of servers){const rt=R(sv.id),h=histOf(sv.id);let d=null;if(hTick%5===0){try{d=await used(sv)}catch{}}
  h.push({t:Date.now(),c:rt.proc&&rt.stats?rt.stats.cpu:0,r:rt.proc&&rt.stats?rt.stats.ram:0,d});if(h.length>2880)h.shift()}
  if(hTick%10===0)for(const id in HIST)try{fs.writeFileSync(path.join(HIST_DIR,id+'.json'),JSON.stringify(HIST[id]))}catch{}},30000);
// ---- events (crash, restart, limits, node status) and notifications to Telegram and a webhook ----
const EVQ=[];let evSeq=0;
function emit(type,sv,msg,extra){const e={id:++evSeq,t:Date.now(),type,server:sv?sv.id:'',name:sv?sv.name:'',msg,...(extra||{})};EVQ.push(e);if(EVQ.length>300)EVQ.shift();if(!NODE_MODE)dispatch(e)}
const NOTIFY_F=path.join(ROOT,'notify.json');let notifyCfg={events:{crash:true,restart:false,giveup:true,install:true,limit:true,node:true,quota:true},telegram:true,webhook:''};try{const o=JSON.parse(fs.readFileSync(NOTIFY_F));notifyCfg={...notifyCfg,...o,events:{...notifyCfg.events,...(o.events||{})}}}catch{}
function dispatch(e,force){if(!force&&!notifyCfg.events[e.type])return;const text='[LocalServers] '+(e.node?'['+e.node+'] ':'')+(e.name?'"'+e.name+'" ':'')+e.msg;
  if(notifyCfg.telegram&&bot&&bot.notify)bot.notify(text).catch(()=>{});
  if(/^https?:\/\//.test(notifyCfg.webhook||''))fetch(notifyCfg.webhook,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({content:text,text,event:e.type,server:e.name,node:e.node||''}),signal:AbortSignal.timeout(6000)}).catch(()=>{})}
// ---- node daemon mode (LocalServers-Node): same engine, no accounts, controlled by the main panel with a secret token ----
const NODEF=path.join(ROOT,'node.json');let ncfg={};try{ncfg=JSON.parse(fs.readFileSync(NODEF))}catch{}
if(NODE_MODE&&!ncfg.secret){ncfg.secret=crypto.randomBytes(24).toString('base64url');wr(NODEF,ncfg)}
const tokHash=t=>crypto.createHash('sha256').update(String(t)).digest();
const nodeAuth=r=>{const t=r.headers['x-node-token'];if(!t||!crypto.timingSafeEqual(tokHash(t),tokHash(ncfg.secret)))return null;return{id:'panel',username:'panel',role:r.headers['x-panel-role']==='admin'?'admin':'member'}};
let newAdminPw=null;
if(!NODE_MODE&&!users.length){ // first run, or upgrade from the old single-password panel: the old password becomes the 'admin' account
  let pw=cfg.password||process.env.PANEL_PASSWORD;if(!pw)pw=newAdminPw=crypto.randomBytes(4).toString('hex');
  users.push({id:crypto.randomBytes(4).toString('hex'),username:'admin',role:'admin',created:Date.now(),...hashPw(pw)});saveUsers();if(newAdminPw)try{fs.writeFileSync(ADMPW,newAdminPw+'\n',{mode:0o600})}catch{}}
if(cfg.password){delete cfg.password;wr(CFG,cfg)}
const sh=t=>crypto.createHash('sha256').update(t).digest('hex');
let sess={};try{sess=JSON.parse(fs.readFileSync(SESS))}catch{}
for(const k in sess)if(sess[k].exp<Date.now()||!users.some(u=>u.id===sess[k].uid))delete sess[k];
const saveSess=()=>wr(SESS,sess);saveSess();
const dropSessions=(uid,keep)=>{for(const k in sess)if(sess[k].uid===uid&&k!==keep)delete sess[k];saveSess()};
const pub=u=>({id:u.id,username:u.username,role:u.role,totp:!!(u.totp&&u.totp.enabled)});
// two-factor authentication (TOTP, RFC 6238)
const B32='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const b32enc=buf=>{let bits=0,v=0,o='';for(const x of buf){v=((v<<8)|x)&0xffff;bits+=8;while(bits>=5){o+=B32[(v>>>(bits-5))&31];bits-=5}}if(bits)o+=B32[(v<<(5-bits))&31];return o};
const b32dec=str=>{let bits=0,v=0;const o=[];for(const c of String(str).toUpperCase().replace(/[^A-Z2-7]/g,'')){v=((v<<5)|B32.indexOf(c))&0xffff;bits+=5;if(bits>=8){o.push((v>>>(bits-8))&255);bits-=8}}return Buffer.from(o)};
const hotp=(key,ctr,digits=6)=>{const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(ctr));const h=crypto.createHmac('sha1',key).update(b).digest(),o=h[19]&15,n=(((h[o]&127)<<24)|(h[o+1]<<16)|(h[o+2]<<8)|h[o+3])%10**digits;return String(n).padStart(digits,'0')};
const totpOK=(secret,code,at=Date.now())=>{const key=b32dec(secret),c=Math.floor(at/30000);code=String(code||'').replace(/\s/g,'');if(!/^\d{6}$/.test(code))return false;for(let i=-1;i<=1;i++)if(hotp(key,c+i)===code)return true;return false};
const admins=()=>users.filter(u=>u.role==='admin').length;
const UNAME=/^[A-Za-z0-9_.-]{3,24}$/,PWMIN=6;
// shared by the web API and the Telegram bot
const checkUsername=v=>{const un=String(v||'').trim();if(!UNAME.test(un))throw new Error('Username: 3-24 characters, letters, numbers, . _ - only');
  if(users.some(x=>x.username.toLowerCase()===un.toLowerCase()))throw new Error('Username already taken');return un};
function createAccount(b,tg){const un=checkUsername(b.username);if(String(b.password||'').length<PWMIN)throw new Error('Password is too short (min '+PWMIN+')');
  const u={id:crypto.randomBytes(4).toString('hex'),username:un,role:b.role==='admin'?'admin':'member',created:Date.now(),...(tg?{tg}:{}),...hashPw(b.password)};users.push(u);saveUsers();return u}
// login throttling: counted per client IP + username (one account's typos can no longer lock everyone out)
const FAIL={},LOCK_N=8,LOCK_MS=300000;
const clientIp=r=>{const a=r.socket.remoteAddress||'?';return /^(::1|127\.|::ffff:127\.)/.test(a)?String(r.headers['cf-connecting-ip']||(r.headers['x-forwarded-for']||'').split(',')[0].trim()||a):a};
const blocked=k=>{const f=FAIL[k];return !!f&&f.n>=LOCK_N&&Date.now()-f.t<LOCK_MS},left=k=>Math.max(1,Math.ceil((LOCK_MS-(Date.now()-FAIL[k].t))/60000));
const fail=k=>{if(Object.keys(FAIL).length>2000)for(const x in FAIL)if(Date.now()-FAIL[x].t>LOCK_MS)delete FAIL[x];const f=FAIL[k]||(FAIL[k]={n:0,t:0});if(Date.now()-f.t>LOCK_MS)f.n=0;f.n++;f.t=Date.now()};
let servers=[];try{servers=JSON.parse(fs.readFileSync(DB))}catch{}
const save=()=>fs.writeFileSync(DB,JSON.stringify(servers,null,1));
const RT={};
const R=id=>RT[id]||(RT[id]={proc:null,log:[],clients:new Set(),stats:null,started:0,last:null});
const dir=id=>path.join(SV,id,'files');
const find=id=>servers.find(s=>s.id===id);
// access: admins see every server; members only see servers they were assigned to (servers without a user list stay visible to all members)
const canSee=(u,s)=>NODE_MODE||u.role==='admin'||!Array.isArray(s.users)||s.users.includes(u.id);
const cleanUsers=l=>[...new Set((Array.isArray(l)?l:[]).map(String))].filter(id=>users.some(u=>u.id===id));
// ---- resource limits (RAM / CPU cores) ----
const NCPU=Math.max(1,os.availableParallelism?os.availableParallelism():(os.cpus().length||1));
const memVal=v=>{v=Math.floor(+v)||0;if(v<0||(v>0&&v<128))throw new Error('Memory limit must be 0 (unlimited) or at least 128 MB');return v};
const cpuVal=v=>{v=Math.floor(+v)||0;if(v<0||(v>0&&v<10))throw new Error('CPU limit must be 0 (unlimited) or at least 10%');return v>=NCPU*100?0:v};
const diskVal=v=>{v=Math.floor(+v)||0;if(v<0||(v>0&&v<100))throw new Error('Disk limit must be 0 (unlimited) or at least 100 MB');return v};
// disk limit (soft): measured with du, blocks new writes and stops a server that goes over
const used=async s=>(parseInt((await ex('du',['-sk',dir(s.id)])).out)||0)*1024;
async function room(s,extra=0){if(!s.diskLimit)return;const n=await used(s)+extra;if(extra?n>s.diskLimit*1048576:n>=s.diskLimit*1048576)throw new Error('Disk limit of '+s.diskLimit+' MB reached. Delete some files first.')}
setInterval(async()=>{for(const s of servers){if(!s.diskLimit||!R(s.id).proc)continue;try{if(await used(s)>s.diskLimit*1048576){push(s.id,'\x1b[31m[panel] Disk limit of '+s.diskLimit+' MB exceeded, server stopped\x1b[0m\n');emit('limit',s,'was stopped: disk limit of '+s.diskLimit+' MiB exceeded');stop(s,'SIGKILL')}}catch{}}},10000);
let bot=null; // Telegram bot controller
const capped=s=>s.cpuLimit>0&&s.cpuLimit<NCPU*100;
const coreCount=s=>capped(s)?Math.max(1,Math.ceil(s.cpuLimit/100)):NCPU;
servers.forEach(s=>{if(s.cores>0&&!s.cpuLimit)s.cpuLimit=s.cores*100;delete s.cores});
const cpuEnv=s=>{if(!capped(s))return{};const n=String(coreCount(s));return{OMP_NUM_THREADS:n,OPENBLAS_NUM_THREADS:n,MKL_NUM_THREADS:n,UV_THREADPOOL_SIZE:n,GOMAXPROCS:n,RAYON_NUM_THREADS:n}};
// older Minecraft servers: add the JVM core flag to the saved startup command
servers.forEach(s=>{if(/\{JAVA\}/.test(s.startup||'')&&!/ActiveProcessorCount/.test(s.startup))s.startup=s.startup.replace(/(-Xmx\{MEM\}M)/,'$1 -XX:ActiveProcessorCount={CORES}')});

const LOGF=id=>path.join(SV,id,'console.log');
function rotateLog(id){try{const f=LOGF(id);if(fs.statSync(f).size>1048576)fs.writeFileSync(f,fs.readFileSync(f).slice(-524288))}catch{}}
function push(id,t){const rt=R(id);rt.log.push(t);if(rt.log.length>800)rt.log.shift();fs.appendFile(LOGF(id),t,()=>{});
  for(const c of rt.clients)c.write('data: '+JSON.stringify(t)+'\n\n');}
function kill(p,sig){try{process.kill(-p.pid,'SIGCONT')}catch{}try{process.kill(-p.pid,sig)}catch{try{p.kill(sig)}catch{}}}
function run(s,cmd){const rt=R(s.id);if(rt.proc)return;rt.stopping=false;clearTimeout(rt.rtimer);rotateLog(s.id);const raw=cmd;cmd=cmd.replace(/\{MEM\}/g,s.limit||1024).replace(/\{CORES\}/g,coreCount(s)).replace(/\{JAVA\}/g,'\"'+(s.java||'java')+'\"');
  push(s.id,'\x1b[36m[panel] $ '+cmd+'\x1b[0m\n');
  const p=spawn('sh',['-c',cmd],{cwd:dir(s.id),detached:true,env:{...process.env,PYTHONUNBUFFERED:'1',FORCE_COLOR:'0',npm_config_loglevel:'http',...cpuEnv(s),...varsOf(s),...portEnv(s),...(s.env||{})}});
  rt.proc=p;rt.paused=false;rt.th=null;rt.started=Date.now();rt.last=null;rt.stats=null;
  p.stdout.on('data',d=>push(s.id,d.toString()));p.stderr.on('data',d=>push(s.id,d.toString()));
  p.on('error',e=>{push(s.id,'[panel] error: '+e.message+'\n');if(rt.proc===p)rt.proc=null});
  p.on('close',c=>{if(rt.proc===p){rt.proc=null;rt.stats=null;rt.paused=false}push(s.id,'\x1b[33m[panel] process exited (code '+c+')\x1b[0m\n');
    // startup automation: after the startup command succeeds (e.g. npm install), switch to the next one (e.g. npm start)
    if(c===0&&s.then&&raw===s.startup){const next=s.then;s.startup=next;s.then=null;save();push(s.id,'\x1b[32m[panel] Startup switched to: '+next+'\x1b[0m\n');
      if(s.thenStart)setTimeout(()=>{if(!R(s.id).proc&&s.startup===next)run(s,next)},800);emit('install',s,'finished its setup step')}
    else if(c!==0&&!rt.stopping&&!(s.then&&raw===s.startup)){emit('crash',s,'exited unexpectedly (code '+c+')');
      if(s.autoRestart){const now=Date.now(),max=s.restartMax||5;rt.crashes=(rt.crashes||[]).filter(t=>now-t<600000);rt.crashes.push(now);
        if(rt.crashes.length>max){push(s.id,'\x1b[31m[panel] crashed '+rt.crashes.length+' times in 10 minutes, auto-restart stopped\x1b[0m\n');emit('giveup',s,'crashed '+rt.crashes.length+' times in 10 minutes, auto-restart stopped')}
        else{push(s.id,'\x1b[33m[panel] restarting in 3 seconds ('+rt.crashes.length+'/'+max+')\x1b[0m\n');rt.rtimer=setTimeout(()=>{if(!R(s.id).proc&&!rt.stopping){emit('restart',s,'was restarted automatically');run(s,s.startup)}},3000)}}}});return p;}
function stop(s,sig='SIGTERM'){return new Promise(res=>{const rt0=R(s.id);rt0.stopping=true;clearTimeout(rt0.rtimer);const p=rt0.proc;if(!p)return res();
  p.once('close',res);kill(p,sig);if(sig!=='SIGKILL')setTimeout(()=>{if(R(s.id).proc===p)kill(p,'SIGKILL')},8000);});}

// monitoring: total CPU & RAM of all processes in the server's process group
function groupStats(pgid){let ticks=0,rss=0;
  for(const n of fs.readdirSync('/proc')){if(!/^\d+$/.test(n))continue;
    try{const s=fs.readFileSync('/proc/'+n+'/stat','utf8'),f=s.slice(s.lastIndexOf(')')+2).split(' ');
      if(+f[2]===pgid){ticks+=+f[11]+ +f[12];rss+=+f[21]*4096;}}catch{}}
  return{ticks,rss};}
setInterval(()=>{for(const id in RT){const rt=RT[id];if(!rt.proc)continue;
  const g=groupStats(rt.proc.pid),now=Date.now();let cpu=0;
  if(rt.last)cpu=Math.max(0,(g.ticks-rt.last.t)/100/((now-rt.last.n)/1000)*100);
  rt.last={t:g.ticks,n:now};rt.stats={cpu:+cpu.toFixed(1),ram:g.rss};
  const s=find(id);if(s&&s.limit&&g.rss>s.limit*1048576){push(id,'\x1b[31m[panel] RAM limit of '+s.limit+' MB exceeded, server stopped\x1b[0m\n');emit('limit',s,'was stopped: RAM limit of '+s.limit+' MiB exceeded');stop(s,'SIGKILL');}}},2000);

// CPU core limit (soft): Android has no cgroups without root, so the panel throttles the whole
// process group with SIGSTOP/SIGCONT so its average CPU use stays at (cores x 100%).
setInterval(()=>{for(const id in RT){const rt=RT[id],s=rt.proc&&find(id);if(!s||!capped(s)||rt.paused)continue;
  const g=groupStats(rt.proc.pid),now=Date.now(),th=rt.th;rt.th={t:g.ticks,n:now};if(!th)continue;
  const cap=s.cpuLimit/100,dt=(now-th.n)/1000,use=(g.ticks-th.t)/100/dt;
  if(dt>0&&use>cap){const pause=Math.min(600,Math.round(dt*1000*(use/cap-1)));
   if(pause>=20){const p=rt.proc;rt.paused=true;try{process.kill(-p.pid,'SIGSTOP')}catch{}
    setTimeout(()=>{try{process.kill(-p.pid,'SIGCONT')}catch{}rt.paused=false;try{const g2=groupStats(p.pid);rt.th={t:g2.ticks,n:Date.now()}}catch{rt.th=null}},pause)}}}},200);

const tar=(args)=>new Promise((ok,no)=>{const p=spawn('tar',args);let e='';p.stderr.on('data',d=>e+=d);p.on('error',no);p.on('close',c=>c?no(new Error(e||'tar failed')):ok())});
const ex=(cmd,args)=>new Promise((ok,no)=>{const p=spawn(cmd,args,{stdio:['ignore','pipe','pipe'],detached:true});let o='';p.stdout.on('data',d=>o+=d);p.stderr.on('data',d=>o+=d);p.on('error',()=>no(new Error(cmd+' is not installed. Run: pkg install '+cmd)));p.on('close',c=>ok({code:c,out:o}))});
const eulaOK=s=>{const e=mc.EGGS[s.type];if(!e||e.bedrock)return undefined;try{return /eula\s*=\s*true/i.test(fs.readFileSync(path.join(dir(s.id),'eula.txt'),'utf8'))}catch{return false}};
const DK={};const disk=s=>{const c=DK[s.id]||(DK[s.id]={v:0,t:0});if(Date.now()-c.t>15000){c.t=Date.now();ex('du',['-sk',dir(s.id)]).then(r=>{c.v=(parseInt(r.out)||0)*1024}).catch(()=>{})}return c.v};
const ip=()=>{if(NODE_MODE&&ncfg.address)return String(ncfg.address).replace(/^https?:\/\//,'').replace(/[:/].*$/,'');for(const l of Object.values(os.networkInterfaces()))for(const a of l||[])if(a.family==='IPv4'&&!a.internal)return a.address;return'127.0.0.1'};
const info=s=>{const rt=R(s.id);return{...s,cpuLimit:s.cpuLimit||0,maxCores:NCPU,status:rt.proc?'running':rt.installing?'installing':'offline',cpu:rt.stats?rt.stats.cpu:0,ram:rt.stats?rt.stats.ram:0,disk:disk(s),ip:ip(),eulaOK:eulaOK(s),path:dir(s.id),uptime:rt.proc?Date.now()-rt.started:0,port:primaryPort(s),varDefs:eggVars(s),vars:varsOf(s),dbs:undefined,perms:undefined}};
const TPL={node:{startup:'node index.js',extra:{'package.json':'{\n  "name": "my-app",\n  "version": "1.0.0",\n  "main": "index.js",\n  "scripts": {\n    "start": "node index.js"\n  }\n}\n'},file:'index.js',code:"console.log('Halo dari Node.js di Termux!');\nsetInterval(()=>console.log('tick',new Date().toLocaleTimeString()),5000);\n"},
 python:{startup:'python main.py',file:'main.py',code:"import time\nprint('Halo dari Python di Termux!')\nwhile True:\n    print('tick', time.strftime('%H:%M:%S'))\n    time.sleep(5)\n"}};

TPL.custom={startup:'echo "Set a startup command in the Startup tab"',file:null,code:''};
const EGG=require('./eggs');for(const[k,v]of Object.entries(EGG.patch))Object.assign(TPL[k],v);Object.assign(TPL,EGG.extra);
const EGGS_F=path.join(ROOT,'eggs.json');let customEggs={};try{customEggs=JSON.parse(fs.readFileSync(EGGS_F))}catch{}
const RESERVED=/^(PATH|HOME|SHELL|USER|LOGNAME|PWD|IFS|LD_.*|NODE_.*|SERVER_PORT|SERVER_IP|BASH_ENV|ENV|PYTHON.*|NPM_.*)$/i;
function cleanEgg(o){if(!o||typeof o!=='object')throw new Error('Invalid egg');const str=(v,max,name,req)=>{v=String(v==null?'':v);if(req&&!v.trim())throw new Error(name+' is required');if(v.length>max)throw new Error(name+' is too long');return v};
  const d={name:str(o.name,40,'Name',1).trim(),group:str(o.group||'Custom',30,'Group').trim()||'Custom',startup:str(o.startup,4000,'Startup',1),port:Math.floor(+o.port)||3000};
  if(!(d.port>=1024&&d.port<=65535))throw new Error('Port must be between 1024 and 65535');
  if(o.then){d.then=str(o.then,4000,'Then');d.thenStart=o.thenStart!==false}if(o.arch==='x64')d.arch='x64';
  d.vars=(Array.isArray(o.vars)?o.vars:[]).slice(0,20).map(v=>{const key=String((v&&v.key)||'');if(!/^[A-Z][A-Z0-9_]{0,30}$/.test(key)||RESERVED.test(key))throw new Error('Invalid variable name: '+key);const def=String(v.def==null?'':v.def).slice(0,300);if(!/^[\w .:\/@=,+~-]*$/.test(def))throw new Error('Invalid default value for '+key);return{key,name:str(v.name||key,40,'Variable name'),desc:str(v.desc||'',300,'Description'),def}});
  if(o.files&&typeof o.files==='object'){d.files={};for(const[k,v]of Object.entries(o.files).slice(0,5)){if(!/^[\w.-]{1,60}$/.test(k)||k.startsWith('.'))throw new Error('Invalid file name: '+k);d.files[k]=str(v,20000,'File')}}return d}
const regEgg=(id,d)=>{TPL[id]={...d,custom:true,extra:d.files||{}}};
// ---- Pterodactyl egg import ----
// A Pterodactyl egg (meta, startup, config.variables, config.files) is turned into a LocalServers egg.
// The Pterodactyl install script is not run: this panel has no Docker and no root shell.
const isPtero=o=>!!(o&&typeof o==='object'&&!Array.isArray(o.vars)&&o.config&&typeof o.config==='object'&&(o.config.variables||o.config.files));
const cleanDef=v=>String(v==null?'':v).replace(/\s+/g,' ').replace(/[^\w .:\/@=,+~-]/g,'').trim().slice(0,300);
function fromPtero(o){const cv=(o.config&&o.config.variables)||{},vars=[];
  for(const key of Object.keys(cv)){const v=cv[key]||{},k=String(v.env_variable||key).toUpperCase().replace(/[^A-Z0-9_]/g,'');if(!/^[A-Z][A-Z0-9_]{0,30}$/.test(k)||RESERVED.test(k))continue;
    vars.push({key:k,name:String(v.name||key).slice(0,40),desc:String(v.description||'').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim().slice(0,300),def:cleanDef(v.default_value)});if(vars.length>=20)break}
  // file contents get the variable defaults filled in, because our engine writes them as they are
  const defs={};for(const k of Object.keys(cv))defs[String((cv[k]&&cv[k].env_variable)||k).toUpperCase()]=String((cv[k]&&cv[k].default_value)||'');
  const files={},cf=(o.config&&o.config.files)||{};for(const name of Object.keys(cf)){const f=String(name);if(!/^[\w.-]{1,60}$/.test(f)||f.startsWith('.'))continue;
    const c=String(cf[name]||'').replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g,(m,k)=>defs[k.toUpperCase()]!=null?defs[k.toUpperCase()]:m);if(c)files[f]=c.slice(0,20000);if(Object.keys(files).length>=5)break}
  // {{VAR}} -> ${VAR}: our startup command runs in a shell, and the egg variables are passed as environment variables
  const sh=s=>String(s||'').replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g,(m,k)=>k==='SERVER_MEMORY'?'{MEM}':k==='SERVER_PORT'?'$SERVER_PORT':'${'+k+'}').replace(/\s+/g,' ').trim().slice(0,4000);
  const pv=String((cv.SERVER_PORT&&cv.SERVER_PORT.default_value)||''),n=+pv;
  return{name:String((o.meta&&o.meta.name)||o.name||'Pterodactyl egg').slice(0,40),group:'Pterodactyl',port:/^\d{4,5}$/.test(pv)&&n>=1024&&n<=65535?n:3000,startup:sh(o.startup)||'echo "Set a startup command in the Startup tab"',vars,files}};
const eggInput=o=>isPtero(o)?fromPtero(o):o;
const saveEggs=()=>wr(EGGS_F,customEggs);
for(const[id,d]of Object.entries(customEggs))regEgg(id,d);
const eggVars=s=>((TPL[s.type]||{}).vars)||[];
const varsOf=s=>{const o={};for(const d of eggVars(s))o[d.key]=String(((s.vars||{})[d.key])??d.def);return o};
const SAFEVAL=/^[\w .:\/@=,+~-]*$/;
function cleanVars(type,o){const out={};if(!o||typeof o!=='object')return out;const defs=((TPL[type]||{}).vars)||[];
  for(const[k,val]of Object.entries(o)){if(!defs.some(d=>d.key===k))continue;const t=String(val).trim().slice(0,300);
    if(!SAFEVAL.test(t))throw new Error('"'+k+'" may only contain letters, numbers, spaces and . : / @ = , + ~ _ -');
    if(k==='GIT_REPO'&&t&&!/^https:\/\/[\w.@:\/~+-]+$/.test(t))throw new Error('Git repository must be a public https:// URL');
    if(k==='GIT_BRANCH'&&t&&!/^[\w.\/-]+$/.test(t))throw new Error('Invalid Git branch');out[k]=t}return out}
// network allocations: every server has a primary port plus optional extra ones, unique per node
const primaryPort=s=>((s.ports||[]).find(p=>p.primary)||(s.ports||[])[0]||{}).port;
const usedPorts=()=>new Set(servers.flatMap(x=>(x.ports||[]).map(p=>p.port)));
const eggPort=t=>mc.EGGS[t]?(t==='bedrock'?19132:25565):(TPL[t]&&TPL[t].port)||3000;
function freePort(type,taken=usedPorts()){let p=eggPort(type);while((taken.has(p)||p===PORT)&&p<65535)p++;return p}
// a port typed in Create Server: 4 to 6 digits typed, and it must be a real port (1024 to 65535) that nothing else on this node uses
function pickPort(type,want){if(want===undefined||want===null||String(want).trim()==='')return freePort(type);const t=String(want).trim(),n=Number(t);
  if(!/^\d{4,6}$/.test(t)||n<1024||n>65535)throw new Error('Port must have 4 to 6 digits and be between 1024 and 65535');
  if(n===PORT)throw new Error('Port '+n+' is used by the panel itself');if(usedPorts().has(n))throw new Error('Port '+n+' is already used by another server on this node');return n}
const portEnv=s=>({SERVER_PORT:String(primaryPort(s)||''),SERVER_IP:'0.0.0.0'});
function applyPort(s){if(!mc.EGGS[s.type]||s.type==='bedrock')return;const f=path.join(dir(s.id),'server.properties'),p=primaryPort(s);if(!p)return;let t='';try{t=fs.readFileSync(f,'utf8')}catch{}
  t=/^server-port=.*$/m.test(t)?t.replace(/^server-port=.*$/m,'server-port='+p):'server-port='+p+'\n'+t;try{fs.writeFileSync(f,t)}catch{}}
{let ch=false;for(const sv of servers)if(!sv.ports){let port;try{if(mc.EGGS[sv.type])port=+(/^server-port=(\d+)/m.exec(fs.readFileSync(path.join(dir(sv.id),'server.properties'),'utf8'))||[])[1]}catch{}
  sv.ports=[{port:port||freePort(sv.type),notes:'',primary:true}];ch=true}if(ch)save()}
async function runInstall(s,v,eula){const rt=R(s.id);rt.installing=true;let ok=false;
  try{await mc.install(s,v,eula,{dir:dir(s.id),jdkRoot:path.join(ROOT,'jdk'),log:t=>push(s.id,t),sh:c=>new Promise(r=>{const p=run(s,c);p?p.once('close',r):r(1)})});save();push(s.id,'\x1b[32m[panel] Installation complete. Press Start.\x1b[0m\n');ok=true}
  catch(e){push(s.id,'\x1b[31m[panel] Install failed: '+e.message+'\x1b[0m\n')}
  rt.installing=false;return ok}
const CFG_KEYS=['name','type','desc','startup','then','thenStart','env','vars','limit','cpuLimit','diskLimit','mcver','eula','java','auto','autoRestart','restartMax','schedules'];
function adopt(b){if(NODE_MODE&&b.eggDef&&/^x_[a-z0-9-]{1,30}$/.test(b.type||'')&&!TPL[b.type]){const d=cleanEgg(b.eggDef);customEggs[b.type]=d;saveEggs();regEgg(b.type,d)}
  if(!/^[0-9a-f]{8}$/.test(b.id||'')||find(b.id))throw new Error('Invalid or duplicate server id');
  const type=(TPL[b.type]||mc.EGGS[b.type])?b.type:null;if(!type)throw new Error('This node does not know the egg "'+b.type+'"');
  const sv={id:b.id,name:String(b.name||'Server').slice(0,40),type,desc:String(b.desc||'').slice(0,120),startup:String(b.startup||(TPL[type]||{}).startup||'').slice(0,4000),limit:memVal(b.limit),cpuLimit:cpuVal(b.cpuLimit),diskLimit:diskVal(b.diskLimit),
    env:b.env&&typeof b.env==='object'?Object.fromEntries(Object.entries(b.env).map(([k,v])=>[String(k),String(v)])):{},schedules:Array.isArray(b.schedules)?b.schedules:[],users:[],ports:[{port:freePort(type),notes:'',primary:true}],autoRestart:b.autoRestart!==false,restartMax:Math.min(20,Math.max(1,+b.restartMax||5))};
  for(const k of['then','thenStart','mcver','eula','java','auto'])if(b[k]!==undefined)sv[k]=b[k];
  const vars=cleanVars(type,b.vars);if(Object.keys(vars).length)sv.vars=vars;
  fs.mkdirSync(dir(sv.id),{recursive:true});applyPort(sv);servers.push(sv);save();return sv}
function createServer(b){
  if(NODE_MODE&&b.eggDef&&/^x_[a-z0-9-]{1,30}$/.test(b.type||'')&&!TPL[b.type]){const d=cleanEgg(b.eggDef);customEggs[b.type]=d;saveEggs();regEgg(b.type,d)}
  const id=NODE_MODE&&/^[0-9a-f]{8}$/.test(b.id||'')&&!find(b.id)?b.id:crypto.randomBytes(4).toString('hex'),type=(TPL[b.type]||mc.EGGS[b.type])?b.type:'node',t=TPL[type]||TPL.custom;if(mc.EGGS[type]&&!b.version)throw new Error('Select a Minecraft version');
  const s={id,name:(b.name||'Server').slice(0,40),type,startup:b.startup||t.startup,...(!b.startup&&t.then?{then:t.then,thenStart:true}:{}),limit:memVal(b.limit),cpuLimit:cpuVal(b.cpuLimit),diskLimit:diskVal(b.diskLimit),desc:String(b.desc||'').slice(0,120),env:{},schedules:[],users:cleanUsers(b.users),ports:[{port:pickPort(type,b.port),notes:'',primary:true}],autoRestart:true,restartMax:5};const vars=cleanVars(type,b.vars);if(Object.keys(vars).length)s.vars=vars;
  fs.mkdirSync(dir(id),{recursive:true});if(!vars.GIT_REPO){if(t.file)fs.writeFileSync(path.join(dir(id),t.file),t.code);for(const[n,c]of Object.entries(t.extra||{}))fs.writeFileSync(path.join(dir(id),n),c)}applyPort(s);servers.push(s);s.eula=!!b.eula;let installed=null;if(mc.EGGS[type]){s.mcver=b.version;installed=runInstall(s,b.version,s.eula)}save();return{server:s,installed}}
// ---- copy backups to S3-compatible storage (AWS, Cloudflare R2, MinIO, Backblaze) or a WebDAV server ----
const BKD_F=path.join(ROOT,'backup-dest.json');let bkd={enabled:false},bkdVer=1;try{bkd=JSON.parse(fs.readFileSync(BKD_F))}catch{}
const sha256=x=>crypto.createHash('sha256').update(x).digest('hex'),hmac=(k,x)=>crypto.createHmac('sha256',k).update(x).digest();
function sigv4({method,pathname,query='',headers,payload,access,secret,region,service='s3',amz}){const date=amz.slice(0,8),hl={};for(const[k,v]of Object.entries(headers))hl[k.toLowerCase()]=String(v).trim();const names=Object.keys(hl).sort();
  const canon=[method,pathname,query,...names.map(n=>n+':'+hl[n]),'',names.join(';'),payload].join('\n'),scope=date+'/'+region+'/'+service+'/aws4_request',sts=['AWS4-HMAC-SHA256',amz,scope,sha256(canon)].join('\n');
  const key=hmac(hmac(hmac(hmac('AWS4'+secret,date),region),service),'aws4_request');
  return'AWS4-HMAC-SHA256 Credential='+access+'/'+scope+', SignedHeaders='+names.join(';')+', Signature='+crypto.createHmac('sha256',key).update(sts).digest('hex')}
const fileSha=f=>new Promise((ok,no)=>{const h=crypto.createHash('sha256');fs.createReadStream(f).on('data',d=>h.update(d)).on('end',()=>ok(h.digest('hex'))).on('error',no)});
function httpPut(u,headers,file){return new Promise((ok,no)=>{const lib=u.protocol==='https:'?https:http,r=lib.request({hostname:u.hostname,port:u.port,path:u.pathname+u.search,method:'PUT',headers},rs=>{let t='';rs.on('data',c=>t+=c);rs.on('end',()=>rs.statusCode<300?ok():no(new Error('HTTP '+rs.statusCode+' '+t.replace(/<[^>]+>/g,' ').trim().slice(0,160))))});r.on('error',e=>no(new Error(e.message)));fs.createReadStream(file).on('error',no).pipe(r)})}
async function s3put(c,key,file){const size=fs.statSync(file).size,hash=await fileSha(file),b=new URL(c.endpoint.replace(/\/+$/,'')),u=new URL(b.origin+b.pathname.replace(/\/+$/,'')+'/'+encodeURIComponent(c.bucket)+'/'+key.split('/').map(encodeURIComponent).join('/'));
  const amz=new Date().toISOString().replace(/[:-]|\.\d{3}/g,''),headers={host:u.host,'x-amz-content-sha256':hash,'x-amz-date':amz};
  return httpPut(u,{...headers,Authorization:sigv4({method:'PUT',pathname:u.pathname,headers,payload:hash,access:c.access,secret:c.secret,region:c.region||'us-east-1',amz}),'Content-Length':size},file)}
async function davPut(c,key,file){const base=c.url.replace(/\/+$/,''),auth='Basic '+Buffer.from((c.user||'')+':'+(c.pass||'')).toString('base64'),parts_=key.split('/'),name=parts_.pop();let cur=base;
  for(const seg of parts_){cur+='/'+encodeURIComponent(seg);await new Promise(ok=>{const u=new URL(cur),r=(u.protocol==='https:'?https:http).request({hostname:u.hostname,port:u.port,path:u.pathname,method:'MKCOL',headers:{Authorization:auth}},rs=>{rs.resume();rs.on('end',ok)});r.on('error',ok);r.end()})}
  const u=new URL(cur+'/'+encodeURIComponent(name));return httpPut(u,{Authorization:auth,'Content-Length':fs.statSync(file).size},file)}
const bkdPut=(key,file)=>bkd.type==='s3'?s3put(bkd,key,file):davPut(bkd,key,file);
async function uploadBackup(sv,file,name){if(!bkd.enabled)return;const key=(bkd.prefix?bkd.prefix.replace(/^\/+|\/+$/g,'')+'/':'')+sv.id+'/'+name;
  try{await bkdPut(key,file);push(sv.id,'\x1b[32m[panel] Backup copied to remote storage: '+name+'\x1b[0m\n')}catch(e){push(sv.id,'\x1b[31m[panel] Copying the backup to remote storage failed: '+e.message+'\x1b[0m\n')}}
const bkdView=()=>({...bkd,secret:'',pass:'',hasSecret:!!(bkd.secret||bkd.pass)});
function bkdSave(b){const c={...bkd};for(const k of['enabled'])if(b[k]!=null)c[k]=!!b[k];if(b.type&&['s3','webdav'].includes(b.type))c.type=b.type;
  for(const k of['endpoint','bucket','region','access','prefix','url','user'])if(b[k]!=null)c[k]=String(b[k]).trim().slice(0,200);for(const k of['secret','pass'])if(b[k])c[k]=String(b[k]).slice(0,200);
  if(c.enabled){if(c.type==='s3'){if(!/^https?:\/\/[^\s]+$/.test(c.endpoint||'')||!c.bucket||!c.access||!c.secret)throw new Error('S3 needs an endpoint URL, bucket, access key and secret key')}else if(!/^https?:\/\/[^\s]+$/.test(c.url||''))throw new Error('WebDAV needs a URL')}
  bkd=c;bkdVer++;wr(BKD_F,bkd)}
async function bkdTest(){const f=path.join(os.tmpdir(),'ls-test-'+Date.now()+'.txt');fs.writeFileSync(f,'LocalServers backup storage test\n');try{await bkdPut((bkd.prefix?bkd.prefix.replace(/^\/+|\/+$/g,'')+'/':'')+'ls-connection-test.txt',f)}finally{fs.rmSync(f,{force:true})}}
// ---- update from GitHub ----
const REPO=process.env.LS_REPO||(NODE_MODE?'aksell1800/LocalServers-Node':'aksell1800/LocalServers');
const vcmp=(a,b)=>{const x=String(a).split('.').map(Number),y=String(b).split('.').map(Number);for(let i=0;i<3;i++)if((x[i]||0)!==(y[i]||0))return(x[i]||0)>(y[i]||0)?1:-1;return 0};
async function updateInfo(){const i={version:VERSION,repo:REPO,git:fs.existsSync(path.join(__dirname,'.git')),latest:null};try{const r=await fetch('https://raw.githubusercontent.com/'+REPO+'/main/package.json',{signal:AbortSignal.timeout(8000)});if(r.ok)i.latest=JSON.parse(await r.text()).version}catch{}i.available=!!i.latest&&vcmp(i.latest,VERSION)>0;return i}
const gitPull=()=>new Promise(ok=>{const p=spawn('git',['pull','--ff-only'],{cwd:__dirname});let o='';p.stdout.on('data',d=>o+=d);p.stderr.on('data',d=>o+=d);p.on('error',e=>ok({ok:false,out:e.message}));p.on('close',c=>ok({ok:c===0,out:o.trim()}))});
function restartSelf(){setTimeout(()=>{if(!(process.env.INVOCATION_ID||process.env.LS_SUPERVISED)){spawn('sh',['-c','while kill -0 "$1" 2>/dev/null; do sleep 1; done; shift; exec "$@"','sh',String(process.pid),process.execPath,...process.argv.slice(1)],{cwd:__dirname,detached:true,stdio:'ignore',env:process.env}).unref()}process.kill(process.pid,'SIGTERM')},800)}
async function updateRoute(req,res){if(req.method==='POST'){const r=await gitPull();const changed=r.ok&&!/Already up to date/i.test(r.out);if(changed)restartSelf();return send(res,200,{...r,restarting:changed})}return send(res,200,await updateInfo())}
async function mkBackup(id){const bd=path.join(SV,id,'backups');fs.mkdirSync(bd,{recursive:true});const n='backup-'+new Date().toISOString().replace(/[:T]/g,'-').slice(0,19)+'.tar.gz';await tar(['-czf',path.join(bd,n),'-C',dir(id),'.']);fs.readdirSync(bd).filter(f=>f.endsWith('.tar.gz')).sort().slice(0,-10).forEach(f=>fs.rmSync(path.join(bd,f)));const sv0=find(id);if(sv0&&bkd.enabled)uploadBackup(sv0,path.join(bd,n),n);return n}
const fld=(f,v,min)=>f.split(',').some(p=>{let[r,st]=p.split('/');st=+st||1;let a,z;if(r==='*'){a=min;z=1e9}else if(r.includes('-')){[a,z]=r.split('-').map(Number)}else{a=+r;z=st>1?1e9:a}return v>=a&&v<=z&&(v-a)%st===0});
const cronOK=(c,d)=>{const f=c.trim().split(/\s+/);return f.length===5&&fld(f[0],d.getMinutes(),0)&&fld(f[1],d.getHours(),0)&&fld(f[2],d.getDate(),1)&&fld(f[3],d.getMonth()+1,1)&&fld(f[4],d.getDay(),0)};
async function task(s,t){const rt=R(s.id);t.last=Date.now();
  try{if(t.action==='start'){if(!rt.proc)run(s,s.startup)}else if(t.action==='stop')await stop(s);else if(t.action==='kill')await stop(s,'SIGKILL');else if(t.action==='restart'){await stop(s);run(s,s.startup)}
    else if(t.action==='command'){if(rt.proc){push(s.id,'> '+t.payload+'\n');rt.proc.stdin.write(t.payload+'\n')}}else if(t.action==='backup')await mkBackup(s.id);
    push(s.id,'\x1b[36m[panel] schedule "'+t.name+'" ran ('+t.action+')\x1b[0m\n')}catch(e){push(s.id,'[panel] schedule "'+t.name+'" failed: '+e.message+'\n')}save()}
let lastMin=-1;setInterval(()=>{const d=new Date(),m=Math.floor(d/60000);if(m===lastMin)return;lastMin=m;for(const s of servers)for(const t of s.schedules||[])if(t.enabled&&cronOK(t.cron,d))task(s,t)},15000);
// Import from the phone's shared storage (admins only), for when the browser cannot upload a file
const PHONE=process.env.PHONE_ROOT||'/sdcard';
const phoneSafe=p=>{let root;try{root=fs.realpathSync(PHONE)}catch{throw new Error('Phone storage not available. In Termux run: termux-setup-storage')}
  const t=path.resolve(root,'.'+path.sep+(p||''));if(t!==root&&!t.startsWith(root+path.sep))throw new Error('Invalid path');
  let r;try{r=fs.realpathSync(t)}catch{throw new Error('Not found: '+(p||'/'))}if(r!==root&&!r.startsWith(root+path.sep))throw new Error('Invalid path');return r};
const safe=(id,p)=>{const base=dir(id),t=path.resolve(base,'.'+path.sep+(p||''));if(t!==base&&!t.startsWith(base+path.sep))throw new Error('Invalid path');return t};
const cookie=r=>(r.headers.cookie||'').split(/;\s*/).map(x=>x.split('=')).find(x=>x[0]==='sid');
const SELF_SECRET=crypto.randomBytes(24).toString('hex'),isSelf=r=>!!r.headers['x-node-token']&&!NODE_MODE&&crypto.timingSafeEqual(crypto.createHash('sha256').update(String(r.headers['x-node-token'])).digest(),crypto.createHash('sha256').update(SELF_SECRET).digest());
const viaKey=r=>/^Bearer lsk_/.test(r.headers.authorization||'');
const auth=r=>{if(NODE_MODE)return nodeAuth(r);if(isSelf(r))return{id:'self',username:'panel',role:'admin'};
  if(viaKey(r)){const hs=sh(r.headers.authorization.slice(7).trim());for(const u of users){const k=(u.keys||[]).find(x=>x.hash===hs);if(k){if(k.ro&&r.method!=='GET'&&r.method!=='HEAD')return null;k.last=Date.now();return u}}return null}
  const c=cookie(r);if(!c)return null;const e=sess[sh(c[1])];if(!e||e.exp<Date.now())return null;return users.find(u=>u.id===e.uid)||null};
const deny=res=>send(res,403,'You do not have permission to do that','text/plain');
const send=(res,c,d,t='application/json')=>{res.writeHead(c,{'Content-Type':t,'Cache-Control':'no-store'});res.end(typeof d==='string'||Buffer.isBuffer(d)?d:JSON.stringify(d))};

// ---- Node (device) info ----
const devName=()=>{if(process.env.DEVICE_NAME)return process.env.DEVICE_NAME;try{const u=os.userInfo().username;if(u)return u}catch{}return process.env.USER||os.hostname()};
const archName=()=>({arm64:'ARM 64 Bit',arm:'ARM 32 Bit',x64:'x86 64 Bit',ia32:'x86 32 Bit'})[os.arch()]||os.arch();
const memInfo=()=>{const total=os.totalmem();let avail=os.freemem();try{const m=/MemAvailable:\s+(\d+)/.exec(fs.readFileSync('/proc/meminfo','utf8'));if(m)avail=+m[1]*1024}catch{}return{used:Math.max(0,total-avail),total}};
const diskInfo=()=>{try{const f=fs.statfsSync(ROOT),total=f.blocks*f.bsize;return{used:Math.max(0,total-f.bfree*f.bsize),total}}catch{return{used:0,total:0}}};
const VERSION=(()=>{try{return JSON.parse(fs.readFileSync(path.join(__dirname,'package.json'))).version}catch{return''}})();
// CPU use of the whole device (every process), sampled every 3 seconds, for the device dashboard
let cpuPrev=null,cpuUsed=0;
const cpuTicks=()=>{let idle=0,total=0;for(const c of os.cpus()||[]){const t=c.times;idle+=t.idle;total+=t.user+t.nice+t.sys+t.idle+t.irq}return{idle,total}};
setInterval(()=>{const n=cpuTicks();if(cpuPrev&&n.total>cpuPrev.total){const dt=n.total-cpuPrev.total;cpuUsed=Math.max(0,Math.min(100,(1-(n.idle-cpuPrev.idle)/dt)*100))}cpuPrev=n},3000);
const nodeInfo=()=>({device:devName(),cpuUsed:+cpuUsed.toFixed(1),upSec:Math.round(os.uptime()),servers:servers.length,running:servers.filter(x=>R(x.id).proc).length,mem:memInfo(),storage:diskInfo(),arch:archName(),cores:NCPU,version:VERSION,daemon:NODE_MODE});
// addresses the main panel can use to reach this node, and the one-line connect code that holds them with the secret
const nodeUrls=()=>{const a=String(ncfg.address||'').trim();if(a)return[/^https?:\/\//.test(a)?a.replace(/\/+$/,''):SCHEME+'://'+(/:\d+$/.test(a)?a:a+':'+PORT)];
  const l=[];for(const x of Object.values(os.networkInterfaces()))for(const i of x||[])if(i.family==='IPv4'&&!i.internal)l.push(SCHEME+'://'+i.address+':'+PORT);return l.length?l:[SCHEME+'://127.0.0.1:'+PORT]};
const connectCode=()=>Buffer.from(JSON.stringify({v:1,u:nodeUrls(),t:ncfg.secret,n:devName()})).toString('base64url');
function printNode(){const code=connectCode();try{fs.writeFileSync(path.join(ROOT,'connect-code.txt'),code+'\n',{mode:0o600})}catch{}
  console.log('\nLocalServers Node is running on port '+PORT+'\n\nConnect code (paste it in the main panel: Admin > Node > Add Node):\n\n'+code+'\n\nThe panel will try: '+nodeUrls().join(', ')+'\n')}
// ---- per-server permissions (sub-users), activity log and databases ----
const PERM_LIST={control:['console','start','stop','restart'],file:['create','read','read-content','update','delete','archive'],backup:['create','read','delete','download','restore'],startup:['read','update'],schedule:['create','read','update','delete'],database:['create','read','update','delete','view_password'],allocation:['read','create','update','delete'],settings:['rename','reinstall'],activity:['read']};
const ALLPERMS=Object.entries(PERM_LIST).flatMap(([g,l])=>l.map(x=>g+'.'+x));
const permsOf=(u,rec)=>{if(NODE_MODE||u.role==='admin')return'*';const p=rec.perms&&rec.perms[u.id];return Array.isArray(p)?p:'*'};
function permFor(m,act,q,b,parts){b=b||{};
  if(!act){if(m==='DELETE')return['admin'];if(m==='PATCH')return Object.keys(b).map(k=>['name','desc'].includes(k)?'settings.rename':['startup','then','thenStart','env','vars','java','autoRestart','restartMax'].includes(k)?'startup.update':k==='users'?'admin':'settings.rename');return null}
  switch(act){
    case'console':case'command':case'logfile':case'stats':return['control.console'];
    case'power':return[({start:'control.start',stop:'control.stop',kill:'control.stop',restart:'control.restart'})[b.action]||'control.start'];
    case'files':return['file.read'];
    case'file':return m==='GET'?['file.read-content']:[['file.update','file.create']];
    case'download':return['file.read-content'];
    case'mkdir':case'copy':case'addons':return['file.create'];
    case'delete':case'bulkdelete':return['file.delete'];
    case'rename':case'move':return['file.update'];
    case'compress':case'unarchive':return['file.archive'];
    case'backups':return[({create:'backup.create',delete:'backup.delete',download:'backup.download',restore:'backup.restore'})[q.get('do')]||'backup.read'];
    case'schedules':return[m==='GET'?'schedule.read':['schedule.update','schedule.create','schedule.delete']];
    case'reinstall':case'mcversion':return['settings.reinstall'];
    case'eula':return['control.start'];
    case'network':return[({GET:'allocation.read',POST:'allocation.create',PATCH:'allocation.update',DELETE:'allocation.delete'})[m]||'admin'];
    case'databases':return[({GET:'database.read',POST:'database.create',PATCH:'database.update',DELETE:'database.delete'})[m]||'admin'];
    case'activity':return['activity.read'];
  }
  return['admin']} // users, import and anything unknown: admins only
function can(u,rec,need){if(!need)return true;const set=permsOf(u,rec);return need.every(r=>r==='admin'?u.role==='admin':set==='*'||(Array.isArray(r)?r.some(x=>set.includes(x)):set.includes(r)))}
const ACT_DIR=path.join(ROOT,'activity');fs.mkdirSync(ACT_DIR,{recursive:true});
function logAct(rec,u,event,detail){try{const f=path.join(ACT_DIR,rec.id+'.json');let l=[];try{l=JSON.parse(fs.readFileSync(f))}catch{}l.unshift({t:Date.now(),u:u.username,e:event,d:String(detail||'').slice(0,120)});fs.writeFileSync(f,JSON.stringify(l.slice(0,300)))}catch{}}
function evOf(m,act,q,b){b=b||{};if(act==='console'||(m==='GET'&&act!=='backups'))return null;
  if(!act)return m==='DELETE'?['server.delete','']:['settings.update',Object.keys(b).join(', ')];
  const p=q.get('path')||b.path||b.from||b.name||'';
  if(act==='backups')return q.get('do')?['backup.'+q.get('do'),q.get('name')||'']:null;
  if(act==='power')return['power.'+b.action,''];if(act==='command')return['console.command',String(b.cmd||'').slice(0,80)];
  const n=(b.items||b.paths||[]).length?(b.items||b.paths).length+' item(s)':p,map={file:'file.write',mkdir:'file.create',delete:'file.delete',bulkdelete:'file.delete',rename:'file.rename',move:'file.move',copy:'file.copy',compress:'file.compress',unarchive:'file.decompress',addons:'addon.install',reinstall:'server.reinstall',mcversion:'server.version',eula:'server.eula',import:'file.import'};
  if(map[act])return[map[act],n];if(act==='schedules')return['schedule.'+(m==='POST'?'run':'update'),''];return[act+'.'+m.toLowerCase(),'']}
function trackAct(res,rec,u,m,act,q,b){const ev=evOf(m,act,q,b);if(!ev)return;res.on('finish',()=>{if(res.statusCode<300)logAct(rec,u,ev[0],ev[1])})}
const cleanPerms=a=>Array.isArray(a)&&!a.includes('*')?[...new Set(a.map(String))].filter(x=>ALLPERMS.includes(x)):null;
// MySQL / MariaDB databases per server, created on a database host through the mariadb/mysql command line client
const DBH_F=path.join(ROOT,'dbhosts.json');let dbhosts=[];try{dbhosts=JSON.parse(fs.readFileSync(DBH_F))}catch{}
const saveDbh=()=>wr(DBH_F,dbhosts),DB_LIMIT=5;
function sqlRun(h,sql){return new Promise((ok,no)=>{const bins=['mariadb','mysql'],go=i=>{if(i>=bins.length)return no(new Error('The MySQL/MariaDB client is not installed on this device (Termux: pkg install mariadb, Debian/Ubuntu: apt install mariadb-client)'));
  const p=spawn(bins[i],['-h',h.host,'-P',String(h.port||3306),'-u',h.user,'-N','-B','-e',sql],{env:{...process.env,MYSQL_PWD:h.password||''}});let o='',e='';p.stdout.on('data',d=>o+=d);p.stderr.on('data',d=>e+=d);
  const t=setTimeout(()=>p.kill(),15000);p.on('error',er=>{clearTimeout(t);er.code==='ENOENT'?go(i+1):no(er)});p.on('close',c=>{clearTimeout(t);c===0?ok(o):no(new Error(e.trim().split('\n').pop()||'Database error'))})};go(0)})}
const countDbs=id=>[...servers,...remote].reduce((n,x)=>n+(x.dbs||[]).filter(d=>d.host===id).length,0);
async function dropDbs(rec){for(const d of rec.dbs||[]){const h=dbhosts.find(x=>x.id===d.host);if(h)await sqlRun(h,`DROP DATABASE IF EXISTS \`${d.name}\`; DROP USER IF EXISTS '${d.username}'@'%';`).catch(()=>{})}}
function cleanHost(b){const h={name:String(b.name||'').trim().slice(0,30),host:String(b.host||'').trim(),port:Math.floor(+b.port)||3306,user:String(b.user||'').trim(),password:String(b.password||'').slice(0,100),publicHost:String(b.publicHost||'').trim()};
  if(!h.name)throw new Error('Name is required');if(!/^[\w.-]+$/.test(h.host))throw new Error('Invalid host');if(!(h.port>=1&&h.port<=65535))throw new Error('Invalid port');if(!/^[\w.-]{1,32}$/.test(h.user))throw new Error('Invalid user');if(h.publicHost&&!/^[\w.-]+$/.test(h.publicHost))throw new Error('Invalid public host');return h}
const MIME={html:'text/html',txt:'text/plain',json:'application/json',js:'text/javascript',css:'text/css',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',zip:'application/zip',gz:'application/gzip',log:'text/plain',yml:'text/yaml',md:'text/markdown'};
async function webdav(req,res,parts){const m=req.method,deny401=()=>{res.writeHead(401,{'WWW-Authenticate':'Basic realm="LocalServers", charset="UTF-8"','Content-Type':'text/plain'});res.end('Sign in with your panel username and password, or an API key as the password')};
  if(m==='OPTIONS'){res.writeHead(200,{DAV:'1,2',Allow:'OPTIONS,PROPFIND,PROPPATCH,GET,HEAD,PUT,DELETE,MKCOL,MOVE,COPY,LOCK,UNLOCK','MS-Author-Via':'DAV','Content-Length':0});return res.end()}
  const h=req.headers.authorization||'';let u=null;
  if(/^Basic /i.test(h)){const[un,...pw]=Buffer.from(h.slice(6),'base64').toString().split(':'),pass=pw.join(':'),k=clientIp(req)+'|'+String(un).toLowerCase();if(blocked(k))return send(res,429,'Too many failed attempts','text/plain');
    const c=users.find(x=>x.username.toLowerCase()===String(un).toLowerCase());
    if(c){if(/^lsk_/.test(pass)){const hs=sh(pass),key=(c.keys||[]).find(x=>x.hash===hs);if(key&&!(key.ro&&!['GET','HEAD','PROPFIND'].includes(m)))u=c}else if(pwOK(c,pass)&&!(c.totp&&c.totp.enabled))u=c}
    if(!u)fail(k)}
  if(!u)return deny401();
  const dec=x=>{try{return decodeURIComponent(x)}catch{return x}},rest=parts.slice(2).map(dec).join('/');
  const xmlEsc=x=>String(x).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'),href=(...seg)=>'/dav/'+seg.filter(Boolean).map(x=>x.split('/').map(encodeURIComponent).join('/')).join('/');
  const entry=(hr,name,st,dir)=>`<D:response><D:href>${xmlEsc(hr)}</D:href><D:propstat><D:prop><D:displayname>${xmlEsc(name)}</D:displayname><D:resourcetype>${dir?'<D:collection/>':''}</D:resourcetype>${dir?'':`<D:getcontentlength>${st.size}</D:getcontentlength><D:getcontenttype>${MIME[path.extname(name).slice(1).toLowerCase()]||'application/octet-stream'}</D:getcontenttype>`}<D:getlastmodified>${new Date(st.mtimeMs||Date.now()).toUTCString()}</D:getlastmodified></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`;
  const multi=body=>{res.writeHead(207,{'Content-Type':'application/xml; charset=utf-8'});res.end('<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">'+body+'</D:multistatus>')};
  if(!parts[1]){if(m!=='PROPFIND')return send(res,405,'Method not allowed','text/plain');return multi(entry('/dav/','LocalServers',{},1)+(req.headers.depth==='0'?'':servers.filter(x=>canSee(u,x)).map(x=>entry(href(x.id)+'/',x.name,{},1)).join('')))}
  const s=find(parts[1]);if(!s){if(findRemote(parts[1])&&canSee(u,findRemote(parts[1])))return send(res,501,'WebDAV works for servers on the main node only','text/plain');return send(res,404,'Server not found','text/plain')}
  if(!canSee(u,s))return send(res,404,'Server not found','text/plain');
  const need=({PROPFIND:['file.read'],PROPPATCH:['file.update'],GET:['file.read-content'],HEAD:['file.read-content'],PUT:[['file.update','file.create']],MKCOL:['file.create'],DELETE:['file.delete'],MOVE:['file.update'],COPY:['file.create'],LOCK:null,UNLOCK:null})[m];
  if(need&&!can(u,s,need))return send(res,403,'You do not have permission to do that','text/plain');
  let p;try{p=safe(s.id,rest)}catch{return send(res,400,'Invalid path','text/plain')}
  const st=()=>{try{return fs.statSync(p)}catch{return null}},base=href(s.id,rest),log=(e)=>logAct(s,u,e,'/'+rest);
  if(m==='LOCK'){res.writeHead(200,{'Content-Type':'application/xml; charset=utf-8','Lock-Token':'<opaquelocktoken:ls-1>'});return res.end('<?xml version="1.0" encoding="utf-8"?><D:prop xmlns:D="DAV:"><D:lockdiscovery><D:activelock><D:locktype><D:write/></D:locktype><D:lockscope><D:exclusive/></D:lockscope><D:depth>0</D:depth><D:timeout>Second-3600</D:timeout><D:locktoken><D:href>opaquelocktoken:ls-1</D:href></D:locktoken></D:activelock></D:lockdiscovery></D:prop>')}
  if(m==='UNLOCK'){res.writeHead(204);return res.end()}
  if(m==='PROPPATCH')return multi(entry(base,path.basename(p),st()||{},1));
  if(m==='PROPFIND'){const x=st();if(!x)return send(res,404,'Not found','text/plain');let out=entry(x.isDirectory()&&!base.endsWith('/')?base+'/':base,p===dir(s.id)?s.name:path.basename(p),x,x.isDirectory());
    if(x.isDirectory()&&req.headers.depth!=='0')for(const n of fs.readdirSync(p)){const y=(()=>{try{return fs.statSync(path.join(p,n))}catch{return null}})();if(y)out+=entry(href(s.id,rest,n)+(y.isDirectory()?'/':''),n,y,y.isDirectory())}
    return multi(out)}
  if(m==='GET'||m==='HEAD'){const x=st();if(!x)return send(res,404,'Not found','text/plain');if(x.isDirectory())return send(res,405,'This is a folder','text/plain');
    res.writeHead(200,{'Content-Type':MIME[path.extname(p).slice(1).toLowerCase()]||'application/octet-stream','Content-Length':x.size,'Last-Modified':x.mtime.toUTCString()});if(m==='HEAD')return res.end();return void fs.createReadStream(p).pipe(res)}
  if(m==='PUT'){try{await room(s,+req.headers['content-length']||0)}catch(e){req.resume();return send(res,507,e.message,'text/plain')}
    if(!fs.existsSync(path.dirname(p))){req.resume();return send(res,409,'Parent folder does not exist','text/plain')}const had=!!st();
    return await new Promise(done=>{const w=fs.createWriteStream(p);req.pipe(w);w.on('finish',()=>{log('file.upload');res.writeHead(had?204:201);res.end();done()});w.on('error',e=>{send(res,500,e.message,'text/plain');done()})})}
  if(m==='MKCOL'){if(st())return send(res,405,'Already exists','text/plain');if(!fs.existsSync(path.dirname(p)))return send(res,409,'Parent folder does not exist','text/plain');fs.mkdirSync(p);log('file.create');res.writeHead(201);return res.end()}
  if(m==='DELETE'){if(!st())return send(res,404,'Not found','text/plain');if(p===dir(s.id))return send(res,403,'Cannot delete the server root','text/plain');fs.rmSync(p,{recursive:true,force:true});log('file.delete');res.writeHead(204);return res.end()}
  if(m==='MOVE'||m==='COPY'){const dest=(()=>{try{return new URL(req.headers.destination,'http://x').pathname.split('/').filter(Boolean).map(dec)}catch{return null}})();
    if(!dest||dest[0]!=='dav'||dest[1]!==s.id)return send(res,502,'The destination must be on the same server','text/plain');let d;try{d=safe(s.id,dest.slice(2).join('/'))}catch{return send(res,400,'Invalid path','text/plain')}
    if(!st())return send(res,404,'Not found','text/plain');if(!fs.existsSync(path.dirname(d)))return send(res,409,'Parent folder does not exist','text/plain');
    const ex=fs.existsSync(d);if(ex&&req.headers.overwrite==='F')return send(res,412,'Destination exists','text/plain');if(ex)fs.rmSync(d,{recursive:true,force:true});
    if(m==='MOVE')fs.renameSync(p,d);else fs.cpSync(p,d,{recursive:true});log(m==='MOVE'?'file.rename':'file.copy');res.writeHead(ex?204:201);return res.end()}
  return send(res,405,'Method not allowed','text/plain')}
const ep=id=>{if(!id||id==='main')return{url:SCHEME+'://127.0.0.1:'+PORT,hdr:{'x-node-token':SELF_SECRET,'x-panel-role':'admin'},loop:true};const n=nodeById(id);if(!n)throw new Error('Node not found');return{url:n.url,hdr:nodeHdr(n,'admin'),node:n}};
function reqOpen(e,method,pth,headers,cb){const u=new URL(e.url+'/api'+pth),lib=u.protocol==='https:'?https:http;return lib.request({hostname:u.hostname,port:u.port,path:u.pathname+u.search,method,headers:{...e.hdr,...headers},rejectUnauthorized:!(e.loop&&TLS)},cb)}
const jcall=(e,method,pth,body)=>new Promise((ok,no)=>{const data=body?Buffer.from(JSON.stringify(body)):null;const r=reqOpen(e,method,pth,data?{'Content-Type':'application/json','Content-Length':data.length}:{},rs=>{let t='';rs.on('data',c=>t+=c);rs.on('end',()=>{if(rs.statusCode>=300)return no(new Error(t||'Request failed ('+rs.statusCode+')'));try{ok(JSON.parse(t))}catch{ok(t)}})});r.on('error',()=>no(new Error('Cannot reach '+(e.node?'node "'+e.node.name+'"':'the panel'))));if(data)r.write(data);r.end()});
const pipeFiles=(se,sid,de,did)=>new Promise((ok,no)=>{const dreq=reqOpen(de,'PUT','/servers/'+did+'/import',{'Content-Type':'application/gzip'},drs=>{let t='';drs.on('data',c=>t+=c);drs.on('end',()=>drs.statusCode<300?ok():no(new Error(t||'Import failed')))});dreq.on('error',()=>no(new Error('Cannot reach the destination')));
  const sreq=reqOpen(se,'GET','/servers/'+sid+'/export',{},srs=>{if(srs.statusCode>=300){let t='';srs.on('data',c=>t+=c);srs.on('end',()=>{dreq.destroy();no(new Error(t||'Export failed'))});return}srs.pipe(dreq)});sreq.on('error',()=>{dreq.destroy();no(new Error('Cannot reach the source'))});sreq.end()});
async function moveServer(res,rec,b,clone){const from=rec.node||'main',to=b.to||'main';if(!clone&&from===to)throw new Error('The server is already on that node');
  const se=ep(from),de=ep(to),dn=to==='main'?null:nodeById(to);if(dn){if(!dn.online)await probe(dn);if(!dn.online)throw new Error('Node "'+dn.name+'" is offline')}
  const sid=rec.id,files=clone?b.files!==false:true,id=clone?crypto.randomBytes(4).toString('hex'):sid,cfg=await jcall(se,'GET','/servers/'+sid+'/config');
  if(dn)checkQuota(dn,cfg.limit||0,cfg.diskLimit||0);if(clone)cfg.name=String(b.name||cfg.name+' (copy)').slice(0,40);
  if(!clone){const st=await jcall(se,'GET','/servers/'+sid);if(st.status==='running'||st.status==='installing'){await jcall(se,'POST','/servers/'+sid+'/power',{action:'stop'});for(let i=0;i<60;i++){await new Promise(r=>setTimeout(r,500));if(!['running','installing'].includes((await jcall(se,'GET','/servers/'+sid)).status))break}}}
  await jcall(de,'POST','/servers/adopt',{...cfg,id,eggDef:String(cfg.type).startsWith('x_')?customEggs[cfg.type]:undefined});
  try{if(files)await pipeFiles(se,sid,de,id)}catch(e){await jcall(de,'DELETE','/servers/'+id+'?keepdb=1').catch(()=>{});throw e}
  const info=await jcall(de,'GET','/servers/'+id),users_=[...(rec.users||[])],perms_={...(rec.perms||{})};
  if(to==='main'){const ls=find(id);ls.users=users_;ls.perms=perms_;if(!clone)ls.dbs=rec.dbs||[];save()}
  else{remote.push({id,node:to,name:info.name,type:info.type,desc:info.desc||'',limit:info.limit||0,cpuLimit:info.cpuLimit||0,diskLimit:info.diskLimit||0,mcver:info.mcver,users:users_,perms:perms_,dbs:clone?[]:(rec.dbs||[]),created:Date.now()});saveRemote()}
  if(!clone){await jcall(se,'DELETE','/servers/'+sid+'?keepdb=1');if(from!=='main'){remote=remote.filter(x=>x!==rec);saveRemote()}}
  send(res,200,{ok:1,id})}
async function panelAct(req,res,rec,me,parts,q,b){const act=parts[3];if(!['users','databases','activity','transfer','clone'].includes(act))return false;
  if(act==='transfer'||act==='clone'){if(req.method!=='POST')throw new Error('Unknown request');await moveServer(res,rec,b,act==='clone');return true}
  const persist=()=>rec.node?saveRemote():save(),m=req.method;
  if(act==='activity'){let l=[];try{l=JSON.parse(fs.readFileSync(path.join(ACT_DIR,rec.id+'.json')))}catch{}send(res,200,l.slice(0,Math.min(300,+q.get('limit')||100)));return true}
  if(act==='users'){const view=()=>send(res,200,{groups:PERM_LIST,list:(rec.users||[]).map(id=>users.find(u=>u.id===id)).filter(Boolean).map(u=>({id:u.id,username:u.username,role:u.role,perms:rec.perms&&Array.isArray(rec.perms[u.id])?rec.perms[u.id]:null}))});
    if(m==='GET'){view();return true}
    rec.perms=rec.perms||{};
    if(m==='POST'){const u=users.find(x=>x.id===b.userId);if(!u)throw new Error('Account not found');rec.users=Array.isArray(rec.users)?rec.users:[];if(!rec.users.includes(u.id))rec.users.push(u.id);const pm=cleanPerms(b.perms);if(pm)rec.perms[u.id]=pm;else delete rec.perms[u.id];persist();view();return true}
    const u=users.find(x=>x.id===parts[4]);if(!u)throw new Error('Account not found');
    if(m==='PATCH'){const pm=cleanPerms(b.perms);if(pm)rec.perms[u.id]=pm;else delete rec.perms[u.id];persist();view();return true}
    if(m==='DELETE'){rec.users=(rec.users||[]).filter(x=>x!==u.id);delete rec.perms[u.id];persist();view();return true}
    throw new Error('Unknown request')}
  const dbs=rec.dbs=rec.dbs||[],vw=d=>{const h=dbhosts.find(x=>x.id===d.host);return{id:d.id,name:d.name,username:d.username,host:h?h.publicHost||h.host:'?',port:h?h.port:3306,hostName:h?h.name:'(removed)',password:can(me,rec,['database.view_password'])?d.password:undefined}};
  const list=()=>send(res,200,{limit:DB_LIMIT,hosts:dbhosts.map(h=>({id:h.id,name:h.name})),list:dbs.map(vw)});
  if(m==='GET'){list();return true}
  if(m==='POST'){if(dbs.length>=DB_LIMIT)throw new Error('Database limit reached ('+DB_LIMIT+')');const h=dbhosts.find(x=>x.id===b.hostId)||dbhosts[0];if(!h)throw new Error('No database host is set up. An admin can add one in Admin > Databases.');
    const label=String(b.name||'').trim();if(!/^[A-Za-z0-9_]{1,24}$/.test(label))throw new Error('Database name: 1-24 letters, numbers or _');
    const d={id:crypto.randomBytes(3).toString('hex'),host:h.id,name:'s'+rec.id+'_'+label,username:'u'+rec.id+'_'+crypto.randomBytes(3).toString('hex'),password:crypto.randomBytes(12).toString('base64url').replace(/[-_]/g,'x')};
    await sqlRun(h,`CREATE DATABASE \`${d.name}\`; CREATE USER '${d.username}'@'%' IDENTIFIED BY '${d.password}'; GRANT ALL PRIVILEGES ON \`${d.name}\`.* TO '${d.username}'@'%'; FLUSH PRIVILEGES;`);
    dbs.push(d);persist();list();return true}
  const d=dbs.find(x=>x.id===parts[4]);if(!d)throw new Error('Database not found');const h=dbhosts.find(x=>x.id===d.host);
  if(m==='PATCH'){if(!h)throw new Error('Its database host was removed');const pw=crypto.randomBytes(12).toString('base64url').replace(/[-_]/g,'x');await sqlRun(h,`ALTER USER '${d.username}'@'%' IDENTIFIED BY '${pw}'; FLUSH PRIVILEGES;`);d.password=pw;persist();list();return true}
  if(m==='DELETE'){if(h)await sqlRun(h,`DROP DATABASE IF EXISTS \`${d.name}\`; DROP USER IF EXISTS '${d.username}'@'%';`);rec.dbs=dbs.filter(x=>x!==d);persist();list();return true}
  throw new Error('Unknown request')}
// ---- remote nodes, seen from the main panel ----
const NODES_F=path.join(ROOT,'nodes.json'),REMOTE_F=path.join(ROOT,'remote.json');
let nodes=[],remote=[];try{nodes=JSON.parse(fs.readFileSync(NODES_F))}catch{}try{remote=JSON.parse(fs.readFileSync(REMOTE_F))}catch{}
const saveNodes=()=>wr(NODES_F,nodes.map(({online,lat,info,err,...n})=>n)),saveRemote=()=>wr(REMOTE_F,remote);
const nodeById=id=>nodes.find(n=>n.id===id),findRemote=id=>remote.find(x=>x.id===id);
const alloc=id=>remote.filter(x=>x.node===id).reduce((a,x)=>({mem:a.mem+(x.limit||0),disk:a.disk+(x.diskLimit||0),count:a.count+1}),{mem:0,disk:0,count:0});
const nodeHdr=(n,role)=>({'x-node-token':n.secret,'x-panel-role':role||'admin'});
async function ncall(n,method,p,body,o={}){
  const r=await fetch((o.url||n.url)+'/api'+p,{method,headers:{...nodeHdr(n,o.role),...(body?{'Content-Type':'application/json'}:{})},body:body&&JSON.stringify(body),signal:AbortSignal.timeout(o.timeout||8000)}).catch(()=>{throw new Error('Node "'+n.name+'" is unreachable')});
  const t=await r.text();if(!r.ok)throw new Error(t||'Node error '+r.status);try{return JSON.parse(t)}catch{return t}}
const decodeCode=c=>{try{const o=JSON.parse(Buffer.from(String(c||'').trim(),'base64url').toString());if(o.v===1&&Array.isArray(o.u)&&o.u.length&&typeof o.t==='string')return o}catch{}throw new Error('Invalid connect code. Copy the whole code shown by the node.')};
async function probe(n){const t0=Date.now();for(const u of[...new Set([n.url,...(n.urls||[])])].filter(Boolean)){try{n.info=await ncall(n,'GET','/node',null,{timeout:4000,url:u});n.url=u;n.online=true;n.lat=Date.now()-t0;n.err='';return}catch(e){n.err=e.message}}n.online=false}
async function afterProbe(n,was){
  if(was!==undefined&&was!==n.online)emit('node',null,n.online?'is back online':'went offline',{node:n.name});
  if(!n.online)return;
  if(bkd.enabled&&n.bkdSent!==bkdVer){n.bkdSent=bkdVer;ncall(n,'POST','/node/backupdest',bkd).catch(()=>{n.bkdSent=0})}
  try{const r=await ncall(n,'GET','/node/events?after='+(n.evAfter==null?-1:n.evAfter),null,{timeout:4000});
    if(n.evAfter==null||r.latest<n.evAfter)n.evAfter=r.latest;else{for(const e of r.events)dispatch({...e,node:n.name});n.evAfter=r.latest}}catch{}
  if(Date.now()-(n.hs||0)>=60000&&n.info&&n.info.mem){n.hs=Date.now();(n.hist=n.hist||[]).push({t:n.hs,m:n.info.mem.used/n.info.mem.total,d:n.info.storage.used/n.info.storage.total});if(n.hist.length>180)n.hist.shift()}
  const a=alloc(n.id),hi=(n.memory&&a.mem>=.9*n.memory)||(n.disk&&a.disk>=.9*n.disk),lo=(!n.memory||a.mem<.8*n.memory)&&(!n.disk||a.disk<.8*n.disk);
  if(hi&&!n.qwarn){n.qwarn=1;emit('quota',null,'is above 90% of its RAM or storage quota',{node:n.name})}else if(lo)n.qwarn=0}
if(!NODE_MODE){const probeAll=()=>Promise.all(nodes.map(async n=>{const was=n.online;await probe(n);await afterProbe(n,was)})).catch(()=>{});setInterval(probeAll,8000);probeAll()}
const nview=n=>({id:n.id,name:n.name,url:n.url,online:!!n.online,latency:n.lat||0,error:n.online?'':n.err||'',info:n.info||null,hist:n.hist||[],warn:!!n.qwarn,memory:n.memory||0,disk:n.disk||0,alloc:alloc(n.id),created:n.created});
const mib=v=>{v=Math.floor(+v)||0;if(v<0)throw new Error('Values cannot be negative');return v};
const NS={};async function nodeList(n){const c=NS[n.id];if(c&&Date.now()-c.t<2500)return c.v;const v=n.online?await ncall(n,'GET','/servers',null,{timeout:4000}).catch(()=>null):null;NS[n.id]={t:Date.now(),v};return v}
function rview(rec,inf,me){const n=nodeById(rec.node);let host='-';try{host=new URL(n.url).hostname}catch{}
  const o={...(inf||{cpu:0,ram:0,disk:0,uptime:0,ip:host,maxCores:0,type:rec.type,mcver:rec.mcver,desc:rec.desc,status:'unreachable'}),id:rec.id,name:rec.name,limit:rec.limit||0,cpuLimit:rec.cpuLimit||0,diskLimit:rec.diskLimit||0,users:rec.users,perms:permsOf(me,rec),dbs:undefined,node:rec.node,nodeName:n?n.name:'(removed)'};
  if(!n||!n.online)o.status='unreachable';if(me.role!=='admin')delete o.users;return o}
async function remoteList(me){const vis=remote.filter(x=>canSee(me,x));if(!vis.length)return[];const L={};
  await Promise.all([...new Set(vis.map(x=>x.node))].map(async id=>{const n=nodeById(id);L[id]=n?await nodeList(n):null}));
  return vis.map(x=>rview(x,(L[x.node]||[]).find(i=>i.id===x.id),me))}
function checkQuota(n,limit,disk,self){const a=alloc(n.id),m=a.mem-(self?self.limit||0:0),d=a.disk-(self?self.diskLimit||0:0);
  if(n.memory){if(!limit)throw new Error('Set a RAM limit: this node has a RAM quota');if(m+limit>n.memory)throw new Error('Not enough RAM on this node ('+Math.max(0,n.memory-m)+' MiB left)')}
  if(n.disk){if(!disk)throw new Error('Set a disk limit: this node has a storage quota');if(d+disk>n.disk)throw new Error('Not enough storage on this node ('+Math.max(0,n.disk-d)+' MiB left)')}}
async function createRemote(b,me){const n=nodeById(b.node);if(!n)throw new Error('Node not found');if(!n.online)await probe(n);if(!n.online)throw new Error('Node "'+n.name+'" is offline');
  const limit=memVal(b.limit),disk=diskVal(b.diskLimit);checkQuota(n,limit,disk);const id=crypto.randomBytes(4).toString('hex');
  const o=await ncall(n,'POST','/servers',{...b,id,users:[],node:undefined,eggDef:String(b.type).startsWith('x_')?customEggs[b.type]:undefined},{timeout:30000});
  const rec={id,node:n.id,name:o.name,type:o.type,desc:o.desc||'',limit:o.limit||0,cpuLimit:o.cpuLimit||0,diskLimit:o.diskLimit||0,mcver:o.mcver,users:cleanUsers(b.users),created:Date.now()};
  remote.push(rec);saveRemote();delete NS[n.id];return rview(rec,o,me)}
// forward a request for a server that lives on a node (streaming, so uploads and the live console work)
async function proxy(req,res,rs,me,parts,q){const n=nodeById(rs.node);if(!n)return send(res,502,'The node of this server was removed','text/plain');
  const single=parts.length===3,patch=single&&req.method==='PATCH';let body=null,pb={};
  if(patch||(req.headers['content-type']||'').includes('json')){const ch=[];await new Promise(r=>{req.on('data',d=>ch.push(d));req.on('end',r)});body=Buffer.concat(ch);try{pb=body.length?JSON.parse(body):{}}catch{throw new Error('Bad request')}}
  if(!can(me,rs,permFor(req.method,parts[3],q,pb,parts)))return deny(res);
  if(await panelAct(req,res,rs,me,parts,q,pb))return;
  trackAct(res,rs,me,req.method,parts[3],q,pb);
  if(patch){
    if(pb.limit!=null||pb.diskLimit!=null){const lim=pb.limit!=null?memVal(pb.limit):rs.limit||0,dk=pb.diskLimit!=null&&me.role==='admin'?diskVal(pb.diskLimit):rs.diskLimit||0;checkQuota(n,lim,dk,rs)}}
  const buffered=single&&['GET','PATCH','DELETE'].includes(req.method);
  return new Promise(done=>{const u=new URL(n.url+req.url),lib=u.protocol==='https:'?https:http,h={...req.headers,...nodeHdr(n,me.role)};for(const k of['cookie','authorization','host','connection'])delete h[k];if(body)h['content-length']=body.length;
    const pr=lib.request({hostname:u.hostname,port:u.port,path:u.pathname+u.search,method:req.method,headers:h},prs=>{
      if(!buffered||prs.statusCode>=300){res.writeHead(prs.statusCode,prs.headers);prs.pipe(res);prs.on('end',done);return}
      const ch=[];prs.on('data',d=>ch.push(d));prs.on('end',()=>{const t=Buffer.concat(ch).toString();
        if(req.method==='DELETE'){dropDbs(rs).catch(()=>{});try{fs.unlinkSync(path.join(ACT_DIR,rs.id+'.json'))}catch{}remote=remote.filter(x=>x!==rs);saveRemote();delete NS[n.id];return done(send(res,200,{ok:1}))}
        let o;try{o=JSON.parse(t)}catch{return done(send(res,200,t,'text/plain'))}
        if(patch){rs.name=o.name||rs.name;rs.limit=o.limit||0;rs.cpuLimit=o.cpuLimit||0;rs.diskLimit=o.diskLimit||0;rs.desc=o.desc||'';if(me.role==='admin'&&Array.isArray(pb.users))rs.users=cleanUsers(pb.users);saveRemote();delete NS[n.id]}
        done(send(res,200,rview(rs,o,me)))})});
    pr.on('error',()=>{if(!res.headersSent)send(res,502,'Node "'+n.name+'" is unreachable','text/plain');else res.end();done()});
    res.on('close',()=>{if(!res.writableFinished)pr.destroy()});
    if(body)pr.end(body);else req.pipe(pr)})}


let TLS=null;try{TLS={cert:fs.readFileSync(process.env.TLS_CERT||path.join(ROOT,'tls','cert.pem')),key:fs.readFileSync(process.env.TLS_KEY||path.join(ROOT,'tls','key.pem'))}}catch{}
const SCHEME=TLS?'https':'http';
const httpServer=(TLS?https.createServer.bind(https,TLS):http.createServer)(async(req,res)=>{
 try{
  const u=new URL(req.url,'http://x'),parts=u.pathname.split('/').filter(Boolean),q=u.searchParams;
  if(!parts.length)return NODE_MODE?send(res,200,'LocalServers node daemon','text/plain'):send(res,200,fs.readFileSync(path.join(__dirname,'public','index.html')),'text/html; charset=utf-8');
  if(parts[0]==='dav'&&!NODE_MODE)return await webdav(req,res,parts);
  if(parts[0]!=='api')return send(res,404,'not found','text/plain');
  if(!NODE_MODE&&!isSelf(req)&&parts[1]==='servers'&&parts[2]){const rs=findRemote(parts[2]);if(rs){const pu=auth(req);if(!pu)return send(res,401,'unauthorized','text/plain');if(!canSee(pu,rs))return send(res,404,'Server not found','text/plain');return await proxy(req,res,rs,pu,parts,q)}}
  if(parts[1]==='servers'&&(parts[3]==='export'||parts[3]==='import')){const pu=auth(req);if(!pu)return send(res,401,'unauthorized','text/plain');if(pu.role!=='admin')return deny(res);const sv=find(parts[2]);if(!sv)return send(res,404,'Server not found','text/plain');
    if(parts[3]==='export'&&req.method==='GET'){res.writeHead(200,{'Content-Type':'application/gzip'});const t=spawn('tar',['-czf','-','-C',dir(sv.id),'.']);t.stdout.pipe(res);t.on('error',()=>res.end());res.on('close',()=>t.kill());return}
    if(parts[3]==='import'&&req.method==='PUT'){fs.mkdirSync(dir(sv.id),{recursive:true});const t=spawn('tar',['-xzf','-','-C',dir(sv.id)]);let e='';t.stderr.on('data',d=>e+=d);t.stdin.on('error',()=>{});req.pipe(t.stdin);return await new Promise(done=>t.on('close',c=>{send(res,c?400:200,c?(e||'tar failed'):{ok:1},c?'text/plain':undefined);done()}))}}
  if(req.method==='PUT'&&parts[1]==='servers'&&parts[3]==='file'){if(!auth(req))return send(res,401,'unauthorized','text/plain');
    const s=find(parts[2]),pu=auth(req);if(!s||!canSee(pu,s))return send(res,404,'Server not found','text/plain');if(!NODE_MODE){if(!can(pu,s,permFor('PUT','file',q,{},parts)))return deny(res);trackAct(res,s,pu,'PUT','file',q,{})}const p=safe(s.id,q.get('path'));try{await room(s,+req.headers['content-length']||0)}catch(e){req.on('end',()=>send(res,400,e.message,'text/plain'));req.resume();return}fs.mkdirSync(path.dirname(p),{recursive:true});
    if(q.get('append')==='1'&&q.get('offset')!=null){try{if(fs.statSync(p).size>+q.get('offset'))fs.truncateSync(p,+q.get('offset'))}catch{}}
    const w=fs.createWriteStream(p,{flags:q.get('append')==='1'?'a':'w'});req.pipe(w);w.on('finish',()=>send(res,200,{ok:1}));w.on('error',e=>send(res,400,e.message,'text/plain'));return;}
  const chunks=[];await new Promise(r=>{req.on('data',d=>chunks.push(d));req.on('end',r)});
  const raw=Buffer.concat(chunks);let b={};if((req.headers['content-type']||'').includes('json')&&raw.length)b=JSON.parse(raw);
  if(NODE_MODE&&['panel','login'].includes(parts[1]))return send(res,404,'not found','text/plain');
  if(parts[1]==='panel'&&req.method==='GET')return send(res,200,{name:cfg.name||'LOCAL/SERVERS'});
  if(parts[1]==='login'){const un=String(b.username||'').trim().toLowerCase(),k=clientIp(req)+'|'+un;if(blocked(k))return send(res,429,'Too many failed attempts for this account. Try again in '+left(k)+' minute(s).','text/plain');
    const u=users.find(x=>x.username.toLowerCase()===un);
    if(!u||!pwOK(u,b.password)){fail(k);return send(res,403,'Wrong username or password','text/plain')}
    if(u.totp&&u.totp.enabled){const code=String(b.code||'').trim();if(!code)return send(res,202,{need2fa:true});
      let ok=totpOK(u.totp.secret,code);if(!ok){const i=(u.totp.rec||[]).indexOf(sh(code.toLowerCase().replace(/[\s-]/g,'')));if(i>=0){u.totp.rec.splice(i,1);saveUsers();ok=true}}
      if(!ok){fail(k);return send(res,403,'Wrong authentication code','text/plain')}}
    delete FAIL[k];const t=crypto.randomBytes(24).toString('hex');sess[sh(t)]={uid:u.id,created:Date.now(),exp:Date.now()+SESS_MS};saveSess();
    res.setHeader('Set-Cookie','sid='+t+'; Path=/; HttpOnly; SameSite=Strict'+(TLS?'; Secure':'')+'; Max-Age='+SESS_MS/1000);return send(res,200,pub(u));}
  const me=auth(req);if(!me)return send(res,401,'unauthorized','text/plain');const ck=NODE_MODE?'':sh((cookie(req)||[])[1]||''),isAdmin=me.role==='admin',sinfo=s=>{const o=info(s);if(!isAdmin)delete o.users;o.perms=permsOf(me,s);return o};
  if(NODE_MODE&&!['servers','node','phone','mc'].includes(parts[1]))return send(res,404,'not found','text/plain');
  if(parts[1]==='panel'){if(!isAdmin)return deny(res);const n=String(b.name||'').trim().slice(0,30);if(!n)throw new Error('Panel name cannot be empty');cfg.name=n;wr(CFG,cfg);return send(res,200,{name:n})}
  if(!NODE_MODE&&parts[1]==='2fa'){const me2=auth(req);if(!me2)return send(res,401,'unauthorized','text/plain');if(viaKey(req))return deny(res);const t=me2.totp;
    if(req.method==='GET')return send(res,200,{enabled:!!(t&&t.enabled)});
    if(parts[2]==='setup'){if(t&&t.enabled)throw new Error('Two-factor is already enabled');me2.totp={secret:b32enc(crypto.randomBytes(20)),enabled:false,rec:[]};saveUsers();return send(res,200,{secret:me2.totp.secret,uri:'otpauth://totp/'+encodeURIComponent('LocalServers:'+me2.username)+'?secret='+me2.totp.secret+'&issuer=LocalServers'})}
    if(parts[2]==='enable'){if(!t||t.enabled)throw new Error('Start the setup first');if(!totpOK(t.secret,b.code))throw new Error('That code is not right');const codes=Array.from({length:8},()=>crypto.randomBytes(4).toString('hex'));t.enabled=true;t.rec=codes.map(sh);saveUsers();return send(res,200,{recovery:codes})}
    if(parts[2]==='disable'){if(!t||!t.enabled)throw new Error('Two-factor is not enabled');if(!pwOK(me2,b.password)||!totpOK(t.secret,b.code))throw new Error('Wrong password or code');delete me2.totp;saveUsers();return send(res,200,{enabled:false})}
    return send(res,404,'not found','text/plain')}
  if(!NODE_MODE&&parts[1]==='keys'){const me2=auth(req);if(!me2)return send(res,401,'unauthorized','text/plain');if(viaKey(req))return deny(res);me2.keys=me2.keys||[];
    if(req.method==='GET')return send(res,200,me2.keys.map(k=>({id:k.id,name:k.name,ro:!!k.ro,created:k.created,last:k.last||0})));
    if(req.method==='POST'){if(me2.keys.length>=20)throw new Error('Too many keys');const tok='lsk_'+crypto.randomBytes(24).toString('hex'),name=String(b.name||'').trim().slice(0,40)||'key';me2.keys.push({id:crypto.randomBytes(3).toString('hex'),name,hash:sh(tok),ro:!!b.readOnly,created:Date.now()});saveUsers();return send(res,200,{token:tok,name})}
    if(req.method==='DELETE'){me2.keys=me2.keys.filter(k=>k.id!==parts[2]);saveUsers();return send(res,200,{ok:1})}
    return send(res,404,'not found','text/plain')}
  if(parts[1]==='logout'){delete sess[ck];saveSess();res.setHeader('Set-Cookie','sid=; Path=/; HttpOnly; SameSite=Strict'+(TLS?'; Secure':'')+'; Max-Age=0');return send(res,200,{ok:1})}
  if(parts[1]==='me')return send(res,200,pub(me));
  if(parts[1]==='password'){if(!pwOK(me,b.old)||String(b.new||'').length<PWMIN)return send(res,400,'Wrong current password, or new password is too short (min '+PWMIN+')','text/plain');Object.assign(me,hashPw(String(b.new)));forgetPw(me);saveUsers();dropSessions(me.id,ck);return send(res,200,{ok:1})}
  if(parts[1]==='users'){if(!isAdmin)return deny(res);
    const list=()=>users.map(u=>({...pub(u),created:u.created||0,online:Object.values(sess).some(e=>e.uid===u.id)}));
    if(parts.length===2){
      if(req.method==='GET')return send(res,200,list());
      createAccount(b);return send(res,200,list());}
    const u=users.find(x=>x.id===parts[2]);if(!u)throw new Error('Account not found');
    if(req.method==='DELETE'){if(u.id===me.id)throw new Error('You cannot delete your own account');users=users.filter(x=>x!==u);saveUsers();dropSessions(u.id);servers.forEach(x=>{if(Array.isArray(x.users))x.users=x.users.filter(i=>i!==u.id)});save();remote.forEach(x=>{if(Array.isArray(x.users))x.users=x.users.filter(i=>i!==u.id)});saveRemote();return send(res,200,list())}
    if(req.method==='PATCH'){
      if(b.role!=null){const r=b.role==='admin'?'admin':'member';if(r!=='admin'&&u.role==='admin'&&admins()<=1)throw new Error('There must be at least one admin');u.role=r}
      if(b.password!=null){if(String(b.password).length<PWMIN)throw new Error('Password is too short (min '+PWMIN+')');Object.assign(u,hashPw(String(b.password)));forgetPw(u);dropSessions(u.id,u.id===me.id?ck:null)}
      saveUsers();return send(res,200,list());}
    return send(res,404,'not found','text/plain');}
  if(parts[1]==='node'){if(!isAdmin)return deny(res);
    if(parts[2]==='events'){const a=+q.get('after');return send(res,200,{latest:evSeq,events:Number.isFinite(a)&&a>=0?EVQ.filter(e=>e.id>a):[]})}
    if(parts[2]==='backupdest'){if(parts[3]==='test'){await bkdTest();return send(res,200,{ok:1})}
      if(req.method==='POST'){bkdSave(b);if(!NODE_MODE)for(const n of nodes)if(n.online)ncall(n,'POST','/node/backupdest',{...bkd,secret:bkd.secret,pass:bkd.pass}).then(()=>{n.bkdSent=bkdVer}).catch(()=>{})}
      return send(res,200,bkdView())}
    if(parts[2]==='update')return await updateRoute(req,res);
    return send(res,200,nodeInfo())}
  if(parts[1]==='update'){if(NODE_MODE||!isAdmin)return deny(res);return await updateRoute(req,res)}
  if(parts[1]==='notify'){if(NODE_MODE||!isAdmin)return deny(res);
    if(parts[2]==='test'){dispatch({type:'test',name:'',msg:'Test notification: it works.'},true);return send(res,200,{ok:1})}
    if(req.method==='PATCH'){if(b.events&&typeof b.events==='object')for(const k of Object.keys(notifyCfg.events))if(b.events[k]!=null)notifyCfg.events[k]=!!b.events[k];
      if(b.telegram!=null)notifyCfg.telegram=!!b.telegram;if(b.webhook!=null){const w=String(b.webhook).trim();if(w&&!/^https?:\/\/[^\s]+$/.test(w))throw new Error('The webhook must be an http(s) URL');notifyCfg.webhook=w}wr(NOTIFY_F,notifyCfg)}
    return send(res,200,{...notifyCfg,telegramRunning:!!(bot&&bot.info().running)})}
  if(parts[1]==='eggs'){if(NODE_MODE||!isAdmin)return deny(res);
    const list=()=>send(res,200,Object.entries(customEggs).map(([id,d])=>({id,...d,uses:[...servers,...remote].filter(x=>x.type===id).length})));
    if(req.method==='GET')return list();
    if(req.method==='POST'){let o=b.egg!==undefined?b.egg:b;if(typeof o==='string'){try{o=JSON.parse(o)}catch{throw new Error('That is not valid JSON')}}
      o=eggInput(o);const d=cleanEgg(o),base='x_'+(d.name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,24)||'egg');let id=base,n=2;while((TPL[id]&&!customEggs[id])||(customEggs[id]&&customEggs[id].name!==d.name))id=base+'-'+n++;
      customEggs[id]=d;saveEggs();regEgg(id,d);return list()}
    if(req.method==='DELETE'){const id=parts[2];if(!customEggs[id])throw new Error('Egg not found');if([...servers,...remote].some(x=>x.type===id))throw new Error('Servers still use this egg');delete customEggs[id];delete TPL[id];saveEggs();return list()}
    return send(res,404,'not found','text/plain')}
  if(parts[1]==='dbhosts'){if(NODE_MODE||!isAdmin)return deny(res);
    const view=()=>dbhosts.map(h=>({id:h.id,name:h.name,host:h.host,port:h.port,user:h.user,publicHost:h.publicHost||'',hasPassword:!!h.password,dbs:countDbs(h.id)}));
    if(parts.length===2){if(req.method==='GET')return send(res,200,view());const h=cleanHost(b);h.id=crypto.randomBytes(3).toString('hex');dbhosts.push(h);saveDbh();return send(res,200,view())}
    const h=dbhosts.find(x=>x.id===parts[2]);if(!h)throw new Error('Database host not found');
    if(parts[3]==='test'){await sqlRun(h,'SELECT 1');return send(res,200,{ok:1})}
    if(req.method==='DELETE'){if(countDbs(h.id))throw new Error('Delete its databases first');dbhosts=dbhosts.filter(x=>x!==h);saveDbh();return send(res,200,view())}
    if(req.method==='PATCH'){Object.assign(h,cleanHost({...h,...b,password:b.password||h.password}));saveDbh();return send(res,200,view())}
    return send(res,404,'not found','text/plain')}
  if(parts[1]==='nodes'){if(NODE_MODE||!isAdmin)return deny(res);
    if(parts.length===2){if(req.method==='GET')return send(res,200,nodes.map(nview));
      const c=decodeCode(b.token);if(nodes.some(x=>x.secret===c.t))throw new Error('This node is already added');
      const n={id:crypto.randomBytes(4).toString('hex'),name:String(b.name||c.n||'Node').trim().slice(0,30)||'Node',secret:c.t,urls:c.u.map(String).slice(0,8),url:String(c.u[0]),memory:mib(b.memory),disk:mib(b.disk),created:Date.now()};
      await probe(n);if(!n.online)throw new Error('Cannot reach the node ('+n.err+'). Tried: '+n.urls.join(', '));nodes.push(n);saveNodes();return send(res,200,nodes.map(nview))}
    const n=nodeById(parts[2]);if(!n)throw new Error('Node not found');
    if(req.method==='DELETE'){if(alloc(n.id).count)throw new Error('Delete the servers on this node first');nodes=nodes.filter(x=>x!==n);saveNodes();return send(res,200,nodes.map(nview))}
    if(parts[3]==='update')return send(res,200,await ncall(n,req.method==='POST'?'POST':'GET','/node/update',req.method==='POST'?{}:null,{timeout:60000}));
    if(req.method==='PATCH'){const a=alloc(n.id);if(b.name!=null)n.name=String(b.name).trim().slice(0,30)||n.name;
      if(b.memory!=null){const v=mib(b.memory);if(v&&v<a.mem)throw new Error('RAM quota cannot be below what is already allocated ('+a.mem+' MiB)');n.memory=v}
      if(b.disk!=null){const v=mib(b.disk);if(v&&v<a.disk)throw new Error('Storage quota cannot be below what is already allocated ('+a.disk+' MiB)');n.disk=v}
      saveNodes();return send(res,200,nodes.map(nview))}
    return send(res,404,'not found','text/plain')}
  if(parts[1]==='phone'){if(!isAdmin)return deny(res);
    if(!NODE_MODE&&q.get('node')){const n=nodeById(q.get('node'));if(!n)throw new Error('Node not found');return send(res,200,await ncall(n,'GET','/phone?path='+encodeURIComponent(q.get('path')||'Download')))}const d=phoneSafe(q.get('path')||'Download');
    const items=fs.readdirSync(d,{withFileTypes:true}).filter(e=>!e.name.startsWith('.')).map(e=>{let st={};try{st=fs.statSync(path.join(d,e.name))}catch{}return{name:e.name,dir:!!st.isDirectory&&st.isDirectory(),size:st.size||0}}).sort((a,b)=>b.dir-a.dir||a.name.localeCompare(b.name));
    return send(res,200,{path:path.relative(fs.realpathSync(PHONE),d),items})}
  if(parts[1]==='bot'){if(!isAdmin)return deny(res);
    if(!bot)throw new Error('Bot module is not available');
    if(req.method==='POST'){if(b.action==='start')await bot.start();else if(b.action==='stop')bot.stop();else if(b.action==='save')await bot.save(b);else throw new Error('Unknown action')}
    return send(res,200,bot.info())}
  if(parts[1]==='mc')return send(res,200,await mc.versions(q.get('egg')));
  if(parts[1]!=='servers')return send(res,404,'not found','text/plain');
  if(parts.length===2){
    if(req.method==='GET')return send(res,200,[...servers.filter(x=>canSee(me,x)).map(sinfo),...await remoteList(me)]);
    if(!isAdmin)return deny(res);
    if(!NODE_MODE&&b.node&&b.node!=='main')return send(res,200,await createRemote(b,me));
    return send(res,200,sinfo(createServer(b).server));}
  if(parts[2]==='adopt'&&req.method==='POST'){if(!isAdmin)return deny(res);return send(res,200,sinfo(adopt(b)))}
  const s=find(parts[2]);if(!s||!canSee(me,s))return send(res,404,'Server not found','text/plain');const id=s.id,act=parts[3];
  if(!NODE_MODE){if(!can(me,s,permFor(req.method,act,q,b,parts)))return deny(res);trackAct(res,s,me,req.method,act,q,b);if(await panelAct(req,res,s,me,parts,q,b))return}
  if(!act){
    if(req.method==='DELETE'){await stop(s,'SIGKILL');if(!NODE_MODE&&!q.get('keepdb')){await dropDbs(s).catch(()=>{});try{fs.unlinkSync(path.join(ACT_DIR,id+'.json'))}catch{}}servers=servers.filter(x=>x!==s);save();fs.rmSync(path.join(SV,id),{recursive:true,force:true});delete RT[id];return send(res,200,{ok:1});}
    if(req.method==='PATCH'){if(b.name)s.name=String(b.name).slice(0,40);if(b.startup!=null)s.startup=b.startup;if(b.then!=null)s.then=String(b.then).slice(0,300).trim()||null;if(b.thenStart!=null)s.thenStart=!!b.thenStart;if(b.limit!=null)s.limit=memVal(b.limit);if(b.cpuLimit!=null)s.cpuLimit=cpuVal(b.cpuLimit);if(b.diskLimit!=null&&isAdmin)s.diskLimit=diskVal(b.diskLimit);if(b.auto!=null)s.auto=!!b.auto;if(b.desc!=null)s.desc=String(b.desc).slice(0,120);if(b.users!=null){if(!isAdmin)return deny(res);s.users=cleanUsers(b.users)}if(b.autoRestart!=null)s.autoRestart=!!b.autoRestart;if(b.restartMax!=null)s.restartMax=Math.min(20,Math.max(1,Math.floor(+b.restartMax)||5));if(b.vars&&typeof b.vars==='object')s.vars={...(s.vars||{}),...cleanVars(s.type,b.vars)};if(b.env&&typeof b.env==='object')s.env=Object.fromEntries(Object.entries(b.env).filter(([k])=>/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)).map(([k,v])=>[k,String(v)]));save();}
    return send(res,200,sinfo(s));}
  if(['unarchive','copy','compress','addons','mcversion'].includes(act)&&req.method!=='GET')await room(s);
  if(act==='command'&&!R(id).proc)await room(s);
  if(act==='power'&&(b.action==='start'||b.action==='restart'))await room(s);
  if(act==='import'){if(!isAdmin)return deny(res);const list=Array.isArray(b.paths)?b.paths.slice(0,200):[];if(!list.length)throw new Error('Nothing selected');
    const srcs=list.map(phoneSafe);let total=0;for(const x of srcs)total+=(parseInt((await ex('du',['-sk',x])).out)||0)*1024;await room(s,total);
    for(const x of srcs){const to=safe(id,path.join(b.to||'',path.basename(x)));fs.mkdirSync(path.dirname(to),{recursive:true});fs.cpSync(x,to,{recursive:true})}
    return send(res,200,{ok:1,count:srcs.length})}
  if(act==='eula'){fs.writeFileSync(path.join(dir(id),'eula.txt'),'eula=true\n');s.eula=true;save();return send(res,200,{ok:1});}
  if(act==='addons'){const t=q.get('type');if(req.method==='GET')return send(res,200,await mc.search(s,t,q.get('q')));return send(res,200,{message:await mc.addon(s,t,b.project,dir(id))});}
  if(act==='mcversion'){if(!mc.EGGS[s.type])throw new Error('Not a Minecraft server');if(R(id).proc||R(id).installing)throw new Error('Stop the server first');runInstall(s,b.version,s.eula);return send(res,200,{ok:1});}
  if(act==='reinstall'){await stop(s,'SIGKILL');if(mc.EGGS[s.type]){fs.rmSync(dir(id),{recursive:true,force:true});fs.mkdirSync(dir(id),{recursive:true});runInstall(s,s.mcver,s.eula);return send(res,200,{ok:1});}const t=TPL[s.type]||TPL.custom;fs.rmSync(dir(id),{recursive:true,force:true});fs.mkdirSync(dir(id),{recursive:true});if(t.file)fs.writeFileSync(path.join(dir(id),t.file),t.code);for(const[n,c]of Object.entries(t.extra||{}))fs.writeFileSync(path.join(dir(id),n),c);if(t.then){s.startup=t.startup;s.then=t.then;s.thenStart=true;save()}applyPort(s);return send(res,200,{ok:1});}
  if(act==='config'&&req.method==='GET'){if(!isAdmin)return deny(res);const o={};for(const k of CFG_KEYS)if(s[k]!==undefined)o[k]=s[k];return send(res,200,o)}
  if(act==='network'){const lim=s.allocLimit||5,pn=+parts[4],view=()=>send(res,200,{ip:ip(),limit:lim,ports:s.ports||[]});s.ports=s.ports||[];
    if(req.method==='GET')return view();
    if(req.method==='POST'){if(s.ports.length>=lim)throw new Error('Allocation limit reached ('+lim+')');const taken=usedPorts();let port=b.port?Math.floor(+b.port):freePort(s.type,taken);
      if(!(port>=1024&&port<=65535))throw new Error('Port must be between 1024 and 65535');if(taken.has(port))throw new Error('Port '+port+' is already used by a server on this node');
      s.ports.push({port,notes:String(b.notes||'').slice(0,60),primary:false});save();return view()}
    if(req.method==='PATCH'&&!pn){if(!isAdmin)return deny(res);s.allocLimit=Math.min(50,Math.max(1,Math.floor(+b.limit)||5));save();return view()}
    const a=s.ports.find(x=>x.port===pn);if(!a)throw new Error('Allocation not found');
    if(req.method==='PATCH'){if(b.notes!=null)a.notes=String(b.notes).slice(0,60);if(b.primary){s.ports.forEach(x=>x.primary=false);a.primary=true;applyPort(s)}save();return view()}
    if(req.method==='DELETE'){if(a.primary)throw new Error('The primary allocation cannot be deleted');s.ports=s.ports.filter(x=>x!==a);save();return view()}
    return send(res,404,'not found','text/plain')}
  if(act==='schedules'){if(req.method==='PUT'){s.schedules=(b.list||[]).slice(0,20).map(x=>({id:String(x.id||crypto.randomBytes(3).toString('hex')),name:String(x.name||'Schedule').slice(0,40),cron:String(x.cron||'* * * * *').slice(0,40),action:['start','restart','stop','kill','command','backup'].includes(x.action)?x.action:'restart',payload:String(x.payload||'').slice(0,200),enabled:x.enabled!==false,last:+x.last||0}));save();return send(res,200,s.schedules)}
    if(req.method==='POST'){const t=(s.schedules||[]).find(x=>x.id===q.get('run'));if(!t)throw new Error('Schedule not found');await task(s,t);return send(res,200,{ok:1})}
    return send(res,200,s.schedules||[]);}
  if(act==='power'){const rt=R(id);
    if(b.action==='start'&&!rt.proc&&!rt.installing)run(s,s.startup);
    else if(b.action==='stop')stop(s);
    else if(b.action==='kill')stop(s,'SIGKILL');
    else if(b.action==='restart'){stop(s).then(()=>run(s,s.startup));}
    return send(res,200,{ok:1});}
  if(act==='logfile'){res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8','Content-Disposition':'attachment; filename="console-'+id+'.log"'});fs.createReadStream(LOGF(id)).on('error',()=>res.end()).pipe(res);return}
  if(act==='stats'){const mins={'1h':60,'6h':360,'24h':1440}[q.get('range')]||60,since=Date.now()-mins*60000,h=histOf(id).filter(x=>x.t>=since),k=Math.max(1,Math.ceil(h.length/240)),out=[];
    for(let i=0;i<h.length;i+=k){const g=h.slice(i,i+k),av=f=>g.reduce((a,x)=>a+(x[f]||0),0)/g.length,dd=g.map(x=>x.d).filter(x=>x!=null).pop();out.push({t:g[g.length-1].t,c:+av('c').toFixed(1),r:Math.round(av('r')),d:dd==null?null:dd})}
    return send(res,200,{points:out,limit:s.limit||0,cpuLimit:s.cpuLimit||0,diskLimit:s.diskLimit||0})}
  if(act==='console'){res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache',Connection:'keep-alive','X-Accel-Buffering':'no'});
    const rt=R(id);if(!rt.log.length){try{rt.log.push(fs.readFileSync(LOGF(id)).slice(-65536).toString())}catch{}}res.write('data: '+JSON.stringify(rt.log.join(''))+'\n\n');rt.clients.add(res);const hb=setInterval(()=>res.write(': ping\n\n'),15000);req.on('close',()=>{clearInterval(hb);rt.clients.delete(res)});return;}
  if(act==='command'){const rt=R(id),cmd=String(b.cmd||'');
    if(rt.proc){push(id,'> '+cmd+'\n');try{rt.proc.stdin.write(cmd+'\n')}catch{}}else run(s,cmd);return send(res,200,{ok:1});}
  if(act==='backups'){const bd=path.join(SV,id,'backups'),d=q.get('do'),nm=String(q.get('name')||'');fs.mkdirSync(bd,{recursive:true});
    const bf=()=>{if(!/^[\w.-]+\.tar\.gz$/.test(nm))throw new Error('Invalid backup name');return path.join(bd,nm)};
    if(!d)return send(res,200,fs.readdirSync(bd).filter(f=>f.endsWith('.tar.gz')).map(f=>{const st=fs.statSync(path.join(bd,f));return{name:f,size:st.size,mtime:st.mtimeMs}}).sort((a,b)=>b.mtime-a.mtime));
    if(d==='create')return send(res,200,{name:await mkBackup(id)});
    if(d==='restore'){if(R(id).proc)throw new Error('Stop the server before restoring');const f=bf();fs.rmSync(dir(id),{recursive:true,force:true});fs.mkdirSync(dir(id),{recursive:true});await tar(['-xzf',f,'-C',dir(id)]);return send(res,200,{ok:1});}
    if(d==='delete'){fs.rmSync(bf(),{force:true});return send(res,200,{ok:1});}
    if(d==='download'){const f=bf();res.writeHead(200,{'Content-Disposition':'attachment; filename="'+nm+'"'});return fs.createReadStream(f).pipe(res);}
    return send(res,400,'Unknown action','text/plain');}
  if(act==='move'){const dst=safe(id,b.to);if(!fs.statSync(dst).isDirectory())throw new Error('Destination is not a folder');
    for(const it of b.items||[]){const src=safe(id,it);if(src===dir(id))continue;if(dst===src||dst.startsWith(src+path.sep))throw new Error('Cannot move a folder into itself');
      const t=path.join(dst,path.basename(src));if(fs.existsSync(t))throw new Error(path.basename(src)+' already exists in the destination');fs.renameSync(src,t);}
    return send(res,200,{ok:1});}
  if(act==='copy'){for(const it of b.items||[]){const src=safe(id,it);if(src===dir(id))continue;const e=path.extname(src);fs.cpSync(src,path.join(path.dirname(src),path.basename(src,e)+' copy'+e),{recursive:true});}return send(res,200,{ok:1});}
  if(act==='compress'){const base=safe(id,b.dir),names=(b.items||[]).map(i=>path.basename(safe(id,i)));if(!names.length)throw new Error('Nothing selected');const n='archive-'+new Date().toISOString().replace(/[:T]/g,'-').slice(0,19)+'.tar.gz';await tar(['-czf',path.join(base,n),'-C',base,...names]);return send(res,200,{name:n});}
  if(act==='bulkdelete'){for(const it of b.items||[]){const t=safe(id,it);if(t!==dir(id))fs.rmSync(t,{recursive:true,force:true});}return send(res,200,{ok:1});}
  const p=safe(id,q.get('path'));
  if(act==='files'){const l=fs.readdirSync(p,{withFileTypes:true}).map(e=>{const st=fs.statSync(path.join(p,e.name));return{name:e.name,dir:e.isDirectory(),size:st.size,mtime:st.mtimeMs}});
    l.sort((a,b)=>b.dir-a.dir||a.name.localeCompare(b.name));return send(res,200,l);}
  if(act==='file'){if(req.method==='PUT'){await room(s,raw.length);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,raw);return send(res,200,{ok:1});}
    return send(res,200,fs.readFileSync(p),'text/plain; charset=utf-8');}
  if(act==='unarchive'){const nm=p.toLowerCase(),to=path.dirname(p),pw=String(b.password||'');let c;
    if(/\.zip$/.test(nm))c=['unzip',['-o','-P',pw||'nopass_x',p,'-d',to]];
    else if(/\.rar$/.test(nm))c=['unrar',['x','-o+','-y','-p'+(pw||'-'),p,to+path.sep]];
    else if(/\.(tar|tar\.gz|tgz|tar\.xz|txz|tar\.bz2|tbz2)$/.test(nm))c=['tar',['-xf',p,'-C',to]];
    else if(/\.xz$/.test(nm))c=['xz',['-dkf',p]];
    else if(/\.gz$/.test(nm))c=['gzip',['-dkf',p]];
    else throw new Error('Unsupported format (zip, rar, tar, gz, xz)');
    const r=await ex(c[0],c[1]);
    if(r.code&&/password/i.test(r.out))return send(res,422,'PASSWORD','text/plain');
    if(r.code>(c[0]==='unzip'?1:0))throw new Error(r.out.trim().slice(-300)||'Extraction failed');
    return send(res,200,{ok:1});}
  if(act==='download'){res.writeHead(200,{'Content-Disposition':'attachment; filename="'+path.basename(p)+'"'});return res.end(fs.readFileSync(p));}
  if(act==='mkdir'){fs.mkdirSync(p,{recursive:true});return send(res,200,{ok:1});}
  if(act==='delete'){if(p===dir(id))throw new Error('Cannot delete the root folder');fs.rmSync(p,{recursive:true,force:true});return send(res,200,{ok:1});}
  if(act==='rename'){fs.renameSync(p,safe(id,b.to));return send(res,200,{ok:1});}
  send(res,404,'not found','text/plain');
 }catch(e){try{send(res,400,e.message,'text/plain')}catch{}}
}).listen(PORT,'0.0.0.0',()=>{(NODE_MODE?printNode:console.log)('\nLocal Servers running at '+SCHEME+'://localhost:'+PORT+(newAdminPw?'\nFirst login -> username: admin   password: '+newAdminPw+'\n':'\n'));servers.filter(s=>s.auto).forEach(s=>run(s,s.startup));
  if(startBot)bot=startBot({createAccount,checkUsername,createServer,users:()=>users,servers:()=>servers,status:id=>R(id).proc?'running':R(id).installing?'installing':'offline',eggs:mc.EGGS,types:()=>[...Object.keys(TPL).filter(t=>t!=='custom'),...Object.keys(mc.EGGS)],versions:mc.versions,url:()=>'http://'+ip()+':'+PORT},ROOT);});
// big uploads on a slow connection must not be cut after 5 minutes (Node's default request timeout)
httpServer.requestTimeout=0;httpServer.timeout=0;
// a stray error should be logged, not take the whole panel (and every server) down
process.on('uncaughtException',e=>console.log('[panel] '+(e&&e.stack||e)));process.on('unhandledRejection',e=>console.log('[panel] '+(e&&e.stack||e)));
for(const sg of['SIGINT','SIGTERM'])process.on(sg,()=>{for(const id in RT)if(RT[id].proc)kill(RT[id].proc,'SIGTERM');setTimeout(()=>process.exit(),500)});
