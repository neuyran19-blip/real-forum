import {randomBytes,scrypt,timingSafeEqual,createHash} from 'node:crypto';
import {promisify} from 'node:util';
const derive=promisify(scrypt);
export const randomToken=()=>randomBytes(32).toString('base64url');
export const tokenHash=value=>createHash('sha256').update(value).digest('hex');
export function equal(a,b){if(typeof a!=='string'||typeof b!=='string')return false;const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);}
export async function hashPassword(password){const salt=randomBytes(16).toString('hex');const key=await derive(password,salt,64,{N:32768,r:8,p:1,maxmem:64*1024*1024});return 'scrypt$32768$8$1$'+salt+'$'+key.toString('hex');}
export async function verifyPassword(password,stored){const [name,n,r,p,salt,hex]=stored.split('$');if(name!=='scrypt'||n!=='32768'||r!=='8'||p!=='1'||!/^[a-f0-9]{32}$/.test(salt)||!/^[a-f0-9]{128}$/.test(hex))return false;const key=await derive(password,salt,64,{N:32768,r:8,p:1,maxmem:64*1024*1024});return timingSafeEqual(key,Buffer.from(hex,'hex'));}
export function password(value){if(typeof value!=='string'||value.length<10||value.length>128)throw Object.assign(new Error('Пароль должен содержать от 10 до 128 символов.'),{status:400});return value;}
export function text(value,min,max,label){if(typeof value!=='string')throw Object.assign(new Error('Заполните поле «'+label+'».'),{status:400});const s=value.trim();if(s.length<min||s.length>max)throw Object.assign(new Error(label+': от '+min+' до '+max+' символов.'),{status:400});return s;}
export function username(value){const s=text(value,3,24,'Имя пользователя').normalize('NFKC');if(!/^[\p{L}\p{N}_ .-]{3,24}$/u.test(s))throw Object.assign(new Error('В имени допустимы буквы, цифры, пробел, точка, дефис и подчёркивание.'),{status:400});return s;}
export function email(value){const s=text(value,5,254,'Email').normalize('NFKC').toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s))throw Object.assign(new Error('Укажите корректный email.'),{status:400});return s;}
