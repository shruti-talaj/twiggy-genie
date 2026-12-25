import assert from 'node:assert/strict';
import {once} from 'node:events';
import {server} from '../src/server.mjs';
import {mealTime,chatTurn} from '../src/agent.mjs';
import {userForToken,dishes,restaurants} from '../src/commerce.mjs';

delete process.env.GEMINI_API_KEY;
server.listen(0,'127.0.0.1');
await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port+'/api/';
async function api(path,token,body,status){
  const r=await fetch(base+path,{method:body?'POST':'GET',headers:{
    'content-type':'application/json',authorization:'Bearer '+token
  },body:JSON.stringify(body)});
  assert.ok(status?r.status===status:r.ok,path+' HTTP '+r.status);
  return r.json();
}
try{
  for(const key of ['options','review','placed']){
    const audio=await fetch(new URL('/'+key+'.wav',base));
    assert.equal(audio.headers.get('content-type'),'audio/wav');
    assert.equal(Buffer.from(await audio.arrayBuffer()).toString('ascii',0,4),'RIFF');
  }
  const profile={city:'Bengaluru',address:'Test Road',diet:'veg',budget:500,allergens:['peanut']};
  const host=(await api('auth/signup',null,{email:'host@example.test',password:'test-only-password',profile})).token;
  const friend=(await api('auth/guest',null,{diet:'veg',allergens:['dairy']})).token;
  await api('group/start',friend,{},403);
  const {invite}=await api('group/start',host,{});
  await api('group/view',friend,{invite:'bad'},410);
  const view=await api('group/view',friend,{invite});
  assert.ok(view.menu.length);
  assert.ok(!/user_id|address|email|password|confirmation_id/i.test(JSON.stringify(view)));
  assert.ok(view.menu.every(d=>d.diet==='veg'&&!d.allergens.some(a=>['peanut','dairy'].includes(a))));
  for(const label of ['peanut','dairy']){
    const d=dishes.find(d=>d.allergens.includes(label)&&d.veg_type==='veg'&&d.price<500&&
      restaurants.some(r=>r.id===d.restaurant_id&&r.city===profile.city&&r.is_open));
    assert.ok(d,label+' test dish');
    await api('group/add',friend,{invite,dish_id:d.id},409);
  }
  const add=dish_id=>api('group/add',friend,{invite,dish_id});
  const first=view.menu.find(d=>d.price<200);
  await add(first.id);
  assert.equal((await api('cart',friend)).total,0);
  const stale=await api('orders/preview',host,{});
  await add(first.id);
  await api('orders',host,{confirmation_id:stale.confirmation_id},403);
  await api('group/add',friend,{invite,dish_id:view.menu.find(d=>d.price>500-2*first.price).id},409);
  await api('group/end',friend,{},403);
  await api('group/end',host,{});
  await api('group/view',friend,{invite},410);
  const second=await api('group/start',host,{});
  const review=await api('orders/preview',host,{});
  await api('orders',host,{confirmation_id:review.confirmation_id});
  await api('group/add',friend,{invite:second.invite,dish_id:first.id},410);
  for(const [hour,meal] of [[6,'breakfast'],[12,'lunch'],[17,'snacks'],[20,'dinner'],[23,'late-night bites']]){
    assert.equal(mealTime(new Date(Date.UTC(2026,11,24,hour,-330))),meal);
  }
  for(const phrase of ['Suggest something for now','abhi kya khau','अभी क्या खाऊँ','khuch tikha chatpatta']){
    const result=await chatTurn(userForToken(host),phrase);
    assert.ok(result.options?.length&&result.options.every(d=>d.price<=500&&d.veg_type==='veg'));
    assert.equal(result.cart.total,0);
    if(phrase==='abhi kya khau')assert.match(result.text,/Kaunsa chahiye/);
    if(!phrase.startsWith('khuch'))assert.ok(result.text.includes(mealTime()));
  }
  console.log('Passed shared cart, budget, consent, host isolation, Hinglish and IST meal checks.');
}finally{server.close();}
