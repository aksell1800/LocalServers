// Local Servers - panel ala Pterodactyl untuk Termux (tanpa dependency, cuma Node.js)
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto'),{spawn}=require('child_process'),os=require('os'),mc=require('./mc'),startBot=require('./telegram');
const PORT=+process.env.PORT||3000,ROOT=path.join(__dirname,'data'),SV=path.join(ROOT,'servers'),DB=path.join(ROOT,'servers.json'),CFG=path.join(ROOT,'config.json');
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
let newAdminPw=null;
if(!users.length){ // first run, or upgrade from the old single-password panel: the old password becomes the 'admin' account
  let pw=cfg.password||process.env.PANEL_PASSWORD;if(!pw)pw=newAdminPw=crypto.randomBytes(4).toString('hex');
  users.push({id:crypto.randomBytes(4).toString('hex'),username:'admin',role:'admin',created:Date.now(),...hashPw(pw)});saveUsers();if(newAdminPw)try{fs.writeFileSync(ADMPW,newAdminPw+'\n',{mode:0o600})}catch{}}
if(cfg.password){delete cfg.password;wr(CFG,cfg)}
const sh=t=>crypto.createHash('sha256').update(t).digest('hex');
let sess={};try{sess=JSON.parse(fs.readFileSync(SESS))}catch{}
for(const k in sess)if(sess[k].exp<Date.now()||!users.some(u=>u.id===sess[k].uid))delete sess[k];
const saveSess=()=>wr(SESS,sess);saveSess();
const dropSessions=(uid,keep)=>{for(const k in sess)if(sess[k].uid===uid&&k!==keep)delete sess[k];saveSess()};
const pub=u=>({id:u.id,username:u.username,role:u.role});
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
const canSee=(u,s)=>u.role==='admin'||!Array.isArray(s.users)||s.users.includes(u.id);
const cleanUsers=l=>[...new Set((Array.isArray(l)?l:[]).map(String))].filter(id=>users.some(u=>u.id===id));
// ---- resource limits (RAM / CPU cores) ----
const NCPU=Math.max(1,os.availableParallelism?os.availableParallelism():(os.cpus().length||1));
const memVal=v=>{v=Math.floor(+v)||0;if(v<0||(v>0&&v<128))throw new Error('Memory limit must be 0 (unlimited) or at least 128 MB');return v};
const cpuVal=v=>{v=Math.floor(+v)||0;if(v<0||(v>0&&v<10))throw new Error('CPU limit must be 0 (unlimited) or at least 10%');return v>=NCPU*100?0:v};
const diskVal=v=>{v=Math.floor(+v)||0;if(v<0||(v>0&&v<100))throw new Error('Disk limit must be 0 (unlimited) or at least 100 MB');return v};
// disk limit (soft): measured with du, blocks new writes and stops a server that goes over
const used=async s=>(parseInt((await ex('du',['-sk',dir(s.id)])).out)||0)*1024;
async function room(s,extra=0){if(!s.diskLimit)return;const n=await used(s)+extra;if(extra?n>s.diskLimit*1048576:n>=s.diskLimit*1048576)throw new Error('Disk limit of '+s.diskLimit+' MB reached. Delete some files first.')}
setInterval(async()=>{for(const s of servers){if(!s.diskLimit||!R(s.id).proc)continue;try{if(await used(s)>s.diskLimit*1048576){push(s.id,'\x1b[31m[panel] Disk limit of '+s.diskLimit+' MB exceeded, server stopped\x1b[0m\n');stop(s,'SIGKILL')}}catch{}}},10000);
let bot=null; // Telegram bot controller
const capped=s=>s.cpuLimit>0&&s.cpuLimit<NCPU*100;
const coreCount=s=>capped(s)?Math.max(1,Math.ceil(s.cpuLimit/100)):NCPU;
servers.forEach(s=>{if(s.cores>0&&!s.cpuLimit)s.cpuLimit=s.cores*100;delete s.cores});
const cpuEnv=s=>{if(!capped(s))return{};const n=String(coreCount(s));return{OMP_NUM_THREADS:n,OPENBLAS_NUM_THREADS:n,MKL_NUM_THREADS:n,UV_THREADPOOL_SIZE:n,GOMAXPROCS:n,RAYON_NUM_THREADS:n}};
// older Minecraft servers: add the JVM core flag to the saved startup command
servers.forEach(s=>{if(/\{JAVA\}/.test(s.startup||'')&&!/ActiveProcessorCount/.test(s.startup))s.startup=s.startup.replace(/(-Xmx\{MEM\}M)/,'$1 -XX:ActiveProcessorCount={CORES}')});

function push(id,t){const rt=R(id);rt.log.push(t);if(rt.log.length>800)rt.log.shift();
  for(const c of rt.clients)c.write('data: '+JSON.stringify(t)+'\n\n');}
function kill(p,sig){try{process.kill(-p.pid,'SIGCONT')}catch{}try{process.kill(-p.pid,sig)}catch{try{p.kill(sig)}catch{}}}
function run(s,cmd){const rt=R(s.id);if(rt.proc)return;const raw=cmd;cmd=cmd.replace(/\{MEM\}/g,s.limit||1024).replace(/\{CORES\}/g,coreCount(s)).replace(/\{JAVA\}/g,'\"'+(s.java||'java')+'\"');
  push(s.id,'\x1b[36m[panel] $ '+cmd+'\x1b[0m\n');
  const p=spawn('sh',['-c',cmd],{cwd:dir(s.id),detached:true,env:{...process.env,PYTHONUNBUFFERED:'1',FORCE_COLOR:'0',npm_config_loglevel:'http',...cpuEnv(s),...(s.env||{})}});
  rt.proc=p;rt.paused=false;rt.th=null;rt.started=Date.now();rt.last=null;rt.stats=null;
  p.stdout.on('data',d=>push(s.id,d.toString()));p.stderr.on('data',d=>push(s.id,d.toString()));
  p.on('error',e=>{push(s.id,'[panel] error: '+e.message+'\n');if(rt.proc===p)rt.proc=null});
  p.on('close',c=>{if(rt.proc===p){rt.proc=null;rt.stats=null;rt.paused=false}push(s.id,'\x1b[33m[panel] process exited (code '+c+')\x1b[0m\n');
    // startup automation: after the startup command succeeds (e.g. npm install), switch to the next one (e.g. npm start)
    if(c===0&&s.then&&raw===s.startup){const next=s.then;s.startup=next;s.then=null;save();push(s.id,'\x1b[32m[panel] Startup switched to: '+next+'\x1b[0m\n');
      if(s.thenStart)setTimeout(()=>{if(!R(s.id).proc&&s.startup===next)run(s,next)},800)}});return p;}
function stop(s,sig='SIGTERM'){return new Promise(res=>{const p=R(s.id).proc;if(!p)return res();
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
  const s=find(id);if(s&&s.limit&&g.rss>s.limit*1048576){push(id,'\x1b[31m[panel] RAM limit of '+s.limit+' MB exceeded, server stopped\x1b[0m\n');stop(s,'SIGKILL');}}},2000);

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
const ip=()=>{for(const l of Object.values(os.networkInterfaces()))for(const a of l||[])if(a.family==='IPv4'&&!a.internal)return a.address;return'127.0.0.1'};
const info=s=>{const rt=R(s.id);return{...s,cpuLimit:s.cpuLimit||0,maxCores:NCPU,status:rt.proc?'running':rt.installing?'installing':'offline',cpu:rt.stats?rt.stats.cpu:0,ram:rt.stats?rt.stats.ram:0,disk:disk(s),ip:ip(),eulaOK:eulaOK(s),path:dir(s.id),uptime:rt.proc?Date.now()-rt.started:0}};
const TPL={node:{startup:'node index.js',extra:{'package.json':'{\n  "name": "my-app",\n  "version": "1.0.0",\n  "main": "index.js",\n  "scripts": {\n    "start": "node index.js"\n  }\n}\n'},file:'index.js',code:"console.log('Halo dari Node.js di Termux!');\nsetInterval(()=>console.log('tick',new Date().toLocaleTimeString()),5000);\n"},
 python:{startup:'python main.py',file:'main.py',code:"import time\nprint('Halo dari Python di Termux!')\nwhile True:\n    print('tick', time.strftime('%H:%M:%S'))\n    time.sleep(5)\n"}};

TPL.custom={startup:'echo "Set a startup command in the Startup tab"',file:null,code:''};
async function runInstall(s,v,eula){const rt=R(s.id);rt.installing=true;let ok=false;
  try{await mc.install(s,v,eula,{dir:dir(s.id),jdkRoot:path.join(ROOT,'jdk'),log:t=>push(s.id,t),sh:c=>new Promise(r=>{const p=run(s,c);p?p.once('close',r):r(1)})});save();push(s.id,'\x1b[32m[panel] Installation complete. Press Start.\x1b[0m\n');ok=true}
  catch(e){push(s.id,'\x1b[31m[panel] Install failed: '+e.message+'\x1b[0m\n')}
  rt.installing=false;return ok}
function createServer(b){
  const id=crypto.randomBytes(4).toString('hex'),type=(TPL[b.type]||mc.EGGS[b.type])?b.type:'node',t=TPL[type]||TPL.custom;if(mc.EGGS[type]&&!b.version)throw new Error('Select a Minecraft version');
  const s={id,name:(b.name||'Server').slice(0,40),type,startup:b.startup||(type==='node'?'npm install':t.startup),...(type==='node'&&!b.startup?{then:'npm start',thenStart:true}:{}),limit:memVal(b.limit),cpuLimit:cpuVal(b.cpuLimit),diskLimit:diskVal(b.diskLimit),desc:String(b.desc||'').slice(0,120),env:{},schedules:[],users:cleanUsers(b.users)};
  fs.mkdirSync(dir(id),{recursive:true});if(t.file)fs.writeFileSync(path.join(dir(id),t.file),t.code);for(const[n,c]of Object.entries(t.extra||{}))fs.writeFileSync(path.join(dir(id),n),c);servers.push(s);s.eula=!!b.eula;let installed=null;if(mc.EGGS[type]){s.mcver=b.version;installed=runInstall(s,b.version,s.eula)}save();return{server:s,installed}}
async function mkBackup(id){const bd=path.join(SV,id,'backups');fs.mkdirSync(bd,{recursive:true});const n='backup-'+new Date().toISOString().replace(/[:T]/g,'-').slice(0,19)+'.tar.gz';await tar(['-czf',path.join(bd,n),'-C',dir(id),'.']);fs.readdirSync(bd).filter(f=>f.endsWith('.tar.gz')).sort().slice(0,-10).forEach(f=>fs.rmSync(path.join(bd,f)));return n}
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
const auth=r=>{const c=cookie(r);if(!c)return null;const e=sess[sh(c[1])];if(!e||e.exp<Date.now())return null;return users.find(u=>u.id===e.uid)||null};
const deny=res=>send(res,403,'You do not have permission to do that','text/plain');
const send=(res,c,d,t='application/json')=>{res.writeHead(c,{'Content-Type':t,'Cache-Control':'no-store'});res.end(typeof d==='string'||Buffer.isBuffer(d)?d:JSON.stringify(d))};

// ---- Node (device) info ----
const devName=()=>{if(process.env.DEVICE_NAME)return process.env.DEVICE_NAME;try{const u=os.userInfo().username;if(u)return u}catch{}return process.env.USER||os.hostname()};
const archName=()=>({arm64:'ARM 64 Bit',arm:'ARM 32 Bit',x64:'x86 64 Bit',ia32:'x86 32 Bit'})[os.arch()]||os.arch();
const memInfo=()=>{const total=os.totalmem();let avail=os.freemem();try{const m=/MemAvailable:\s+(\d+)/.exec(fs.readFileSync('/proc/meminfo','utf8'));if(m)avail=+m[1]*1024}catch{}return{used:Math.max(0,total-avail),total}};
const diskInfo=()=>{try{const f=fs.statfsSync(ROOT),total=f.blocks*f.bsize;return{used:Math.max(0,total-f.bfree*f.bsize),total}}catch{return{used:0,total:0}}};
const nodeInfo=()=>({device:devName(),mem:memInfo(),storage:diskInfo(),arch:archName(),cores:NCPU});

const httpServer=http.createServer(async(req,res)=>{
 try{
  const u=new URL(req.url,'http://x'),parts=u.pathname.split('/').filter(Boolean),q=u.searchParams;
  if(!parts.length)return send(res,200,fs.readFileSync(path.join(__dirname,'public','index.html')),'text/html; charset=utf-8');
  if(parts[0]!=='api')return send(res,404,'not found','text/plain');
  if(req.method==='PUT'&&parts[1]==='servers'&&parts[3]==='file'){if(!auth(req))return send(res,401,'unauthorized','text/plain');
    const s=find(parts[2]),pu=auth(req);if(!s||!canSee(pu,s))return send(res,404,'Server not found','text/plain');const p=safe(s.id,q.get('path'));try{await room(s,+req.headers['content-length']||0)}catch(e){req.on('end',()=>send(res,400,e.message,'text/plain'));req.resume();return}fs.mkdirSync(path.dirname(p),{recursive:true});
    const w=fs.createWriteStream(p);req.pipe(w);w.on('finish',()=>send(res,200,{ok:1}));w.on('error',e=>send(res,400,e.message,'text/plain'));return;}
  const chunks=[];await new Promise(r=>{req.on('data',d=>chunks.push(d));req.on('end',r)});
  const raw=Buffer.concat(chunks);let b={};if((req.headers['content-type']||'').includes('json')&&raw.length)b=JSON.parse(raw);
  if(parts[1]==='panel'&&req.method==='GET')return send(res,200,{name:cfg.name||'LOCAL/SERVERS'});
  if(parts[1]==='login'){const un=String(b.username||'').trim().toLowerCase(),k=clientIp(req)+'|'+un;if(blocked(k))return send(res,429,'Too many failed attempts for this account. Try again in '+left(k)+' minute(s).','text/plain');
    const u=users.find(x=>x.username.toLowerCase()===un);
    if(!u||!pwOK(u,b.password)){fail(k);return send(res,403,'Wrong username or password','text/plain')}
    delete FAIL[k];const t=crypto.randomBytes(24).toString('hex');sess[sh(t)]={uid:u.id,created:Date.now(),exp:Date.now()+SESS_MS};saveSess();
    res.setHeader('Set-Cookie','sid='+t+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+SESS_MS/1000);return send(res,200,pub(u));}
  const me=auth(req);if(!me)return send(res,401,'unauthorized','text/plain');const ck=sh(cookie(req)[1]),isAdmin=me.role==='admin',sinfo=s=>{const o=info(s);if(!isAdmin)delete o.users;return o};
  if(parts[1]==='panel'){if(!isAdmin)return deny(res);const n=String(b.name||'').trim().slice(0,30);if(!n)throw new Error('Panel name cannot be empty');cfg.name=n;wr(CFG,cfg);return send(res,200,{name:n})}
  if(parts[1]==='logout'){delete sess[ck];saveSess();res.setHeader('Set-Cookie','sid=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');return send(res,200,{ok:1})}
  if(parts[1]==='me')return send(res,200,pub(me));
  if(parts[1]==='password'){if(!pwOK(me,b.old)||String(b.new||'').length<PWMIN)return send(res,400,'Wrong current password, or new password is too short (min '+PWMIN+')','text/plain');Object.assign(me,hashPw(String(b.new)));forgetPw(me);saveUsers();dropSessions(me.id,ck);return send(res,200,{ok:1})}
  if(parts[1]==='users'){if(!isAdmin)return deny(res);
    const list=()=>users.map(u=>({...pub(u),created:u.created||0,online:Object.values(sess).some(e=>e.uid===u.id)}));
    if(parts.length===2){
      if(req.method==='GET')return send(res,200,list());
      createAccount(b);return send(res,200,list());}
    const u=users.find(x=>x.id===parts[2]);if(!u)throw new Error('Account not found');
    if(req.method==='DELETE'){if(u.id===me.id)throw new Error('You cannot delete your own account');users=users.filter(x=>x!==u);saveUsers();dropSessions(u.id);servers.forEach(x=>{if(Array.isArray(x.users))x.users=x.users.filter(i=>i!==u.id)});save();return send(res,200,list())}
    if(req.method==='PATCH'){
      if(b.role!=null){const r=b.role==='admin'?'admin':'member';if(r!=='admin'&&u.role==='admin'&&admins()<=1)throw new Error('There must be at least one admin');u.role=r}
      if(b.password!=null){if(String(b.password).length<PWMIN)throw new Error('Password is too short (min '+PWMIN+')');Object.assign(u,hashPw(String(b.password)));forgetPw(u);dropSessions(u.id,u.id===me.id?ck:null)}
      saveUsers();return send(res,200,list());}
    return send(res,404,'not found','text/plain');}
  if(parts[1]==='node'){if(!isAdmin)return deny(res);return send(res,200,nodeInfo())}
  if(parts[1]==='phone'){if(!isAdmin)return deny(res);const d=phoneSafe(q.get('path')||'Download');
    const items=fs.readdirSync(d,{withFileTypes:true}).filter(e=>!e.name.startsWith('.')).map(e=>{let st={};try{st=fs.statSync(path.join(d,e.name))}catch{}return{name:e.name,dir:!!st.isDirectory&&st.isDirectory(),size:st.size||0}}).sort((a,b)=>b.dir-a.dir||a.name.localeCompare(b.name));
    return send(res,200,{path:path.relative(fs.realpathSync(PHONE),d),items})}
  if(parts[1]==='bot'){if(!isAdmin)return deny(res);
    if(!bot)throw new Error('Bot module is not available');
    if(req.method==='POST'){if(b.action==='start')await bot.start();else if(b.action==='stop')bot.stop();else if(b.action==='save')await bot.save(b);else throw new Error('Unknown action')}
    return send(res,200,bot.info())}
  if(parts[1]==='mc')return send(res,200,await mc.versions(q.get('egg')));
  if(parts[1]!=='servers')return send(res,404,'not found','text/plain');
  if(parts.length===2){
    if(req.method==='GET')return send(res,200,servers.filter(x=>canSee(me,x)).map(sinfo));
    if(!isAdmin)return deny(res);
    return send(res,200,sinfo(createServer(b).server));}
  const s=find(parts[2]);if(!s||!canSee(me,s))return send(res,404,'Server not found','text/plain');const id=s.id,act=parts[3];
  if(!act){
    if(req.method==='DELETE'){await stop(s,'SIGKILL');servers=servers.filter(x=>x!==s);save();fs.rmSync(path.join(SV,id),{recursive:true,force:true});delete RT[id];return send(res,200,{ok:1});}
    if(req.method==='PATCH'){if(b.name)s.name=String(b.name).slice(0,40);if(b.startup!=null)s.startup=b.startup;if(b.then!=null)s.then=String(b.then).slice(0,300).trim()||null;if(b.thenStart!=null)s.thenStart=!!b.thenStart;if(b.limit!=null)s.limit=memVal(b.limit);if(b.cpuLimit!=null)s.cpuLimit=cpuVal(b.cpuLimit);if(b.diskLimit!=null&&isAdmin)s.diskLimit=diskVal(b.diskLimit);if(b.auto!=null)s.auto=!!b.auto;if(b.desc!=null)s.desc=String(b.desc).slice(0,120);if(b.users!=null){if(!isAdmin)return deny(res);s.users=cleanUsers(b.users)}if(b.env&&typeof b.env==='object')s.env=Object.fromEntries(Object.entries(b.env).filter(([k])=>/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)).map(([k,v])=>[k,String(v)]));save();}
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
  if(act==='reinstall'){await stop(s,'SIGKILL');if(mc.EGGS[s.type]){fs.rmSync(dir(id),{recursive:true,force:true});fs.mkdirSync(dir(id),{recursive:true});runInstall(s,s.mcver,s.eula);return send(res,200,{ok:1});}const t=TPL[s.type]||TPL.custom;fs.rmSync(dir(id),{recursive:true,force:true});fs.mkdirSync(dir(id),{recursive:true});if(t.file)fs.writeFileSync(path.join(dir(id),t.file),t.code);for(const[n,c]of Object.entries(t.extra||{}))fs.writeFileSync(path.join(dir(id),n),c);return send(res,200,{ok:1});}
  if(act==='schedules'){if(req.method==='PUT'){s.schedules=(b.list||[]).slice(0,20).map(x=>({id:String(x.id||crypto.randomBytes(3).toString('hex')),name:String(x.name||'Schedule').slice(0,40),cron:String(x.cron||'* * * * *').slice(0,40),action:['start','restart','stop','kill','command','backup'].includes(x.action)?x.action:'restart',payload:String(x.payload||'').slice(0,200),enabled:x.enabled!==false,last:+x.last||0}));save();return send(res,200,s.schedules)}
    if(req.method==='POST'){const t=(s.schedules||[]).find(x=>x.id===q.get('run'));if(!t)throw new Error('Schedule not found');await task(s,t);return send(res,200,{ok:1})}
    return send(res,200,s.schedules||[]);}
  if(act==='power'){const rt=R(id);
    if(b.action==='start'&&!rt.proc&&!rt.installing)run(s,s.startup);
    else if(b.action==='stop')stop(s);
    else if(b.action==='kill')stop(s,'SIGKILL');
    else if(b.action==='restart'){stop(s).then(()=>run(s,s.startup));}
    return send(res,200,{ok:1});}
  if(act==='console'){res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache',Connection:'keep-alive','X-Accel-Buffering':'no'});
    const rt=R(id);res.write('data: '+JSON.stringify(rt.log.join(''))+'\n\n');rt.clients.add(res);const hb=setInterval(()=>res.write(': ping\n\n'),15000);req.on('close',()=>{clearInterval(hb);rt.clients.delete(res)});return;}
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
}).listen(PORT,'0.0.0.0',()=>{console.log('\nLocal Servers running at http://localhost:'+PORT+(newAdminPw?'\nFirst login -> username: admin   password: '+newAdminPw+'\n':'\n'));servers.filter(s=>s.auto).forEach(s=>run(s,s.startup));
  bot=startBot({createAccount,checkUsername,createServer,users:()=>users,servers:()=>servers,status:id=>R(id).proc?'running':R(id).installing?'installing':'offline',eggs:mc.EGGS,types:()=>[...Object.keys(TPL).filter(t=>t!=='custom'),...Object.keys(mc.EGGS)],versions:mc.versions,url:()=>'http://'+ip()+':'+PORT},ROOT);});
// big uploads on a slow connection must not be cut after 5 minutes (Node's default request timeout)
httpServer.requestTimeout=0;httpServer.timeout=0;
// a stray error should be logged, not take the whole panel (and every server) down
process.on('uncaughtException',e=>console.log('[panel] '+(e&&e.stack||e)));process.on('unhandledRejection',e=>console.log('[panel] '+(e&&e.stack||e)));
for(const sg of['SIGINT','SIGTERM'])process.on(sg,()=>{for(const id in RT)if(RT[id].proc)kill(RT[id].proc,'SIGTERM');setTimeout(()=>process.exit(),500)});
