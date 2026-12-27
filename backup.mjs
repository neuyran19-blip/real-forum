// Копия базы и фото в приватном репозитории GitHub, чтобы аккаунты не пропадали на бесплатном Render
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';

const blobSha=data=>createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex');

export async function openBackup(dataDir){
 const repo=(process.env.BACKUP_REPO||'').trim(),token=(process.env.BACKUP_TOKEN||'').trim();
 if(!repo||!token){console.warn('ВНИМАНИЕ: BACKUP_REPO и BACKUP_TOKEN не заданы — аккаунты пропадут при перезапуске!');return null;}
 async function gh(url,options={}){
  const r=await fetch('https://api.github.com/repos/'+repo+url,{...options,signal:AbortSignal.timeout(20000),headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','User-Agent':'real-forum','X-GitHub-Api-Version':'2022-11-28'}});
  if(!r.ok)throw Object.assign(Error('GitHub '+r.status+' '+url),{status:r.status});
  return r.json();
 }
 // Ошибки здесь намеренно останавливают запуск: лучше не открыться, чем затереть копию пустой базой
 const info=await gh('');
 if(!info.private)throw Error('Репозиторий для копии должен быть PRIVATE: в базе email и хеши паролей.');
 let tree=[];
 try{const t=await gh('/git/trees/'+encodeURIComponent(info.default_branch)+'?recursive=1');if(t.truncated)throw Error('Слишком много файлов в копии.');tree=t.tree;}
 catch(e){if(e.status!==409&&e.status!==404)throw e;}
 const remote=new Map(tree.filter(f=>f.type==='blob'&&(f.path==='forum.sqlite'||/^uploads\/[a-f0-9]{32}\.webp$/.test(f.path))).map(f=>[f.path,f.sha]));
 await fs.mkdir(path.join(dataDir,'uploads'),{recursive:true});
 for(const [name,sha] of remote){const blob=await gh('/git/blobs/'+sha);await fs.writeFile(path.join(dataDir,name),Buffer.from(blob.content,'base64'));}
 console.log(remote.has('forum.sqlite')?'База восстановлена из копии.':'Копии ещё нет, начинаем новую базу.');

 async function put(name,data){
  if(remote.get(name)===blobSha(data))return;
  const send=()=>gh('/contents/'+name,{method:'PUT',body:JSON.stringify({message:'backup '+name,content:data.toString('base64'),sha:remote.get(name)})});
  let result;
  try{result=await send();}
  catch(e){if(e.status!==409&&e.status!==422)throw e;remote.set(name,(await gh('/contents/'+name)).sha);result=await send();}
  remote.set(name,result.content.sha);
 }
 let db,timer=null,running=Promise.resolve();
 async function save(){
  const uploads=path.join(dataDir,'uploads'),files=(await fs.readdir(uploads)).filter(f=>f.endsWith('.webp'));
  for(const f of files)if(!remote.has('uploads/'+f))await put('uploads/'+f,await fs.readFile(path.join(uploads,f)));
  const copy=path.join(dataDir,'backup.tmp');await fs.rm(copy,{force:true});
  db.exec("VACUUM INTO '"+copy.replaceAll("'","''")+"'");
  await put('forum.sqlite',await fs.readFile(copy));await fs.rm(copy,{force:true});
  for(const [name,sha] of remote)if(name.startsWith('uploads/')&&!files.includes(name.slice(8))){await gh('/contents/'+name,{method:'DELETE',body:JSON.stringify({message:'delete '+name,sha})});remote.delete(name);}
 }
 function flush(){clearTimeout(timer);timer=null;running=running.then(save).catch(e=>{console.error('Копия не сохранена:',e.message);schedule(30000);});return running;}
 function schedule(delay=3000){if(!timer)timer=setTimeout(flush,delay);}
 return {
  attach(app){db=app.db;app.server.on('request',(req,res)=>{if(!['GET','HEAD','OPTIONS'].includes(req.method))res.once('finish',()=>schedule());});schedule();},
  flush
 };
}
