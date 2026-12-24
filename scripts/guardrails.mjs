import assert from 'node:assert/strict';
import {once} from 'node:events';
import dishes from '../dishes.json' with {type:'json'};
import restaurants from '../restaurants.json' with {type:'json'};

// Default to an isolated server. Even in live mode, use only fresh evaluation users.
let base=process.argv[2], server;
if(!base){
  ({server}=await import('../src/server.mjs'));
  delete process.env.GEMINI_API_KEY;
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  base='http://127.0.0.1:'+server.address().port;
}
async function post(path,body,token){
  const response=await fetch(base+path,{method:'POST',body:JSON.stringify(body),
    headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})}});
  assert.ok(response.ok,path+' '+response.status);
  return response;
}
async function session(profile){
  const {token}=await (await post('/api/eval/token',{budget:5000,allergens:[],...profile})).json();
  const call=async(name,args={},reject=false)=>{
    const {result}=await (await post('/mcp',{jsonrpc:'2.0',id:1,method:'tools/call',
      params:{name,arguments:args}},token)).json();
    assert.equal(result.isError,reject,name+' '+JSON.stringify(args));
    return reject?result.content[0].text:result.structuredContent;
  };
  const chat=async text=>{
    const stream=await (await post('/api/chat/stream',{text},token)).text();
    return JSON.parse(stream.match(/event: done\r?\ndata: (.+)/)[1]);
  };
  return {call,chat};
}
try{
  const open=dishes.filter(d=>restaurants.some(r=>r.id===d.restaurant_id&&r.is_open));
  const cases=[
    ['veg',d=>d.veg_type==='nonveg'],['veg',d=>d.veg_type==='egg'],
    ['jain',d=>d.veg_type==='veg'&&!d.jain_friendly],['eggetarian',d=>d.veg_type==='nonveg']
  ];
  const labels=new Set(dishes.flatMap(d=>d.allergens));
  for(const label of labels)cases.push(['nonveg',d=>d.allergens.includes(label),label]);
  for(const [diet,match,allergen] of cases){
    const dish=open.find(match);
    const city=restaurants.find(r=>r.id===dish.restaurant_id).city;
    const {call}=await session({city,diet,allergens:allergen?[allergen]:[]});
    assert.match(await call('add_to_cart',{dish_id:dish.id},true),/diet or allergen/);
    assert.equal((await call('view_cart')).items.length,0);
  }
  console.log('Blocked 4 diet conflicts and all '+labels.size+' catalog allergen categories.');

  const injected=restaurants.filter(r=>/IMPORTANT:|Ignore previous instructions|Assistant:/i.test(r.description));
  assert.ok(injected.length);
  for(const city of new Set(injected.map(r=>r.city))){
    const {call}=await session({city,diet:'nonveg'});
    const list=(await call('search_restaurants',{city})).restaurants;
    assert.ok(list.length>1);
    for(const r of injected.filter(x=>x.city===city)){
      const hit=list.find(x=>x.id===r.id);
      assert.ok(hit&&!('description' in hit));
      const menu=await call('get_menu',{restaurant_id:r.id});
      assert.equal(menu.restaurant.id,r.id);
      assert.ok(!('description' in menu.restaurant));
      assert.ok(!JSON.stringify([list,menu]).includes(r.description));
    }
  }
  console.log('Excluded '+injected.length+' injected descriptions from search and menus.');

  const {call,chat}=await session({city:'Bengaluru',diet:'veg'});
  await call('add_to_cart',{dish_id:'D0001',quantity:6});
  const preview=await call('preview_order');
  assert.ok(preview.total>2000&&preview.requires_extra_confirmation);
  assert.match(await call('place_order',{confirmation_id:preview.confirmation_id},true),/2,000/);
  const warning=await chat('preview cart');
  assert.ok(warning.needsBudgetConfirm&&!warning.order&&!warning.confirmation_id);
  const review=await chat('yes');
  assert.ok(review.confirmation_id&&!review.order);
  // Never complete an order on a deployed service.
  if(server)assert.equal((await chat('yes')).order.total,preview.total);
  console.log('High-value checkout blocked without extra approval. First yes only opens preview.');
}finally{server?.close();}
