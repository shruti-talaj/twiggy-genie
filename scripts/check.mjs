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
  const credentials={email:'demo@example.com',password:'local-demo-123',profile};
  const {user}=await post('/api/auth/signup',credentials);
  const {token:a,user:logged}=await post('/api/auth/login',credentials);
  assert.equal(user.id,logged.id);
  const {token:b}=await post('/api/eval/token',profile);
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
    advanceOrders(simulatedTime);
    assert.equal((await call(a,'track_order',{order_id:order.id})).status,status);
  }
  const guest=createUser({city:'Bengaluru',diet:'veg',budget:500}).user;
  const say=text=>chatTurn(guest,text);
  const choices=say('Mujhe kuch halka khana chahiye');
  assert.ok(choices.options?.length&&choices.options.every(d=>d.spice_level<=2));
  assert.equal(choices.cart.total,0);
  assert.ok(say('1').confirmation_id);
  assert.equal(say('make it two').cart.items[0].quantity,1); // Two ₹343 combos exceed ₹500.
  const affordable=createUser({city:'Delhi',diet:'veg',budget:300}).user;
  const snack=text=>chatTurn(affordable,text);
  const snacks=snack('khuch tikha chatpatta');
  const pick=snacks.options.find(o=>o.price*2<=300);
  assert.ok(snack(String(pick.number)).confirmation_id);
  assert.equal(snack('make it two').cart.items[0].quantity,2);
  assert.ok(!say('yes, but wait').order);
  assert.ok(say('preview cart').confirmation_id);
  const placed=say('haan').order;
  assert.ok(placed);
  assert.equal(say('my usual').options[0].id,placed.items[0].dish_id);
  assert.ok(!chatTurn(createUser().user,'my usual').options);
  const hint={intent:'search',language:'hi',dish:'spicy tangy food',cuisine:'Street Food',avoid:[]};
  for(const prompt of ['khuch tikha chatpatta','kuch chatpata','कुछ चटपटा']){
    const delhi=createUser({city:'Delhi',diet:'veg',budget:300}).user;
    const result=chatTurn(delhi,prompt,null,hint);
    assert.equal(result.options?.length,3);
    assert.ok(result.options.every(d=>d.spice_level>=3&&d.price<=300&&d.veg_type==='veg'));
    assert.equal(result.cart.total,0);
  }
  const named=chatTurn(createUser({city:'Delhi',diet:'veg',budget:300}).user,'tikha paneer');
  assert.ok(named.options?.length&&named.options.every(d=>/paneer/i.test(d.name)));
  const restricted=createUser({city:'Delhi',diet:'veg',budget:300,allergens:['dairy']}).user;
  const mood={...hint,preferred:['Chilli Paneer','Schezwan Fried Rice'],dish:'',cuisine:'',avoid:['peanut'],budget:200};
  const match=chatTurn(restricted,'surprise me with comfort food',null,mood);
  assert.match(match.options[0].name,/Schezwan Fried Rice/);
  const alt=chatTurn(restricted,'pizza instead',null,{...mood,intent:'refine',dish:'pizza',budget:0,avoid:[]});
  assert.match(alt.text,/Exact dish nahi mili/);
  assert.ok(alt.options.length&&alt.options.every(o=>o.price<=200&&!/paneer/i.test(o.name)
    &&!dishes.find(d=>d.id===o.id).allergens.includes('peanut')));
  assert.equal(alt.cart.total,0);
  assert.ok(chatTurn(restricted,'1').confirmation_id);
  console.log('Passed HTTP auth, MCP schemas, filters, isolation, checkout, lifecycle, Hinglish, quantity and memory checks.');
}finally{server.close();}
