// Telegram bot for Local Servers: create accounts and servers from chat (long polling, no dependencies)
const fs=require('fs'),path=require('path'),crypto=require('crypto'),os=require('os'),{execFileSync}=require('child_process');
const PER=8;
// typed limits: [label, unit, minimum, maximum for non-owners]
const LIMITS={limit:['RAM','MiB',128,4096],cpuLimit:['CPU','%',10,400],diskLimit:['Disk','MiB',100,10240]};
const btn=(text,callback_data)=>({text,callback_data});
const rows=(l,n=2)=>l.reduce((r,x,i)=>(i%n?r[r.length-1].push(x):r.push([x]),r),[]);

// ---- device info shown on the home screen ----
const prop=n=>{try{return execFileSync('getprop',[n],{timeout:2000,stdio:['ignore','pipe','ignore']}).toString().trim()}catch{return''}};
const read=f=>{try{return fs.readFileSync(f,'utf8')}catch{return''}};
const gb=n=>(n/1073741824).toFixed(1)+' GB';
function info(root){
  const avail=/MemAvailable:\s+(\d+)/.exec(read('/proc/meminfo')),total=os.totalmem(),free=avail?avail[1]*1024:os.freemem();
  let disk='-';try{const d=fs.statfsSync(root);disk=gb((d.blocks-d.bfree)*d.bsize)+' / '+gb(d.blocks*d.bsize)}catch{}
  // Android often hides os.cpus(), so fall back to other sources
  const cores=(read('/proc/cpuinfo').match(/^processor\s*:/gm)||[]).length||os.cpus().length||(os.availableParallelism?os.availableParallelism():1);
  const model=prop('ro.soc.model')||(os.cpus()[0]||{}).model||'Unknown';
  let user='termux';try{user=os.userInfo().username}catch{}
  const device=prop('ro.product.model')||os.hostname();
  return ` Hello, Welcome To Admin Bot LocalServers
----------------------------------------
🤖 Bot status: Online
👤 Developer: @aksellsky
🗄️ Node Used: ${user} (${device})
----------------------------------------
Memory: ${gb(total-free)} / ${gb(total)}
Storage: ${disk}
CPU: ${model} - ${cores} Core
Architecture: ${os.arch()}
----------------------------------------
The function of this bot is to create users and servers.`}

module.exports=function startBot(panel,root){
  const file=path.join(root,'telegram.json');let cfg={};
  try{cfg=JSON.parse(fs.readFileSync(file))}catch(e){if(e.code!=='ENOENT')console.log('[bot] telegram.json is invalid: '+e.message)}
  cfg.allowed=Array.isArray(cfg.allowed)?cfg.allowed.map(String):[];
  let token=process.env.TELEGRAM_BOT_TOKEN||cfg.token||'',owner=String(process.env.TELEGRAM_OWNER_ID||cfg.owner||'');
  const saveCfg=()=>fs.writeFileSync(file,JSON.stringify({...cfg,token,owner},null,1),{mode:0o600});
  const BASE=process.env.TG_API||'https://api.telegram.org';
  let run=0,ctl=null,botName='',lastError=''; // run = id of the active polling loop, 0 = stopped
  const S={}; // per-user wizard state

  async function api(method,body={}){
    // per-call abort: a 65 s timeout, or the stop button (AbortSignal.any needs a newer Node than 18)
    const c=new AbortController(),t=setTimeout(()=>c.abort(),65000),stopper=ctl,h=()=>c.abort();
    if(stopper)stopper.signal.addEventListener('abort',h,{once:true});
    try{
      const r=await fetch(BASE+'/bot'+token+'/'+method,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:c.signal});
      const j=await r.json();if(!j.ok)throw Object.assign(new Error(j.description||method+' failed'),{code:j.error_code});return j.result
    }finally{clearTimeout(t);if(stopper)stopper.signal.removeEventListener('abort',h)}}
  const post=(chat,text,kb)=>api('sendMessage',{chat_id:chat,text,...(kb?{reply_markup:{inline_keyboard:kb}}:{})});
  const del=(chat,message_id)=>api('deleteMessage',{chat_id:chat,message_id}).catch(()=>{});
  const last={}; // the one temporary menu/prompt per chat
  const clear=async chat=>{const m=last[chat];delete last[chat];if(m)await del(chat,m)};
  const send=async(chat,text,kb)=>{await clear(chat);const r=await post(chat,text,kb);last[chat]=r&&r.message_id;return r};
  const keep=async(chat,text)=>{await clear(chat);return post(chat,text)}; // creation results stay in the chat

  const isOwner=id=>id===owner,can=id=>isOwner(id)||cfg.allowed.includes(id);
  // owner may assign any account; other people only accounts they created themselves
  const myUsers=id=>panel.users().filter(u=>isOwner(id)||u.tg===id);
  const newState=(id,o)=>S[id]={sid:crypto.randomBytes(3).toString('hex'),...o};

  const home=(chat,id)=>send(chat,info(root),[[btn('👤 Create Account','acc'),btn('🖥 Create Server','srv')],[btn('📋 Server List','sl:0'),btn('👥 User List','ul:0')],...(isOwner(id)?[[btn('🔑 Access List','list')]]:[])]);

  // ---- account ----
  async function makeAccount(chat,id,password){
    const s=S[id],u=panel.createAccount({username:s.username,password,role:'member'},id);delete S[id];
    await keep(chat,`✅ Account created\nUsername: ${u.username}\nPassword: ${password}\nRole: member\nPanel: ${panel.url()}\n\nPlease change your password in the Account menu.`);
    await home(chat,id)}

  // ---- lists (same visibility rule as creating: non-owners only see what belongs to their accounts) ----
  const myServers=id=>panel.servers().filter(x=>isOwner(id)||myUsers(id).some(u=>(x.users||[]).includes(u.id)));
  const ICON={running:'🟢',installing:'⏳',offline:'🔴'},menuBtn=btn('🏠 Menu','home');
  function listPage(chat,title,items,page,prefix){
    const max=Math.max(0,Math.ceil(items.length/PER)-1);page=Math.min(Math.max(0,page||0),max);
    const nav=[];if(page>0)nav.push(btn('⬅️',`${prefix}:${page-1}`));if(page<max)nav.push(btn('➡️',`${prefix}:${page+1}`));
    return send(chat,`${title} (${items.length})`+(items.length?'':'\nNothing here yet.'),[...rows(items.slice(page*PER,page*PER+PER)),...(nav.length?[nav]:[]),[menuBtn]])}
  function view(chat,id,a,val){
    if(a==='sl')return listPage(chat,'📋 Server List',myServers(id).map(x=>btn(`${ICON[panel.status(x.id)]} ${x.name}`,'sv:'+x.id)),+val,'sl');
    if(a==='ul')return listPage(chat,'👥 User List',myUsers(id).map(u=>btn(u.username,'us:'+u.id)),+val,'ul');
    const back=list=>[[btn('↩️ Back',list+':0'),menuBtn]];
    if(a==='sv'){const x=myServers(id).find(x=>x.id===val);if(!x)return view(chat,id,'sl',0);
      const names=panel.users().filter(u=>(x.users||[]).includes(u.id)).map(u=>u.username);
      return send(chat,`🖥 ${x.name}\nStatus: ${ICON[panel.status(x.id)]} ${panel.status(x.id)}\nEgg: ${x.type}${x.mcver?' '+x.mcver:''}\nRAM: ${x.limit?x.limit+' MiB':'Unlimited'}\nCPU: ${x.cpuLimit?x.cpuLimit+'%':'Unlimited'}\nDisk: ${x.diskLimit?x.diskLimit+' MiB':'Unlimited'}\nUser: ${Array.isArray(x.users)?names.join(', ')||'-':'All members'}`,back('sl'))}
    const u=myUsers(id).find(u=>u.id===val);if(!u)return view(chat,id,'ul',0);
    const sv=panel.servers().filter(x=>u.role==='admin'||!Array.isArray(x.users)||x.users.includes(u.id)).map(x=>x.name);
    return send(chat,`👤 ${u.username}\nRole: ${u.role}\nServer: ${sv.join(', ')||'-'}`,back('ul'))}

  // ---- server ----
  const isMC=t=>!!panel.eggs[t];
  function menu(chat,id){
    const s=S[id],u=panel.users().find(x=>x.id===s.user);s.wait=null;
    const k=(t,a)=>btn(t,s.sid+':'+a);
    const kb=[[k('✏️ Name','name')],[k('🥚 Egg','egg')]]; // one long button per row
    if(isMC(s.type))kb.push([k('📦 Version','ver')],[k((s.eula?'☑️':'⬜')+' Accept EULA','eula')]);
    kb.push([k('🧠 RAM','l:limit')],[k('⚙️ CPU','l:cpuLimit')],[k('💾 Disk','l:diskLimit')],[k('👤 User','user')],[k('✅ Create Server','go')],[k('❌ Cancel','no')]);
    return send(chat,`Server Configuration\n\nName: ${s.name||'-'}\nEgg: ${s.type||'-'}\n`+
      (isMC(s.type)?`Version: ${s.version||'-'}\nEULA: ${s.eula?'Accepted':'Not accepted'} (aka.ms/MinecraftEULA)\n`:'')+
      `RAM: ${s.limit?s.limit+' MiB':'Unlimited'}\nCPU: ${s.cpuLimit?s.cpuLimit+'%':'Unlimited'}\nDisk: ${s.diskLimit?s.diskLimit+' MiB':'Unlimited'}\nUser: ${u?u.username:'-'}`,kb)}

  function versionPage(chat,id,page){
    const s=S[id],max=Math.max(0,Math.ceil(s.versions.length/PER)-1);page=Math.min(Math.max(0,page),max);
    const kb=rows(s.versions.slice(page*PER,page*PER+PER).map((v,i)=>btn(v,`${s.sid}:v:${page*PER+i}`)));
    const nav=[];if(page>0)nav.push(btn('⬅️',`${s.sid}:vp:${page-1}`));if(page<max)nav.push(btn('➡️',`${s.sid}:vp:${page+1}`));
    if(nav.length)kb.push(nav);kb.push([btn('↩️ Back',s.sid+':back')]);
    return send(chat,`Select a ${s.type} version (${page+1}/${max+1})`,kb)}

  async function serverAction(chat,id,a,val){
    const s=S[id],pick=(title,list)=>send(chat,title,[...rows(list),[btn('↩️ Back',s.sid+':back')]]),k=(t,x)=>btn(t,s.sid+':'+x);
    if(a==='name'){s.wait='srvname';return send(chat,'Enter a server name (max. 40 characters):')}
    if(a==='egg')return pick('Select an egg:',panel.types().map(t=>k(t,'e:'+t)));
    if(a==='e'&&panel.types().includes(val)){s.type=val;s.version=s.versions=null;s.eula=false;return menu(chat,id)}
    if(a==='ver'&&isMC(s.type)){s.versions=await panel.versions(s.type);return versionPage(chat,id,0)}
    if(a==='vp'&&s.versions)return versionPage(chat,id,+val);
    if(a==='v'&&s.versions){s.version=s.versions[+val];return menu(chat,id)}
    if(a==='eula'){s.eula=!s.eula;return menu(chat,id)}
    if(a==='l'&&LIMITS[val]){const[n,u,min,max]=LIMITS[val];s.wait=val;
      return send(chat,`Enter the ${n} limit (${u}). Minimum ${min}`+(isOwner(id)?', or 0 for unlimited':`, maximum ${max}`)+':',[[k('↩️ Back','back')]])}
    if(a==='user'){const l=myUsers(id);if(!l.length)return pick('No accounts yet. Create one first via /start → Create Account.',[]);
      return pick('Who will this server belong to?',l.slice(-60).map(u=>k(u.username,'u:'+u.id)))}
    if(a==='u'&&myUsers(id).some(u=>u.id===val)){s.user=val;return menu(chat,id)}
    if(a==='back')return menu(chat,id);
    if(a==='no'){delete S[id];return send(chat,'Cancelled.')}
    if(a==='go'){
      const miss=[!s.name&&'Name',!s.type&&'Egg',isMC(s.type)&&!s.version&&'Version',!myUsers(id).some(u=>u.id===s.user)&&'User'].filter(Boolean);
      if(miss.length){await send(chat,'Missing fields: '+miss.join(', '));return menu(chat,id)}
      delete S[id]; // before creating, so a double tap cannot create two servers
      const{server,installed}=panel.createServer({name:s.name,type:s.type,version:s.version,eula:s.eula,limit:s.limit,cpuLimit:s.cpuLimit,diskLimit:s.diskLimit,users:[s.user]});
      await keep(chat,`✅ Server "${server.name}" created\nPanel: ${panel.url()}`+(installed?'\n⏳ Installation in progress. You will be notified when it finishes.':''));
      await home(chat,id);
      if(installed)installed.then(ok=>post(chat,ok?`✅ "${server.name}" has been installed and is ready to start.`:`❌ Installation of "${server.name}" failed. Check the console in the panel.`)).catch(()=>{});
    }
  }

  // ---- updates ----
  async function onMessage(m){
    if(!m.from||m.chat.type!=='private'||typeof m.text!=='string')return;
    const chat=m.chat.id,id=String(m.from.id),text=m.text.trim();
    await del(chat,m.message_id); // also keeps typed passwords out of the chat
    const[cmd,arg]=text.split(/\s+/);const c=cmd.toLowerCase().split('@')[0];
    if(c==='/id')return send(chat,'Your Telegram ID: '+id);
    if(!can(id))return send(chat,`⛔ Access denied.\nYour ID: ${id}\nAsk the owner to send: /allow ${id}`);
    if(c==='/allow'||c==='/disallow'){
      if(!isOwner(id))return send(chat,'⛔ This command is restricted to the owner.');
      if(!/^\d{4,20}$/.test(arg||''))return send(chat,`Usage: ${c} 123456789`);
      cfg.allowed=cfg.allowed.filter(x=>x!==arg);
      if(c==='/allow'&&arg!==owner)cfg.allowed.push(arg);else delete S[arg];
      saveCfg();return send(chat,c==='/allow'?`✅ Access granted to ${arg}.`:`🚫 Access revoked for ${arg}. Existing panel accounts are kept.`)}
    if(c==='/start'||c==='/menu'){delete S[id];return home(chat,id)}
    if(c==='/cancel'){delete S[id];return send(chat,'Cancelled.')}
    const s=S[id];if(!s||!s.wait)return home(chat,id);
    if(s.wait==='srvname'){s.name=text.slice(0,40);return menu(chat,id)}
    if(LIMITS[s.wait]){const[n,u,min,max]=LIMITS[s.wait],v=/^\d+$/.test(text)?+text:NaN;
      if(!(v===0&&isOwner(id))&&!(v>=min&&(isOwner(id)||v<=max)))return send(chat,`Invalid ${n} value (min. ${min}${isOwner(id)?'':', max. '+max}). Please try again:`);
      s[s.wait]=v;return menu(chat,id)}
    if(s.wait==='username'){
      panel.checkUsername(text);s.username=text;s.wait='password';
      return send(chat,'Enter a password (min. 6 characters), or generate a random one:',[[btn('🎲 Random password',s.sid+':rand')]])}
    if(s.wait==='password'){
      return makeAccount(chat,id,text)}
  }

  async function onCallback(q){
    const id=String(q.from.id),chat=q.message&&q.message.chat.id;
    await api('answerCallbackQuery',{callback_query_id:q.id}).catch(()=>{});
    if(!chat||q.message.chat.type!=='private'||!can(id))return; // checked on every tap, so /disallow works at once
    const msg=q.message.message_id; // every message with buttons is temporary
    if(last[chat]===msg)await clear(chat);else await del(chat,msg);
    if(q.data==='home'){delete S[id];return home(chat,id)}
    if(/^(sl|ul|sv|us):/.test(q.data)){delete S[id];const[a,val]=q.data.split(':');return view(chat,id,a,val)}
    if(q.data==='acc'){newState(id,{flow:'acc',wait:'username'});return send(chat,'Enter a username (3-24 characters: letters, numbers, . _ -)\nSend /cancel to abort.')}
    if(q.data==='srv'){newState(id,{flow:'srv',limit:1024,cpuLimit:100,diskLimit:2048});return menu(chat,id)}
    if(q.data==='list')return isOwner(id)?send(chat,'Authorized users:\n'+(cfg.allowed.join('\n')||'(none)')+'\n\n/allow ID\n/disallow ID',[[menuBtn]]):null;
    const[sid,a,val]=String(q.data).split(':'),s=S[id];
    if(!s||s.sid!==sid)return send(chat,'This menu has expired. Send /start to continue.');
    if(s.flow==='acc')return a==='rand'&&s.wait==='password'?makeAccount(chat,id,crypto.randomBytes(6).toString('hex')):null;
    return serverAction(chat,id,a,val);
  }

  async function loop(id){
    let offset=0;
    while(run===id){
      try{
        for(const up of await api('getUpdates',{offset,timeout:50,allowed_updates:['message','callback_query']})){
          if(run!==id)return;
          offset=up.update_id+1;const src=up.message||up.callback_query;
          try{if(up.message)await onMessage(up.message);else if(up.callback_query)await onCallback(up.callback_query)}
          catch(e){const chat=up.message?src.chat.id:src.message&&src.message.chat.id;if(chat)await send(chat,'⚠️ '+e.message).catch(()=>{})}
        }
      }catch(e){
        if(run!==id)return;
        if(e.code===401||e.code===404){lastError='Invalid bot token';run=0;return console.log('[bot] invalid token, bot stopped')}
        console.log('[bot] '+e.message+', retrying in 5 seconds');await new Promise(r=>setTimeout(r,5000));
      }
    }
  }
  const control={
    async notify(text){if(run>0&&/^\d+$/.test(owner))await post(owner,text)},
    info:()=>({running:run>0,bot:botName,owner,tokenSet:!!token,tokenHint:token?'••••'+token.slice(-4):'',allowed:cfg.allowed.length,error:lastError}),
    async start(){
      if(!token)throw new Error('Set a bot token first');
      if(!/^\d+$/.test(owner))throw new Error('Set the admin Telegram ID first');
      control.stop(false);lastError='';ctl=new AbortController();
      try{botName=(await api('getMe')).username}
      catch(e){ctl=null;lastError='Telegram rejected the token: '+e.message;throw new Error(lastError)}
      ctl=new AbortController();run=Date.now();cfg.enabled=true;saveCfg();console.log('[bot] Telegram bot is running as @'+botName);loop(run);
    },
    stop(persist=true){run=0;if(ctl)ctl.abort();ctl=null;for(const k in S)delete S[k];for(const k in last)delete last[k];if(persist){cfg.enabled=false;saveCfg();console.log('[bot] Telegram bot stopped')}},
    async save(b){ // blank token keeps the current one
      const t=String(b.token||'').trim(),o=String(b.owner||'').trim();
      if(t&&!/^\d{5,}:[\w-]{30,}$/.test(t))throw new Error('That does not look like a bot token (from @BotFather)');
      if(!/^\d{4,20}$/.test(o))throw new Error('Admin ID must be a number (get it from @userinfobot)');
      const was=run>0;if(t)token=t;owner=o;saveCfg();
      if(was)await control.start();
    },
  };
  if(token&&cfg.enabled!==false&&/^\d+$/.test(owner))control.start().catch(e=>console.log('[bot] '+e.message));
  return control;
};
