import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

// Two separate processes share a disposable database, never the developer's data.
const cwd=await mkdtemp(join(tmpdir(),'twiggy-check-'));
let child,base;
async function start(){
  child=spawn(process.execPath,[fileURLToPath(new URL('../src/server.mjs',import.meta.url))],{
    cwd,windowsHide:true,stdio:['ignore','pipe','inherit'],
    env:{...process.env,PORT:'0',GEMINI_API_KEY:'',TURSO_DATABASE_URL:'',TURSO_AUTH_TOKEN:''}
  });
  for await(const line of child.stdout){
    const ready=String(line).match(/listening on (\d+)/);
    if(ready){base='http://127.0.0.1:'+ready[1];return;}
  }
  throw Error('Test server did not start');
}
async function stop(){
  if(!child||child.exitCode!==null||child.signalCode)return;
  const ended=once(child,'exit');
  child.kill();
  await ended;
}
async function api(path,token,body,status,method=body?'POST':'GET'){
  const response=await fetch(base+'/api/'+path,{method,headers:{
    'content-type':'application/json',authorization:'Bearer '+token
  },body:JSON.stringify(body)});
  assert.ok(status?response.status===status:response.ok,path+' HTTP '+response.status);
  return response.json();
}
try{
  await start();
  const credentials={email:'persistence@example.test',password:'test-password-only'};
  const profile={city:'Bengaluru',address:'Test Road',diet:'veg',budget:500,allergens:[]};
  const {token:guestToken}=await api('auth/guest',null,profile);
  await api('cart/items',guestToken,{dish_id:'D0001'});
  const {token}=await api('auth/signup',null,credentials);
  await api('me',token,profile,200,'PATCH');
  const submit=async()=>{
    const {confirmation_id}=await api('orders/preview',token,{});
    return api('orders',token,{confirmation_id});
  };
  await api('cart/restore',token,{guestToken});
  assert.equal((await api('cart',guestToken)).total,0);
  const first=await submit();
  await api('cart/items',token,{dish_id:'D0001'});
  await submit();
  const other=(await api('restaurants/R001/menu',token)).dishes.find(d=>d.id!=='D0001'&&d.price<=500);
  for(let i=0;i<3;i++){
    await api('cart/items',token,{dish_id:other.id});
    const order=await submit();
    if(i>0)await api('orders/'+order.id+'/cancel',token,{});
  }
  await stop();
  await start();
  await api('me',token,undefined,401);
  const {token:again}=await api('auth/login',null,credentials);
  const {usual,user}=await api('me',again);
  assert.equal(user.profile.address,profile.address);
  assert.equal(usual.name,first.items[0].dish_name);
  assert.equal(usual.count,2);
  const history=await api('orders',again);
  assert.equal(history.length,5);
  assert.equal(history.filter(o=>o.status==='CANCELLED').length,2);
  const {token:second}=await api('auth/signup',null,{...credentials,email:'second@example.test',profile});
  assert.equal((await api('orders',second)).length,0);
  assert.equal((await api('me',second)).usual,null);
  await api('orders/'+first.id,second,undefined,404);
  await api('me',again,{...profile,budget:50},200,'PATCH');
  assert.equal((await api('me',again)).usual,null);
  console.log('Passed restart, login, guest cart, cancellation, most-ordered dish, budget and account isolation checks.');
}finally{
  await stop();
  await rm(cwd,{recursive:true,force:true,maxRetries:3});
}
