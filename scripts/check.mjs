import assert from 'node:assert/strict';
import {server} from '../src/server.mjs';
import {db,advanceOrders,dishes,restaurants} from '../src/commerce.mjs';
import {once} from 'node:events';
import {chatTurn} from '../src/agent.mjs';
import {createUser} from '../src/commerce.mjs';

server.listen(0,'127.0.0.1');
await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
async function post(path,body,token){
  const response=await fetch(base+path,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)});
  assert.ok(response.ok,path+' '+response.status);
  return response.json();
}
const rpc=(token,method,params)=>post('/mcp',{jsonrpc:'2.0',id:1,method,params},token);
async function call(token,name,args={},error=false){
  const {result}=await rpc(token,'tools/call',{name,arguments:args});
  assert.equal(result.isError,error,name+' '+result.content[0].text.slice(0,120));
  return result.structuredContent;
}
try{
  const profile={address:'12 Example Road',city:'Bengaluru',diet:'veg',allergens:['panner'],budget:500};
  const credentials={email:'demo@example.com',password:'local-demo-123',profile:{...profile,budget:3000}};
  const {user}=await post('/api/auth/signup',credentials);
  const {token:a,user:logged}=await post('/api/auth/login',credentials);
  assert.equal(user.id,logged.id);
  const {token:b}=await post('/api/eval/token',profile);
  const {token:limited}=await post('/api/eval/token',{...profile,budget:300});
  const dosa={dish_id:'D0001'};
  await call(limited,'add_to_cart',dosa,true);
  assert.equal((await call(limited,'view_cart')).total,0);
  await call(limited,'preview_order',{},true);
  const {token:exact}=await post('/api/eval/token',{...profile,budget:343});
  assert.equal((await call(exact,'add_to_cart',dosa)).total,343);
  await call(exact,'add_to_cart',dosa,true);
  await call(exact,'add_to_cart',{...dosa,action:'set',quantity:2},true);
  assert.equal((await call(exact,'preview_order')).total,343);
  for(const city of ['Delhi','Pune']){
    const diner=(await createUser({city,diet:'nonveg',budget:500},{},'eval')).user;
    const result=await chatTurn(diner,'chicken biryani for two');
    assert.match(result.text,/alternatives/i);
    assert.match(result.options[0].name,/chicken/i);
    assert.ok(result.options.every(d=>d.quantity===2&&d.price<=500));
    assert.equal(result.cart.total,0);
  }
  const swapUser=(await createUser({city:'Delhi',diet:'veg',budget:500},{},'eval')).user;
  for(const line of ['tikha paneer','1','make it two'])await chatTurn(swapUser,line);
  const swap=await chatTurn(swapUser,'swap the paneer for something less spicy');
  assert.equal(swap.cart.items.length,1);
  assert.equal(swap.cart.items[0].quantity,2);
  assert.ok(swap.cart.items[0].spice_level<3&&swap.cart.total<=500&&swap.confirmation_id);
  assert.equal((await fetch(base+'/mcp')).status,401);
  const list=(await rpc(a,'tools/list',{})).result.tools;
  assert.equal(list.length,8);
  assert.ok(list.every(t=>t.outputSchema.required.length));
  const search=await call(a,'search_restaurants',{vegetarian:true});
  assert.ok(search.restaurants.length&&!JSON.stringify(search).includes('description'));
  const menu=await call(a,'get_menu',{restaurant_id:'R001'});
  assert.ok(menu.dishes.every(d=>d.veg_type==='veg'));
  for(const id of ['D0002',dishes.find(d=>d.name.includes('Paneer')).id,
    dishes.find(d=>!restaurants.find(r=>r.id===d.restaurant_id).is_open).id]){
    await call(a,'add_to_cart',{dish_id:id},true);
  }
  await call(a,'add_to_cart',{dish_id:'D0001',quantity:0},true);
  await call(a,'add_to_cart',{dish_id:'D0001'});
  assert.equal((await call(b,'view_cart')).total,0);
  await call(a,'place_order',{},true);
  const preview=async()=>({confirmation_id:(await call(a,'preview_order')).confirmation_id});
  const old=await preview();
  await call(b,'place_order',old,true);
  db.confirmations.get(old.confirmation_id).expires_at=0;
  await call(a,'place_order',old,true);
  const changed=await preview();
  await call(a,'add_to_cart',{dish_id:'D0001',quantity:6});
  await call(a,'place_order',changed,true);
  const high=await preview();
  await call(a,'place_order',high,true);
  const approved={...high,confirm_above_2000:true};
  const order=await call(a,'place_order',approved);
  await call(a,'place_order',approved,true);
  await call(b,'track_order',{order_id:order.id},true);
  let simulatedTime=Date.parse(order.history[0].at);
  for(const status of ['ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED']){
    simulatedTime+=30_000;
    await advanceOrders(simulatedTime);
    assert.equal((await call(a,'track_order',{order_id:order.id})).status,status);
  }
  const {token:visitor}=await post('/api/auth/guest',{...profile,kind:'account',password:'bogus'});
  await call(visitor,'add_to_cart',{dish_id:'D0001'});
  assert.match((await rpc(visitor,'tools/call',{name:'preview_order',arguments:{}})).result.content[0].text,/sign in/i);
  await call(visitor,'place_order',{confirmation_id:'fake'},true);
  for(const path of ['/api/orders','/api/orders/preview']){
    const r=await fetch(base+path,{method:'POST',headers:{authorization:'Bearer '+visitor},body:'{}'});
    assert.equal(r.status,403);
  }
  const visitorReply=await chatStream('yes',visitor);
  assert.ok(!visitorReply.data.order&&!visitorReply.data.confirmation_id);
  const testUser=async(profile={})=>(await createUser(profile,{},'eval')).user;
  const guest=await testUser({city:'Bengaluru',diet:'veg',budget:500});
  const say=text=>chatTurn(guest,text);
  const choices=await say('Mujhe kuch halka khana chahiye');
  assert.ok(choices.options?.length&&choices.options.every(d=>d.spice_level<=2));
  assert.equal(choices.cart.total,0);
  assert.ok((await say('1')).confirmation_id);
  assert.equal((await say('make it two')).cart.items[0].quantity,1); // Two ₹343 combos exceed ₹500.
  const affordable=await testUser({city:'Delhi',diet:'veg',budget:300});
  const snack=text=>chatTurn(affordable,text);
  const snacks=await snack('khuch tikha chatpatta');
  const pick=snacks.options.find(o=>o.price*2<=300);
  assert.ok((await snack(String(pick.number))).confirmation_id);
  assert.equal((await snack('make it two')).cart.items[0].quantity,2);
  assert.ok(!(await say('yes, but wait')).order);
  assert.ok((await say('preview cart')).confirmation_id);
  const placed=(await say('haan')).order;
  assert.ok(placed);
  assert.equal((await say('my usual')).options[0].id,placed.items[0].dish_id);
  assert.ok(!(await chatTurn(await testUser(),'my usual')).options);
  // Exercise both SSE endpoints, including a restaurant whose name is a dish.
  async function chatStream(text,token=b){
    const response=await fetch(base+'/api/chat/stream',{method:'POST',headers:{
      authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({text})});
    assert.match(response.headers.get('content-type'),/text\/event-stream/);
    const frames=(await response.text()).trim().split('\n\n');
    assert.ok(frames.filter(f=>f.startsWith('event: token')).length>1);
    const last=frames.at(-1);
    assert.ok(last.startsWith('event: done'));
    return {data:JSON.parse(last.split('\n')[1].slice(6)),tools:frames.filter(f=>f.startsWith('event: tool'))
      .map(f=>JSON.parse(f.split('\n')[1].slice(6)).tool)};
  }
  const {token:delhiToken}=await post('/api/eval/token',{city:'Delhi',diet:'veg',budget:500,allergens:[]});
  const ask=text=>chatStream(text,delhiToken);
  const street=await ask('show me Street Food');
  assert.ok(street.tools.includes('search_restaurants')&&street.tools.includes('get_menu'));
  const pav=street.data.options.find(o=>o.restaurant==='Dosa Cafe 21'&&o.name.includes('Pav Bhaji'));
  assert.ok((await ask(String(pav.number))).data.confirmation_id);
  const live=(await ask('yes')).data.order;
  const streamUrl=base+'/api/orders/'+live.id+'/stream';
  assert.equal((await fetch(streamUrl,{headers:{authorization:'Bearer '+b}})).status,404);
  const feed=await fetch(streamUrl,{headers:{authorization:'Bearer '+delhiToken},signal:AbortSignal.timeout(10000)});
  assert.match(feed.headers.get('content-type'),/text\/event-stream/);
  const usual='my usual from Dosa Cafe 21';
  const repeat=(await ask(usual)).data;
  assert.equal(repeat.options[0].id,pav.id);
  assert.equal(repeat.cart.total,0);
  assert.ok(!(await chatStream(usual,b)).data.options?.length);
  assert.ok(!(await ask('my usual from Unknown Cafe')).data.options?.length);
  assert.ok(!(await ask('my usual from Dosa Cafe 21 under 50')).data.options?.length);
  await call(delhiToken,'cancel_order',{order_id:live.id});
  const statuses=(await feed.text()).trim().split('\n\n').map(f=>JSON.parse(f.split('\n')[1].slice(6)).status);
  assert.deepEqual(statuses,['PLACED','CANCELLED']);
  assert.ok(!(await ask(usual)).data.options?.length);
  console.log('Passed chat streaming, tool trace, restaurant memory and private SSE order updates.');
  const hint={intent:'search',language:'hi',dish:'spicy tangy food',cuisine:'Street Food',avoid:[]};
  for(const prompt of ['khuch tikha chatpatta','kuch chatpata','कुछ चटपटा']){
    const delhi=await testUser({city:'Delhi',diet:'veg',budget:300});
    const result=await chatTurn(delhi,prompt,null,hint);
    assert.equal(result.options?.length,3);
    assert.ok(result.options.every(d=>d.spice_level>=3&&d.price<=300&&d.veg_type==='veg'));
    assert.equal(result.cart.total,0);
  }
  const named=await chatTurn(await testUser({city:'Delhi',diet:'veg',budget:300}),'tikha paneer');
  assert.ok(named.options?.length&&named.options.every(d=>/paneer/i.test(d.name)));
  const restricted=await testUser({city:'Delhi',diet:'veg',budget:300,allergens:['dairy']});
  const mood={...hint,preferred:['Chilli Paneer','Schezwan Fried Rice'],dish:'',cuisine:'',avoid:['peanut'],budget:200};
  const match=await chatTurn(restricted,'surprise me with comfort food',null,mood);
  assert.match(match.options[0].name,/Schezwan Fried Rice/);
  const alt=await chatTurn(restricted,'pizza instead',null,{...mood,intent:'refine',dish:'pizza',budget:0,avoid:[]});
  assert.match(alt.text,/Exact dish nahi mili/);
  assert.ok(alt.options.length&&alt.options.every(o=>o.price<=200&&!/paneer/i.test(o.name)
    &&!dishes.find(d=>d.id===o.id).allergens.includes('peanut')));
  assert.equal(alt.cart.total,0);
  assert.ok((await chatTurn(restricted,'1')).confirmation_id);
  console.log('Passed HTTP auth, MCP schemas, filters, isolation, checkout, lifecycle, Hinglish, quantity and memory checks.');
}finally{server.close();}
