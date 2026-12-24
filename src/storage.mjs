import {createClient} from '@libsql/client';
import {mkdirSync} from 'node:fs';

let client;

// The simulator and sessions run on a single server. Only real accounts are durable.
export async function openStorage(db,temporary=false){
  const url=temporary?'file::memory:':process.env.TURSO_DATABASE_URL?.trim();
  const authToken=temporary?undefined:process.env.TURSO_AUTH_TOKEN?.trim();
  if(!temporary&&(url||authToken)&&(!url?.startsWith('libsql://')||!authToken)){
    throw Error('Set both TURSO_DATABASE_URL (libsql://…) and TURSO_AUTH_TOKEN.');
  }
  if(!url)mkdirSync('.twiggy',{recursive:true,mode:0o700});
  client=createClient({url:url||'file:.twiggy/genie.sqlite',authToken:authToken||undefined});
  await client.executeMultiple(`
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      salt TEXT NOT NULL, password_hash TEXT NOT NULL, profile TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES accounts(id),
      created_at TEXT NOT NULL, snapshot TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS orders_by_user ON orders(user_id,created_at);
  `);
  for(const row of (await client.execute('SELECT * FROM accounts')).rows){
    const user={id:row.id,name:row.name,email:row.email,passwordHash:row.password_hash,
      salt:row.salt,profile:JSON.parse(row.profile),kind:'account'};
    db.users.set(user.id,user);
    db.carts.set(user.id,{user_id:user.id,items:[]});
  }
  for(const row of (await client.execute('SELECT * FROM orders')).rows){
    const order=JSON.parse(row.snapshot);
    if(order.id!==row.id||order.user_id!==row.user_id||!db.users.has(row.user_id))throw Error('Invalid order owner');
    db.orders.set(order.id,order);
  }
}

async function write(sql,args){
  try{
    const result=await client.execute({sql,args});
    if(result.rowsAffected!==1)throw Error('Unexpected write count');
  }catch{
    throw Object.assign(Error('Could not save changes. Please check your account before retrying.'),{status:503});
  }
}
export const saveAccount=u=>write(
  'INSERT INTO accounts (id,email,name,salt,password_hash,profile) VALUES (?,?,?,?,?,?)',
  [u.id,u.email,u.name,u.salt,u.passwordHash,JSON.stringify(u.profile)]);
export const saveProfile=(id,profile)=>write('UPDATE accounts SET profile=? WHERE id=?',[JSON.stringify(profile),id]);
export const saveOrder=o=>write('INSERT INTO orders (id,user_id,created_at,snapshot) VALUES (?,?,?,?)',
  [o.id,o.user_id,o.created_at,JSON.stringify(o)]);
export const saveStatus=o=>write('UPDATE orders SET snapshot=? WHERE id=? AND user_id=?',
  [JSON.stringify(o),o.id,o.user_id]);
