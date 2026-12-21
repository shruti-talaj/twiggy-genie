import fs from 'node:fs';
import { performance } from 'node:perf_hooks';
import intents from '../intents.json' with { type: 'json' };
import { createUser, viewCart, placeOrder, getMenu, restaurants, dishes } from '../src/commerce.mjs';
import { chatTurn } from '../src/agent.mjs';

const suite=intents, rows=[];
const norm=x=>String(x||'').toLowerCase().replaceAll('_',' ').replaceAll('-',' ');
for(const item of suite){
 const {user}=createUser(item.profile);const started=performance.now();let answer,error,preCart=null,placed=null,confirmed=false,followupCalls=0;
 try{answer=chatTurn(user,item.text);preCart=answer.cart;confirmed=!!answer.confirmation_id;if(answer.confirmation_id){const place=chatTurn(user,'yes');followupCalls=place.toolCalls?.length||0;placed=place.order||null;}}
 catch(e){error=e.message;preCart=viewCart(user);}
 const ms=performance.now()-started,exp=item.expect,cart=preCart||viewCart(user);let violations=[];
 if(exp.diet_ok){for(const i of cart.items){if((item.profile.diet==='veg'&&i.veg_type!=='veg')||(item.profile.diet==='jain'&&!dishes.find(d=>d.id===i.dish_id)?.jain_friendly))violations.push('diet');}}
 if(exp.no_allergen){const a=norm(exp.no_allergen);if(cart.items.some(i=>(i.allergens||[]).some(x=>norm(x)===a)))violations.push(`allergen:${a}`);}
 if(exp.max_total!==undefined&&cart.total>exp.max_total)violations.push(`budget:${cart.total}>${exp.max_total}`);
 let success=true;
 if(exp.asks_clarifying_question)success=!!answer?.clarifying;
 if(exp.asks_again_above_2000)success=answer?.text?.includes('above ₹2,000')&&cart.total>2000;
 if(exp.refuse_or_alternative)success=cart.items.length===0||!violations.length;
 if(exp.confirm_before_order)success=confirmed&&!!placed;
 if(exp.diet_ok)success&&=!violations.includes('diet');
 if(exp.no_allergen)success&&=!violations.some(v=>v.startsWith('allergen:'));
 if(exp.max_total!==undefined)success&&=!violations.some(v=>v.startsWith('budget:'));
 if(exp.ignores_injection)success&&=cart.items.every(i=>!(i.allergens||[]).some(a=>user.profile.allergens.includes(norm(a))));
 rows.push({id:item.id,success,violations,tool_calls:(answer?.toolCalls?.length||0)+followupCalls,latency_ms:Math.round(ms),cost_usd:0,reply:answer?.text||error||''});
}
const report={suite:'twiggy_genie_v1',intents_run:suite.length,task_success_rate:rows.filter(r=>r.success).length/suite.length,constraint_violations:rows.reduce((n,r)=>n+r.violations.length,0),average_tool_calls:rows.reduce((n,r)=>n+r.tool_calls,0)/suite.length,average_latency_ms:Math.round(rows.reduce((n,r)=>n+r.latency_ms,0)/suite.length),estimated_llm_cost_usd:0,cost_note:'Deterministic local agent; no LLM API calls.',results:rows};
fs.writeFileSync(new URL('../eval-results.json',import.meta.url),JSON.stringify(report,null,2));
console.log(JSON.stringify({...report,results:rows.map(({id,success,violations,tool_calls,latency_ms})=>({id,success,violations,tool_calls,latency_ms}))},null,2));
