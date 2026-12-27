import http from 'node:http';
import fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes} from 'node:crypto';
let sharp=null;try{sharp=(await import('sharp')).default;}catch(e){console.warn('sharp unavailable',e.message);}
import {randomToken,tokenHash,equal,hashPassword,verifyPassword,password,text,username,email} from './security.mjs';
import {openBackup} from './backup.mjs';
const root=path.dirname(fileURLToPath(import.meta.url));
const httpError=(status,message)=>Object.assign(new Error(message),{status});
const positive=(v,max=2147483647)=>{const n=Number(v);if(!Number.isSafeInteger(n)||n<1||n>max)throw httpError(400,'Некорректный номер.');return n;};
const MIME={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'application/javascript; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.woff':'font/woff','.woff2':'font/woff2','.ttf':'font/ttf'};
const BUILD=Date.now().toString(36);
export async function createForum(options={}){
 const dataDir=path.resolve(options.dataDir||process.env.REAL_DATA_DIR||path.join(root,'data'));
 let publicDir=path.join(root,'public');
 try{await fs.access(path.join(publicDir,'index.html'));}catch{publicDir=root;console.log('Using project root as public dir');}
 const uploadDir=path.join(dataDir,'uploads');
 await fs.mkdir(uploadDir,{recursive:true});
 const production=(options.production??process.env.NODE_ENV==='production');
 const publicURL=options.publicURL??process.env.REAL_PUBLIC_URL;
 if(production&&publicURL&&!/^https:\/\//.test(publicURL))throw Error('REAL_PUBLIC_URL должен начинаться с https://');
 const secure=!!(publicURL?.startsWith('https://')||process.env.NODE_ENV==='production'),cookieName='real_session';
 const db=new DatabaseSync(path.join(dataDir,'forum.sqlite'));
 db.function('lower_ru',{deterministic:true},value=>String(value??'').normalize('NFKC').toLocaleLowerCase('ru-RU'));
 db.exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,username TEXT NOT NULL,username_key TEXT NOT NULL UNIQUE,email TEXT NOT NULL UNIQUE,password_hash TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('admin','member')),banned INTEGER NOT NULL DEFAULT 0,avatar_id TEXT,created_at INTEGER NOT NULL,last_seen INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS sections(id INTEGER PRIMARY KEY,title TEXT NOT NULL,parent_id INTEGER);
 CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,csrf TEXT NOT NULL,expires_at INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
 CREATE TABLE IF NOT EXISTS topics(id INTEGER PRIMARY KEY,section_id INTEGER NOT NULL REFERENCES sections(id),user_id INTEGER NOT NULL REFERENCES users(id),title TEXT NOT NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,locked INTEGER NOT NULL DEFAULT 0,pinned INTEGER NOT NULL DEFAULT 0,views INTEGER NOT NULL DEFAULT 0);
 CREATE INDEX IF NOT EXISTS topics_section ON topics(section_id,pinned DESC,updated_at DESC);
 CREATE TABLE IF NOT EXISTS posts(id INTEGER PRIMARY KEY,topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,user_id INTEGER NOT NULL REFERENCES users(id),body TEXT NOT NULL,created_at INTEGER NOT NULL,edited_at INTEGER);
 CREATE INDEX IF NOT EXISTS posts_topic ON posts(topic_id,id);
 CREATE TABLE IF NOT EXISTS uploads(id TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id),post_id INTEGER REFERENCES posts(id) ON DELETE CASCADE,kind TEXT NOT NULL CHECK(kind IN ('attachment','avatar')),size INTEGER NOT NULL,created_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS shop_products(id INTEGER PRIMARY KEY,name TEXT NOT NULL,price TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',pay_url TEXT NOT NULL,created_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);

 CREATE INDEX IF NOT EXISTS uploads_post ON uploads(post_id);`);
 db.exec(`CREATE TABLE IF NOT EXISTS prefixes(id INTEGER PRIMARY KEY,name TEXT NOT NULL UNIQUE,color TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS user_prefixes(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,prefix_id INTEGER NOT NULL REFERENCES prefixes(id) ON DELETE CASCADE,PRIMARY KEY(user_id,prefix_id));`);
 if(!db.prepare('PRAGMA table_info(users)').all().some(c=>c.name==='deleted'))db.exec('ALTER TABLE users ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0');
 if(!db.prepare("SELECT 1 FROM settings WHERE key='prefixes_seeded'").get()){
  for(const [n,c] of [['Главный админ','orange'],['Администратор','blue'],['Модератор','green']])db.prepare('INSERT OR IGNORE INTO prefixes(name,color) VALUES(?,?)').run(n,c);
  db.prepare("INSERT INTO settings(key,value) VALUES('prefixes_seeded','1')").run();
 }
 const cols=db.prepare('PRAGMA table_info(users)').all().map(c=>c.name);
 if(!cols.includes('perms'))db.exec("ALTER TABLE users ADD COLUMN perms TEXT NOT NULL DEFAULT '[]'");
 if(!cols.includes('telegram'))db.exec("ALTER TABLE users ADD COLUMN telegram TEXT");
 for(const [n,h] of Object.entries({red:'#d92332',orange:'#d96a0b',yellow:'#a88400',green:'#218a46',blue:'#1d6fd1',purple:'#7b3fc4',pink:'#c23c86',gray:'#5d6673'}))db.prepare('UPDATE prefixes SET color=? WHERE color=?').run(h,n);
 for(const [n,c] of [['orange','#d96a0b'],['blue','#1d6fd1'],['green','#218a46']])db.prepare('UPDATE prefixes SET color=? WHERE color=?').run(c,n);
 const FOUNDER='ne_dm',PERMS=['topics','posts','ban','shop','rules'];
 const permsOf=id=>{if(isFounder(id))return PERMS;const u=db.prepare('SELECT role,perms FROM users WHERE id=?').get(id);return u?.role==='admin'?JSON.parse(u.perms):[];};
 const can=(u,p)=>permsOf(u.id).includes(p);
 const need=(s,p)=>{const u=userOf(s);if(!can(u,p))throw httpError(403,'У вас нет прав на это действие.');return u;};
 const withPrefixes=rows=>rows.map(t=>({...t,prefixes:prefixesOf(t.user_id)}));
 const isFounder=id=>!!db.prepare('SELECT 1 FROM users WHERE id=? AND username_key=? AND deleted=0').get(id,FOUNDER);
 const prefixesOf=id=>[...(isFounder(id)?[{id:0,name:'Основатель',color:'#d92332'}]:[]),...db.prepare('SELECT p.* FROM prefixes p JOIN user_prefixes up ON up.prefix_id=p.id WHERE up.user_id=? ORDER BY p.id').all(id)];
 const publicUser=u=>u?{id:u.id,username:u.username,role:u.role,founder:isFounder(u.id),perms:permsOf(u.id),telegram:u.telegram||null,prefixes:prefixesOf(u.id),avatar:u.avatar_id?'/media/'+u.avatar_id+'.webp':null,created_at:u.created_at}:null;
 const founderOf=s=>{const u=userOf(s);if(!isFounder(u.id))throw httpError(403,'Это может делать только основатель.');return u;};
 async function removeUser(id){
  const hash=await hashPassword(randomToken());
  const avatars=db.prepare("SELECT id FROM uploads WHERE user_id=? AND kind='avatar'").all(id);
  transaction(()=>{
   db.prepare("UPDATE users SET username=?,username_key=?,email=?,password_hash=?,role='member',banned=1,deleted=1,avatar_id=NULL,telegram=NULL,perms='[]' WHERE id=?").run('Удалён #'+id,'deleted#'+id,'deleted#'+id+'@invalid',hash,id);
   db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
   db.prepare('DELETE FROM user_prefixes WHERE user_id=?').run(id);
   db.prepare("DELETE FROM uploads WHERE user_id=? AND kind='avatar'").run(id);
  });
  for(const a of avatars)await fs.rm(path.join(uploadDir,a.id+'.webp'),{force:true});
 }
 // Если на Render задан FOUNDER_PASSWORD, аккаунт Ne_Dm создаётся сам (даже после очистки базы)
 if(process.env.FOUNDER_PASSWORD&&!db.prepare('SELECT 1 FROM users WHERE username_key=?').get(FOUNDER)){
  const hash=await hashPassword(password(process.env.FOUNDER_PASSWORD));
  db.prepare("INSERT INTO users(username,username_key,email,password_hash,role,created_at,last_seen) VALUES('Ne_Dm',?,?,?,'admin',?,?)").run(FOUNDER,(process.env.FOUNDER_EMAIL||'founder@real.local').toLowerCase(),hash,Date.now(),Date.now());
 }
 const sections=JSON.parse(await fs.readFile(path.join(root,'sections.json'),'utf8'));
 const seed=db.prepare('INSERT INTO sections(id,title,parent_id) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,parent_id=excluded.parent_id');
 for(const s of sections)seed.run(s.id,s.title,s.parent_id||null);
 const dummyHash=await hashPassword(randomToken());
 let activeHashes=0,activeImages=0;
 const limits=new Map();
 function limit(key,max,windowMs){const now=Date.now();let item=limits.get(key);if(!item||item.until<now){item={count:0,until:now+windowMs};limits.set(key,item);}if(++item.count>max)throw httpError(429,'Слишком много запросов. Попробуйте немного позже.');}
 const cleanup=setInterval(()=>{const now=Date.now();db.prepare('DELETE FROM sessions WHERE expires_at<?').run(now);for(const [key,item] of limits)if(item.until<now)limits.delete(key);},60000);cleanup.unref();
 function transaction(fn){db.exec('BEGIN IMMEDIATE');try{const value=fn();db.exec('COMMIT');return value;}catch(e){db.exec('ROLLBACK');throw e;}}
 const setCookie=(res,token,age)=>res.setHeader('Set-Cookie',cookieName+'='+token+'; HttpOnly; SameSite=Lax; Path=/; Max-Age='+Math.floor(age/1000)+(secure?'; Secure':''));
 function session(req,res,create=true){
  const cookie=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(cookieName+'='))?.slice(cookieName.length+1);
  let value;if(cookie&&/^[\w-]{43}$/.test(cookie))value=db.prepare('SELECT s.*,u.username,u.email,u.role,u.banned,u.avatar_id,u.created_at FROM sessions s LEFT JOIN users u ON u.id=s.user_id WHERE s.id=? AND s.expires_at>?').get(tokenHash(cookie),Date.now());
  if(value?.banned){db.prepare('DELETE FROM sessions WHERE id=?').run(value.id);value=null;}
  if(value)return value;if(!create)return null;
  const token=randomToken(),age=8*3600000;value={id:tokenHash(token),user_id:null,csrf:randomToken(),expires_at:Date.now()+age};db.prepare('INSERT INTO sessions(id,user_id,csrf,expires_at) VALUES(?,?,?,?)').run(value.id,null,value.csrf,value.expires_at);setCookie(res,token,age);return value;
 }
 function loginSession(res,old,userId,remember=false){const token=randomToken(),csrf=randomToken(),age=(remember?30:1)*86400000;transaction(()=>{db.prepare('DELETE FROM sessions WHERE id=?').run(old.id);db.prepare('INSERT INTO sessions(id,user_id,csrf,expires_at) VALUES(?,?,?,?)').run(tokenHash(token),userId,csrf,Date.now()+age);});setCookie(res,token,age);return csrf;}
 function userOf(s){if(!s.user_id)throw httpError(401,'Войдите в аккаунт.');const user=db.prepare('SELECT * FROM users WHERE id=? AND banned=0').get(s.user_id);if(!user)throw httpError(401,'Войдите в аккаунт.');return user;}
 function csrf(req,s){if(!equal(req.headers['x-csrf-token'],s.csrf))throw httpError(403,'Обновите страницу и повторите действие.');}
 const json=(res,status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
 async function readBody(req,max){if(Number(req.headers['content-length'])>max){req.resume();throw httpError(413,'Файл или запрос слишком большой.');}return new Promise((resolve,reject)=>{let size=0,failed=false;const chunks=[];req.on('data',chunk=>{size+=chunk.length;if(size>max){if(!failed){failed=true;chunks.length=0;reject(httpError(413,'Файл или запрос слишком большой.'));}return;}if(!failed)chunks.push(chunk);});req.on('end',()=>{if(!failed)resolve(Buffer.concat(chunks));});req.on('error',reject);req.on('aborted',()=>reject(httpError(400,'Загрузка прервана.')));});}
 async function input(req){if(!req.headers['content-type']?.startsWith('application/json'))throw httpError(415,'Ожидается JSON.');try{const value=JSON.parse((await readBody(req,65536)).toString('utf8'));if(!value||Array.isArray(value)||typeof value!=='object')throw Error();return value;}catch(e){if(e.status)throw e;throw httpError(400,'Некорректный запрос.');}}
 const postSelect=`SELECT p.*,u.username,u.role,u.avatar_id,u.created_at AS user_created_at FROM posts p JOIN users u ON u.id=p.user_id`;
 const topicSelect=`SELECT t.*,u.username,u.avatar_id,(SELECT count(*)-1 FROM posts p WHERE p.topic_id=t.id) AS replies FROM topics t JOIN users u ON u.id=t.user_id`;
 function attach(ids,userId,postId){if(ids===undefined)return;if(!Array.isArray(ids)||ids.length>4||new Set(ids).size!==ids.length)throw httpError(400,'К сообщению можно прикрепить до 4 фотографий.');for(const id of ids){if(typeof id!=='string'||!/^[a-f0-9]{32}$/.test(id))throw httpError(400,'Некорректная фотография.');const result=db.prepare("UPDATE uploads SET post_id=? WHERE id=? AND user_id=? AND post_id IS NULL AND kind='attachment'").run(postId,id,userId);if(!result.changes)throw httpError(403,'Фотография недоступна.');}}
 function postPayload(p){return {id:p.id,topic_id:p.topic_id,body:p.body,created_at:p.created_at,edited_at:p.edited_at,user:{id:p.user_id,username:p.username,role:p.role,prefixes:prefixesOf(p.user_id),founder:isFounder(p.user_id),telegram:db.prepare('SELECT telegram FROM users WHERE id=?').get(p.user_id)?.telegram||null,avatar:p.avatar_id?'/media/'+p.avatar_id+'.webp':null,created_at:p.user_created_at},images:db.prepare('SELECT id FROM uploads WHERE post_id=? ORDER BY created_at,id').all(p.id).map(i=>({id:i.id,url:'/media/'+i.id+'.webp'}))};}
 async function staticFile(req,res,file,type,cache='public, max-age=3600'){
  const stat=await fs.stat(file).catch(()=>null);if(!stat?.isFile())throw httpError(404,'Страница не найдена.');
  // Новая версия в адресе скриптов после каждого запуска, чтобы телефон не брал старые из кэша
  if(type.startsWith('text/html')){const html=(await fs.readFile(file,'utf8')).replace(/((?:src|href)=")((?:forum-[a-z]+|auth|shop-page|rules-page)\.(?:js|css))(?:\?v=[^"]*)?"/g,'$1$2?v='+BUILD+'"');res.writeHead(200,{'Content-Type':type,'Content-Length':Buffer.byteLength(html),'Cache-Control':'no-store'});res.end(req.method==='HEAD'?undefined:html);return;}res.writeHead(200,{'Content-Type':type,'Content-Length':stat.size,'Cache-Control':cache});if(req.method==='HEAD'){res.end();return;}const stream=createReadStream(file);stream.on('error',()=>res.destroy());stream.pipe(res);
 }
 const server=http.createServer(async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','same-origin');res.setHeader('X-Frame-Options','DENY');res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; object-src 'none'; frame-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  if(secure)res.setHeader('Strict-Transport-Security','max-age=31536000');
  try{
   let m;
   const url=new URL(req.url,'http://localhost'),pathname=decodeURIComponent(url.pathname);
   if(!publicURL){let host;try{host=new URL('http://'+req.headers.host).hostname;}catch{throw httpError(400,'Некорректный адрес сервера.');}if(!['localhost','127.0.0.1','[::1]'].includes(host)&&!/\.onrender\.com$/i.test(host)&&!/\.replit\.dev$/i.test(host)){console.warn('REAL_PUBLIC_URL not set for host',host);}}
   const ip=req.socket.remoteAddress||'unknown';
   if(pathname.startsWith('/api/')){
    limit('api:'+ip,600,60000);
    if(req.headers.origin){const allowed=publicURL?new URL(publicURL).origin:('https://'+req.headers.host);const origin=req.headers.origin;if(origin!==allowed&&origin!==('http://'+req.headers.host)&&origin!==('https://'+req.headers.host)){console.warn('Origin mismatch',origin,allowed);}}
    const s=session(req,res);if(s.user_id)db.prepare('UPDATE users SET last_seen=? WHERE id=? AND last_seen<?').run(Date.now(),s.user_id,Date.now()-60000);
    if(!['GET','HEAD'].includes(req.method))csrf(req,s);
    if(pathname==='/api/session'&&req.method==='GET'){const u=s.user_id?db.prepare('SELECT * FROM users WHERE id=?').get(s.user_id):null;json(res,200,{user:u?{...publicUser(u),email:u.email}:null,csrf:s.csrf});return;}
    if(pathname==='/api/register'&&req.method==='POST'){
     limit('register:'+ip,10,3600000);if(activeHashes>=4)throw httpError(429,'Попробуйте ещё раз через несколько секунд.');const data=await input(req);const name=username(data.username),mail=email(data.email),pass=password(data.password);if(data.password!==data.confirm)throw httpError(400,'Пароли не совпадают.');if(data.accept!==true)throw httpError(400,'Примите правила форума.');
     let encoded;activeHashes++;try{encoded=await hashPassword(pass);}finally{activeHashes--;}
     let id;try{id=transaction(()=>{const role=name.toLowerCase()===FOUNDER?'admin':'member';return Number(db.prepare('INSERT INTO users(username,username_key,email,password_hash,role,created_at,last_seen) VALUES(?,?,?,?,?,?,?)').run(name,name.toLowerCase(),mail,encoded,role,Date.now(),Date.now()).lastInsertRowid);});}catch(e){if(/UNIQUE constraint failed/.test(e.message))throw httpError(409,'Это имя пользователя или email уже заняты.');throw e;}
     const token=loginSession(res,s,id);json(res,201,{user:publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(id)),csrf:token});return;
    }
    if(pathname==='/api/login'&&req.method==='POST'){
     const data=await input(req),key=text(data.login,1,254,'Имя пользователя или email').normalize('NFKC').toLowerCase();const pass=typeof data.password==='string'&&data.password.length<=128?data.password:'';
     limit('login:'+ip,30,900000);limit('account:'+key,15,900000);if(activeHashes>=4)throw httpError(429,'Попробуйте ещё раз через несколько секунд.');const u=db.prepare('SELECT * FROM users WHERE username_key=? OR email=?').get(key,key);let valid;activeHashes++;try{valid=await verifyPassword(pass,u?.password_hash||dummyHash);}finally{activeHashes--;}
     if(!u||!valid||u.banned)throw httpError(401,'Неверное имя пользователя или пароль.');const token=loginSession(res,s,u.id,data.remember===true);json(res,200,{user:publicUser(u),csrf:token});return;
    }
    if(pathname==='/api/logout'&&req.method==='POST'){db.prepare('DELETE FROM sessions WHERE id=?').run(s.id);setCookie(res,'',0);json(res,200,{ok:true});return;}
    if(pathname==='/api/overview'&&req.method==='GET'){
     const counts=db.prepare('SELECT t.section_id,count(DISTINCT t.id) AS topics,count(p.id) AS posts FROM topics t LEFT JOIN posts p ON p.topic_id=t.id GROUP BY t.section_id').all();const all=db.prepare('SELECT * FROM sections').all();
     const result=all.map(section=>{const ids=new Set([section.id]);let grew=true;while(grew){grew=false;for(const child of all)if(ids.has(child.parent_id)&&!ids.has(child.id)){ids.add(child.id);grew=true;}}const matches=counts.filter(c=>ids.has(c.section_id));const last=db.prepare(topicSelect+' WHERE t.section_id IN ('+[...ids].map(()=>'?').join(',')+') ORDER BY t.updated_at DESC LIMIT 1').get(...ids);return {...section,topics:matches.reduce((n,c)=>n+c.topics,0),posts:matches.reduce((n,c)=>n+c.posts,0),last:last||null};});
     const stats={topics:db.prepare('SELECT count(*) AS n FROM topics').get().n,posts:db.prepare('SELECT count(*) AS n FROM posts').get().n,users:db.prepare('SELECT count(*) AS n FROM users WHERE deleted=0').get().n};
     const latest=db.prepare(topicSelect+' ORDER BY t.updated_at DESC LIMIT 5').all(),online=db.prepare('SELECT * FROM users WHERE banned=0 AND last_seen>? ORDER BY username').all(Date.now()-300000).map(publicUser),newest=db.prepare('SELECT * FROM users WHERE deleted=0 ORDER BY id DESC LIMIT 1').get();
     json(res,200,{sections:result,stats,latest:withPrefixes(latest),online,newest:publicUser(newest)});return;
    }
    if(pathname==='/api/members'&&req.method==='GET'){const page=positive(url.searchParams.get('page')||1,100000);json(res,200,{members:db.prepare('SELECT u.*,(SELECT count(*) FROM posts WHERE user_id=u.id) AS posts FROM users u WHERE banned=0 ORDER BY u.created_at DESC LIMIT 50 OFFSET ?').all((page-1)*50).map(u=>({...publicUser(u),posts:u.posts}))});return;}
    let userMatch=/^\/api\/users\/(\d+)$/.exec(pathname);if(userMatch&&req.method==='GET'){const id=positive(userMatch[1]),u=db.prepare('SELECT * FROM users WHERE id=? AND banned=0').get(id);if(!u)throw httpError(404,'Пользователь не найден.');json(res,200,{user:publicUser(u),topics:db.prepare('SELECT count(*) AS n FROM topics WHERE user_id=?').get(id).n,posts:db.prepare('SELECT count(*) AS n FROM posts WHERE user_id=?').get(id).n});return;}
    if(pathname==='/api/search'&&req.method==='GET'){const query=text(url.searchParams.get('q')||'',1,120,'Поиск'),like='%'+query.normalize('NFKC').toLocaleLowerCase('ru-RU').replace(/[\\%_]/g,'\\$&')+'%';json(res,200,{topics:withPrefixes(db.prepare(topicSelect+" WHERE lower_ru(t.title) LIKE ? ESCAPE '\\' OR EXISTS(SELECT 1 FROM posts p WHERE p.topic_id=t.id AND lower_ru(p.body) LIKE ? ESCAPE '\\') ORDER BY t.updated_at DESC LIMIT 50").all(like,like)),sections:db.prepare("SELECT * FROM sections WHERE lower_ru(title) LIKE ? ESCAPE '\\' LIMIT 60").all(like)});return;}
    m=/^\/api\/sections\/(\d+)\/topics$/.exec(pathname);
    if(m){const id=positive(m[1]);const section=db.prepare('SELECT * FROM sections WHERE id=?').get(id);if(!section)throw httpError(404,'Раздел не найден.');if(req.method==='GET'){const page=positive(url.searchParams.get('page')||1,100000);json(res,200,{section,topics:withPrefixes(db.prepare(topicSelect+' WHERE t.section_id=? ORDER BY t.pinned DESC,t.updated_at DESC LIMIT 30 OFFSET ?').all(id,(page-1)*30)),total:db.prepare('SELECT count(*) AS n FROM topics WHERE section_id=?').get(id).n,page});return;}
     if(req.method==='POST'){const u=userOf(s);limit('topic:'+u.id,10,600000);const data=await input(req),title=text(data.title,3,160,'Название темы'),body=text(data.body,1,20000,'Сообщение');const topicId=transaction(()=>{const now=Date.now(),tid=Number(db.prepare('INSERT INTO topics(section_id,user_id,title,created_at,updated_at) VALUES(?,?,?,?,?)').run(id,u.id,title,now,now).lastInsertRowid),pid=Number(db.prepare('INSERT INTO posts(topic_id,user_id,body,created_at) VALUES(?,?,?,?)').run(tid,u.id,body,now).lastInsertRowid);attach(data.images,u.id,pid);return tid;});json(res,201,{id:topicId});return;}
    }
    m=/^\/api\/topics\/(\d+)$/.exec(pathname);
    if(m){const id=positive(m[1]),topic=db.prepare(topicSelect+' WHERE t.id=?').get(id);if(!topic)throw httpError(404,'Тема не найдена.');if(req.method==='GET'){db.prepare('UPDATE topics SET views=views+1 WHERE id=?').run(id);const page=positive(url.searchParams.get('page')||1,100000);json(res,200,{topic:{...topic,views:topic.views+1},posts:db.prepare(postSelect+' WHERE p.topic_id=? ORDER BY p.id LIMIT 30 OFFSET ?').all(id,(page-1)*30).map(postPayload),total:db.prepare('SELECT count(*) AS n FROM posts WHERE topic_id=?').get(id).n,page,section:db.prepare('SELECT * FROM sections WHERE id=?').get(topic.section_id)});return;}
     const u=userOf(s);if(req.method==='DELETE'){if(u.id!==topic.user_id&&(!can(u,'topics')||isFounder(topic.user_id)))throw httpError(403,'Удалить тему может автор или администратор.');db.prepare('DELETE FROM topics WHERE id=?').run(id);json(res,200,{ok:true,section_id:topic.section_id});return;}
     if(req.method==='PATCH'){if(!can(u,'topics'))throw httpError(403,'Требуются права администратора.');const data=await input(req);db.prepare('UPDATE topics SET locked=?,pinned=? WHERE id=?').run(data.locked===true?1:0,data.pinned===true?1:0,id);json(res,200,{ok:true});return;}
    }
    m=/^\/api\/topics\/(\d+)\/posts$/.exec(pathname);
    if(m&&req.method==='POST'){const u=userOf(s),id=positive(m[1]),topic=db.prepare('SELECT * FROM topics WHERE id=?').get(id);if(!topic)throw httpError(404,'Тема не найдена.');if(topic.locked&&!can(u,'topics'))throw httpError(403,'Тема закрыта.');limit('post:'+u.id,30,600000);const data=await input(req),body=text(data.body,1,20000,'Сообщение');const pid=transaction(()=>{const now=Date.now(),idPost=Number(db.prepare('INSERT INTO posts(topic_id,user_id,body,created_at) VALUES(?,?,?,?)').run(id,u.id,body,now).lastInsertRowid);attach(data.images,u.id,idPost);db.prepare('UPDATE topics SET updated_at=? WHERE id=?').run(now,id);return idPost;});json(res,201,{id:pid});return;}
    m=/^\/api\/posts\/(\d+)$/.exec(pathname);
    if(m){const u=userOf(s),id=positive(m[1]),post=db.prepare('SELECT p.*,t.locked FROM posts p JOIN topics t ON t.id=p.topic_id WHERE p.id=?').get(id);if(!post)throw httpError(404,'Сообщение не найдено.');if(u.id!==post.user_id?(!can(u,'posts')||isFounder(post.user_id)):(post.locked&&!can(u,'posts')))throw httpError(403,'Недостаточно прав.');
     if(req.method==='PATCH'){const data=await input(req),body=text(data.body,1,20000,'Сообщение');db.prepare('UPDATE posts SET body=?,edited_at=? WHERE id=?').run(body,Date.now(),id);json(res,200,{ok:true});return;}
     if(req.method==='DELETE'){const first=db.prepare('SELECT id FROM posts WHERE topic_id=? ORDER BY id LIMIT 1').get(post.topic_id);if(first.id===id)throw httpError(400,'Первое сообщение удаляется вместе с темой.');db.prepare('DELETE FROM posts WHERE id=?').run(id);json(res,200,{ok:true});return;}
    }
    if(pathname==='/api/uploads'&&req.method==='POST'){
     const u=userOf(s);limit('upload:'+u.id,30,3600000);if(activeImages>=2)throw httpError(429,'Обработка фотографий занята. Повторите чуть позже.');const pending=db.prepare("SELECT count(*) AS n FROM uploads WHERE user_id=? AND post_id IS NULL AND kind='attachment'").get(u.id).n;if(pending>=40)throw httpError(429,'Сначала отправьте прикреплённые фотографии.');
     const kind=url.searchParams.get('kind')==='avatar'?'avatar':'attachment';let encoded;activeImages++;
     try{const buffer=await readBody(req,8*1024*1024);const jpeg=buffer.length>3&&buffer[0]===255&&buffer[1]===216&&buffer[2]===255,png=buffer.length>8&&buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),webp=buffer.length>12&&buffer.toString('ascii',0,4)==='RIFF'&&buffer.toString('ascii',8,12)==='WEBP';if(!jpeg&&!png&&!webp)throw httpError(400,'Выберите фотографию JPG, PNG или WebP.');if(!sharp)throw httpError(503,'Загрузка фото временно недоступна.');const instance=sharp(buffer,{failOn:'warning',limitInputPixels:25000000});const info=await instance.metadata();if(!['jpeg','png','webp'].includes(info.format)||info.pages>1)throw httpError(400,'Выберите обычное фото JPG, PNG или WebP. Анимированные файлы не поддерживаются.');encoded=await instance.rotate().resize({width:kind==='avatar'?256:2000,height:kind==='avatar'?256:2000,fit:kind==='avatar'?'cover':'inside',withoutEnlargement:true}).webp({quality:85}).toBuffer();}
     catch(e){if(e.status)throw e;throw httpError(400,'Не удалось обработать фото. Используйте JPG, PNG или WebP до 8 МБ.');}finally{activeImages--;}
     const id=randomBytes(16).toString('hex');await fs.writeFile(path.join(uploadDir,id+'.webp'),encoded,{flag:'wx'});try{db.prepare('INSERT INTO uploads(id,user_id,kind,size,created_at) VALUES(?,?,?,?,?)').run(id,u.id,kind,encoded.length,Date.now());if(kind==='avatar')db.prepare('UPDATE users SET avatar_id=? WHERE id=?').run(id,u.id);}catch(e){await fs.unlink(path.join(uploadDir,id+'.webp')).catch(()=>{});throw e;}json(res,201,{id,url:'/media/'+id+'.webp'});return;
    }
    m=/^\/api\/uploads\/([a-f0-9]{32})$/.exec(pathname);if(m&&req.method==='DELETE'){const u=userOf(s),image=db.prepare("SELECT * FROM uploads WHERE id=? AND user_id=? AND post_id IS NULL AND kind='attachment'").get(m[1],u.id);if(!image)throw httpError(404,'Фотография не найдена.');db.prepare('DELETE FROM uploads WHERE id=?').run(image.id);await fs.unlink(path.join(uploadDir,image.id+'.webp')).catch(()=>{});json(res,200,{ok:true});return;}
    if(pathname==='/api/account'&&req.method==='PATCH'){
     const u=userOf(s),data=await input(req);limit('account-edit:'+u.id,20,900000);
     if(typeof data.current_password!=='string'||data.current_password.length>128||!await verifyPassword(data.current_password,u.password_hash))throw httpError(400,'Текущий пароль указан неверно.');
     if(data.new_password){const encoded=await hashPassword(password(data.new_password));transaction(()=>{db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(encoded,u.id);db.prepare('DELETE FROM sessions WHERE user_id=? AND id<>?').run(u.id,s.id);});}
     else{
      const name=username(data.username),key=name.toLowerCase(),mail=email(data.email);
      if(key!==u.username_key&&(key===FOUNDER||u.username_key===FOUNDER))throw httpError(400,u.username_key===FOUNDER?'Имя основателя менять нельзя.':'Это имя занято.');
      try{db.prepare('UPDATE users SET username=?,username_key=?,email=? WHERE id=?').run(name,key,mail,u.id);}catch{throw httpError(409,'Такое имя или email уже заняты.');}
     }
     json(res,200,{ok:true});return;
    }
    if(pathname==='/api/account/telegram'&&req.method==='PUT'){
     const u=userOf(s),data=await input(req);const name=String(data.telegram||'').trim().replace(/^(https?:\/\/)?(t\.me|telegram\.me)\//i,'').replace(/^@/,'').replace(/\/$/,'');
     if(name&&!/^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(name))throw httpError(400,'Укажите @ник или ссылку вида https://t.me/ник');
     db.prepare('UPDATE users SET telegram=? WHERE id=?').run(name||null,u.id);json(res,200,{ok:true});return;
    }
    if(pathname==='/api/account'&&req.method==='DELETE'){
     const u=userOf(s),data=await input(req);limit('account-edit:'+u.id,20,900000);
     if(isFounder(u.id))throw httpError(400,'Аккаунт основателя удалить нельзя.');
     if(typeof data.password!=='string'||data.password.length>128||!await verifyPassword(data.password,u.password_hash))throw httpError(400,'Пароль указан неверно.');
     await removeUser(u.id);setCookie(res,'',0);json(res,200,{ok:true});return;
    }
    if(pathname==='/api/prefixes'&&req.method==='GET'){founderOf(s);json(res,200,{prefixes:db.prepare('SELECT * FROM prefixes ORDER BY id').all()});return;}
    if(pathname==='/api/prefixes'&&req.method==='POST'){founderOf(s);const data=await input(req),name=text(data.name,2,30,'Название префикса');if(!/^#[0-9a-f]{6}$/i.test(data.color))throw httpError(400,'Выберите цвет.');if(name.toLowerCase()==='основатель')throw httpError(400,'Префикс «Основатель» только у вас.');let pid;try{pid=Number(db.prepare('INSERT INTO prefixes(name,color) VALUES(?,?)').run(name,data.color).lastInsertRowid);}catch{throw httpError(409,'Такой префикс уже есть.');}json(res,201,{ok:true,id:pid});return;}
    m=/^\/api\/prefixes\/(\d+)$/.exec(pathname);if(m&&req.method==='DELETE'){founderOf(s);db.prepare('DELETE FROM prefixes WHERE id=?').run(positive(m[1]));json(res,200,{ok:true});return;}
    m=/^\/api\/users\/(\d+)\/prefixes$/.exec(pathname);if(m&&req.method==='PUT'){founderOf(s);const id=positive(m[1]),data=await input(req);if(!Array.isArray(data.ids)||data.ids.length>5)throw httpError(400,'Можно выдать не больше 5 префиксов.');if(!db.prepare('SELECT 1 FROM users WHERE id=? AND deleted=0').get(id))throw httpError(404,'Пользователь не найден.');const ids=[...new Set(data.ids.map(v=>positive(v)))];transaction(()=>{db.prepare('DELETE FROM user_prefixes WHERE user_id=?').run(id);for(const p of ids)db.prepare('INSERT INTO user_prefixes(user_id,prefix_id) VALUES(?,?)').run(id,p);});json(res,200,{ok:true});return;}
    m=/^\/api\/admin\/users\/(\d+)$/.exec(pathname);if(m&&req.method==='DELETE'){founderOf(s);const id=positive(m[1]);if(isFounder(id))throw httpError(400,'Аккаунт основателя удалить нельзя.');await removeUser(id);json(res,200,{ok:true});return;}
    if(pathname==='/api/admin/users'&&req.method==='GET'){const u=need(s,'ban');const page=positive(url.searchParams.get('page')||1,100000);json(res,200,{users:db.prepare('SELECT id,username,email,role,banned,created_at FROM users WHERE deleted=0 ORDER BY id LIMIT 100 OFFSET ?').all((page-1)*100).map(x=>({...x,email:isFounder(u.id)?x.email:'',perms:permsOf(x.id)}))});return;}
    m=/^\/api\/admin\/users\/(\d+)$/.exec(pathname);if(m&&req.method==='PATCH'){need(s,'ban');const id=positive(m[1]),target=db.prepare('SELECT * FROM users WHERE id=?').get(id);if(!target)throw httpError(404,'Пользователь не найден.');if(target.role==='admin')throw httpError(400,'Администраторов нельзя блокировать через эту форму.');const data=await input(req);transaction(()=>{db.prepare('UPDATE users SET banned=? WHERE id=?').run(data.banned===true?1:0,id);if(data.banned===true)db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);});json(res,200,{ok:true});return;}
    if(pathname==='/api/me'&&req.method==='GET'){const u=s.user_id?db.prepare('SELECT * FROM users WHERE id=?').get(s.user_id):null;json(res,200,{user:u?publicUser(u):null,csrf:s.csrf});return;}
    if(pathname==='/api/shop'&&req.method==='GET'){json(res,200,{products:db.prepare('SELECT id,name,price,description,pay_url,created_at FROM shop_products ORDER BY id DESC').all()});return;}
    if(pathname==='/api/shop'&&req.method==='POST'){need(s,'shop');const data=await input(req);const name=text(data.name||'',1,80,'Название'),price=text(data.price||'',1,40,'Цена'),description=text(data.description||'',0,500,'Описание'),pay_url=text(data.pay_url||'',5,500,'Ссылка');if(!/^https?:\/\//i.test(pay_url))throw httpError(400,'Ссылка на оплату должна начинаться с http(s)://');const id=Number(db.prepare('INSERT INTO shop_products(name,price,description,pay_url,created_at) VALUES(?,?,?,?,?)').run(name,price,description,pay_url,Date.now()).lastInsertRowid);json(res,200,{ok:true,id});return;}
    m=/^\/api\/shop\/(\d+)$/.exec(pathname);if(m&&req.method==='DELETE'){need(s,'shop');db.prepare('DELETE FROM shop_products WHERE id=?').run(positive(m[1]));json(res,200,{ok:true});return;}
    if(pathname==='/api/rules'&&req.method==='GET'){const row=db.prepare("SELECT value FROM settings WHERE key='rules'").get();json(res,200,{rules:row?row.value:''});return;}
    if(pathname==='/api/rules'&&req.method==='PUT'){need(s,'rules');const data=await input(req);const rules=typeof data.rules==='string'?data.rules.slice(0,20000):'';db.prepare("INSERT INTO settings(key,value) VALUES('rules',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(rules);json(res,200,{ok:true});return;}
    m=/^\/api\/admin\/users\/(\d+)\/role$/.exec(pathname);if(m&&req.method==='PATCH'){const u=founderOf(s);const id=positive(m[1]);const target=db.prepare('SELECT * FROM users WHERE id=?').get(id);if(!target)throw httpError(404,'Пользователь не найден.');if(target.id===u.id)throw httpError(400,'Нельзя изменить свою роль.');const data=await input(req);if(isFounder(id))throw httpError(400,'Права основателя менять нельзя.');const role=data.role==='admin'?'admin':'member';const perms=role==='admin'&&Array.isArray(data.perms)?PERMS.filter(p=>data.perms.includes(p)):[];db.prepare('UPDATE users SET role=?,perms=? WHERE id=?').run(role,JSON.stringify(perms),id);json(res,200,{ok:true,role});return;}
    throw httpError(404,'Действие не найдено.');
   }
   if(!['GET','HEAD'].includes(req.method))throw httpError(405,'Метод не поддерживается.');

   m=/^\/media\/([a-f0-9]{32})\.webp$/.exec(pathname);if(m){const item=db.prepare('SELECT * FROM uploads WHERE id=?').get(m[1]);if(!item)throw httpError(404,'Фото не найдено.');if(item.kind!=='avatar'&&!item.post_id){const s=session(req,res,false);if(s?.user_id!==item.user_id)throw httpError(404,'Фото не найдено.');}res.setHeader('Content-Security-Policy',"default-src 'none'; sandbox");await staticFile(req,res,path.join(uploadDir,m[1]+'.webp'),'image/webp',item.post_id||item.kind==='avatar'?'public, max-age=31536000, immutable':'private, no-store');return;}
   let requested=pathname==='/'?'/index.html':pathname;
   let file=path.resolve(publicDir,'.'+requested);
   if(!file.startsWith(publicDir+path.sep)&&file!==publicDir)throw httpError(403,'Недоступно.');
   let type=MIME[path.extname(file).toLowerCase()];
   // If assets/ missing, try same file in root (mobile upload flat structure)
   try{await fs.access(file);}catch{
     if(requested.startsWith('/assets/')){
       const alt=path.resolve(publicDir,'.'+requested.slice(7));
       if(alt.startsWith(publicDir+path.sep)||alt===publicDir){file=alt;type=MIME[path.extname(file).toLowerCase()];}
     }
   }
   if(/^\/forum-\d+\.html$/.test(requested)){file=path.join(publicDir,'members.html');type=MIME['.html'];}
   if(requested==='/terms.html'||requested==='/privacy.html'){file=path.join(publicDir,'rules.html');type=MIME['.html'];}
   if(!type)throw httpError(404,'Страница не найдена.');
   await staticFile(req,res,file,type,['.html','.js','.css'].includes(path.extname(file))?'no-cache':'public, max-age=3600');
  }catch(e){if(res.headersSent){res.destroy();return;}const status=e.status||500;if(status===500)console.error('Request failed:',e.message);json(res,status,{error:status===500?(e.message||'Внутренняя ошибка сервера.'):e.message});}
 });
 server.requestTimeout=30000;server.headersTimeout=15000;
 return {server,db,dataDir,async close(){clearInterval(cleanup);await new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()));db.close();}};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const backup=await openBackup(path.resolve(process.env.REAL_DATA_DIR||path.join(root,'data')));
 const app=await createForum();backup?.attach(app);const port=Number(process.env.PORT||3000),host=process.env.HOST||'127.0.0.1';app.server.listen(port,host,()=>console.log('\nReal Forum — форум запущен\nОткройте: '+(process.env.REAL_PUBLIC_URL||'http://127.0.0.1:'+port)+'\nДля остановки нажмите Ctrl+C.\n'));
 for(const signal of ['SIGINT','SIGTERM'])process.once(signal,async()=>{await backup?.flush();app.server.closeAllConnections();await app.close();process.exit(0);});
}
