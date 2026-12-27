import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes} from 'node:crypto';
import {hashPassword} from './security.mjs';
const root=path.dirname(fileURLToPath(import.meta.url));
const file=path.join(path.resolve(process.env.REAL_DATA_DIR||path.join(root,'data')),'forum.sqlite');
const [action,name]=process.argv.slice(2);
if(!['make-admin','reset-password'].includes(action)||!name){console.log('Использование:\nnode admin.mjs make-admin Имя\nnode admin.mjs reset-password Имя');process.exit(1);}
await fs.access(file);const db=new DatabaseSync(file);db.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=5000');
const user=db.prepare('SELECT * FROM users WHERE username_key=?').get(name.normalize('NFKC').toLowerCase());
if(!user){console.error('Пользователь не найден.');process.exitCode=1;}else if(action==='make-admin'){db.prepare("UPDATE users SET role='admin',banned=0 WHERE id=?").run(user.id);console.log('Администратор: '+user.username);}else{const temporary=randomBytes(18).toString('base64url');const encoded=await hashPassword(temporary);db.exec('BEGIN IMMEDIATE');try{db.prepare('UPDATE users SET password_hash=?,banned=0 WHERE id=?').run(encoded,user.id);db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}console.log('Новый пароль для '+user.username+': '+temporary+'\nПосле входа измените пароль в разделе «Мой аккаунт».');}
db.close();
