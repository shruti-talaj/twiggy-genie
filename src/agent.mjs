import {baseName,interpretFood} from './language.mjs';
import { randomUUID } from 'node:crypto';
import { orderCounts, updateProfile, dishes, restaurants, viewCart, deliveryEta, isDishAllowed } from './commerce.mjs';

import {runTool} from './tools.mjs';

const pending = new Map();
const yes = /^(?:yes|yes please|yes order|yes kar do)[.!।]*$/;
const no = /^(?:no|cancel|stop|mat karo|रद्द करो)[.!।]*$/;
// Keep temporary meal constraints separate from the saved account profile.
const cartRules=new WeakMap();
function rememberRules(user,id,query){
  if(!cartRules.has(user))cartRules.set(user,new Map());
  cartRules.get(user).set(id,query);
}
export function resetChat(user){pending.delete(user.id);}
const allergyWords = ['peanut','shellfish','dairy','milk','paneer','panner','gluten','wheat','soy','tree nut','almond','cashew','sesame','egg'];

function normalizeIntentText(text) {
  let t = String(text || '').toLowerCase();
  const replacements = [
    [/कम\s+तीखा/g,'mild'], [/मुझे|मुझको/g,'i want'], [/मैं/g,'i am'], [/चाहिए|चाहिये/g,'please'],
    [/कुछ|कोई/g,'something'], [/तीखा|चटपटा|चटपटी/g,'spicy'], [/के\s+अंदर|से\s+कम|तक/g,'under'], [/बिना/g,'without'],
    [/नहीं|नही/g,'no'], [/खाना|खाने/g,'food'], [/शाकाहारी/g,'vegetarian'], [/मांसाहारी/g,'nonveg'],
    [/जैन/g,'jain'], [/नॉन\s*वेज/g,'nonveg'], [/वेज/g,'veg'], [/हाँ|हां/g,'yes'], [/पनीर/g,'paneer'],
    [/चिकन/g,'chicken'], [/बिरयानी/g,'biryani'], [/डोसा/g,'dosa'], [/अंडा/g,'egg'], [/मूंगफली/g,'peanut'],
    [/दूध/g,'milk'], [/गेहूं/g,'wheat'], [/काजू/g,'cashew'], [/बादाम/g,'almond'], [/तिल/g,'sesame'], [/एलर्जी/g,'allergy'],
    [/\b(?:mujhe|mujhko)\b/g,'i want'], [/\b(?:main|mai)\b/g,'i am'], [/\b(?:chahiye|chahie)\b/g,'please'],
    [/\b(?:kh?uch|koi)\b/g,'something'], [/\b(?:teekha|tikha|chatpatt?[ai])\b/g,'spicy'], [/\b(?:ke andar|se kam|tak)\b/g,'under'],
    [/\b(?:bina)\b/g,'without'], [/\b(?:nahi|nahin)\b/g,'no'], [/\b(?:khana|khaana)\b/g,'food'],
    [/\bshakahari\b/g,'vegetarian'], [/\bmaansahari\b/g,'nonveg'], [/\bmoongfali\b/g,'peanut'], [/\bdoodh\b/g,'milk'], [/\bkaju\b/g,'cashew'], [/\bbadam\b/g,'almond'], [/\btil\b/g,'sesame'], [/\b(?:haan|ha)\b/g,'yes'],
    [/\b(?:mangwa do|order karo|mangao)\b/g,'order']
  ];
  for (const [pattern, replacement] of replacements) t = t.replace(pattern, replacement);
  return t.replace(/हूँ|हूं/g,'hu').replace(/हल्का|सादा/g,'mild').replace(/इडली/g,'idli').replace(/चावल/g,'rice').replace(/दाल/g,'dal').replace(/रुपए/g,'रुपये').replace(/[०-९]/g,x=>String(x.charCodeAt(0)-2406)).replace(/\s+/g,' ').trim();
}

function wantsHindi(text) {
  if(/\babhi kya khau[n]?\b/i.test(text))return true;
  return /[\u0900-\u097F]/.test(text) || /\b(?:mujhe|mujhko|main|mai|chahiye|chahie|kuch|koi|teekha|tikha|bina|nahi|nahin|haan|ji|shakahari|maansahari|mangwa|khaana|non[\s-]?veg)\b/i.test(text);
}

function getDietPreference(text) {
  let t = normalizeIntentText(text).replace(/[.,!?]/g, ' ').replace(/\s+/g, ' ').trim();
  t = t.replace(/^please\s+/, '').replace(/\s+please$/, '').replace(/\s+(?:hu|hoon|hun|hai|he)$/, '');
  const match = t.match(/^(?:(?:i am|i'm|my diet is|i eat|i prefer|i want|switch(?: me)? to|change (?:my diet )?(?:to|into)|make me|make it|set (?:my )?diet to)\s+)?(?:a\s+)?(non[\s-]?veg(?:etarian)?|nonvegetarian|meat eater|eggetarian|vegetarian|veg|jain)$/i);
  if (!match) return null;
  const word = match[1].replace(/[\s-]/g, '');
  if (word.startsWith('non') || word === 'meateater') return 'nonveg';
  if (word === 'jain') return 'jain';
  if (word === 'eggetarian') return 'eggetarian';
  return 'veg';
}

// Interpret preferences separately from dish names. Keep saved restrictions in force.
const catalogWords = new Set([...dishes.map(d=>d.name), ...restaurants.map(r=>r.cuisine)]
  .join(' ').toLowerCase().match(/[a-z]+/g));
const restaurantById = new Map(restaurants.map(r=>[r.id,r]));
const mealPicks={
  breakfast:['Idli Sambar','Medu Vada','Rava Upma','Masala Dosa','Aloo Paratha','Mysore Masala Dosa'],
  lunch:['Veg Thali','Chole Bhature','Lemon Rice','Veg Dum Biryani','Paneer Tikka Salad','Dal Makhani'],
  snacks:['Bhel Puri','Pani Puri','Vada Pav','Dabeli','Sprouts Chaat','Pav Bhaji'],
  dinner:['Kadai Paneer','Paneer Butter Masala','Dal Makhani','Butter Chicken','Paneer Biryani','Veg Thali','Millet Khichdi'],
  'late-night bites':['Idli Sambar','Millet Khichdi','Lemon Rice','Rava Upma','Veg Hakka Noodles']
};
export function mealTime(now=new Date()){
  const hour=new Date(now.getTime()+330*60_000).getUTCHours(); // India Standard Time
  return hour<5||hour>=23?'late-night bites':hour<11?'breakfast':hour<16?'lunch':hour<19?'snacks':'dinner';
}
const timelyRequest=/^(?:suggest something for now|what should i eat now|abhi kya khau|abhi kya khaun|अभी क्या खाऊँ)[?.!।]*$/;

function parseRequest(user, intent, previous, rawText) {
  // A venue such as Dosa Cafe 21 can sell Pav Bhaji. Its name isn't a dish filter.
  const venue=restaurants.find(r=>new RegExp('\\b'+r.name.replace(/[.*+?^$()|[\]\\]/g,'\\$&')+'\\b','i').test(intent));
  if(venue)intent=intent.replace(venue.name.toLowerCase(),' ').trim();
  const text=intent.replace(/\bnon[ -]?veg(?:etarian)?\b/g,'nonveg')
    .replace(/\b(?:kam (?:spicy|teekha)|less spicy|not spicy|non[- ]spicy|halka|saada|sada)\b/g,'mild')
    .replace(/\bbiryanis\b/g,'biryani').replace(/\bdosas\b/g,'dosa')
    .replace(/\bpanner\b/g,'paneer').replace(/\b(?:mein|me)\b/g,'in');
  const time=text.match(/(\d+)\s*(?:mins?|minutes?|मिनट)/);
  const rest=text.replace(time?.[0]??'',' ');
  const price=rest.match(/(?:under|below|less than|within|budget(?: of)?|₹|rs\.?)\s*(?:₹|rs\.?)?\s*(\d+)|(\d+)\s*(?:rupees?|rupaye|रुपये)?\s*under\b/);
  const count=rest.replace(price?.[0]??'',' ').match(/\b(?:order|add|get|want)\s+(\d+)\b|\b(\d+)\s+(?:plates?|portions?|servings?)\b/);
  const quantity=Number(count?.[1]||count?.[2]||(/\bfor two\b/.test(text)?2:1));
  const excluded=[];
  let terms=text.replace(/\b(?:no|without|avoid|allergic to)\s+([a-z]+)\s+(?:or|and)\s+([a-z]+)/g,'without $1 without $2');
  const dessert=/\b(?:desserts?|sweet|meetha)\b/.test(text);
  for(const word of [...allergyWords,'soya','lactose']){
    const pattern=new RegExp('\\b(?:(?:no|without|avoid|allergic to|allergy to|cannot eat|can.t eat)\\s+'+word+'s?|'+word+'s?[- ]+(?:free|se allergy|से allergy|no|allergy|ke without|के without))\\b','g');
    terms=terms.replace(pattern,()=>{excluded.push(word);return ' ';});
  }
  const cuisine=restaurants.find(r=>intent==='show me '+r.cuisine.toLowerCase()||intent===r.cuisine.toLowerCase()
    ||(!/^(Biryani|Desserts)$/i.test(r.cuisine)&&new RegExp('\\b'+r.cuisine+'\\b','i').test(terms)))?.cuisine;
  const words=(terms.match(/[a-z]+/g)||[]).filter(w=>catalogWords.has(w)&&!/^desserts?$/.test(w)&&
    !/^(veg|vegetarian|jain|hot|light|regular|the|and|a|in|food|special|spicy|plain|simple)$/.test(w));
  const mild=/\b(light|mild|simple|plain)\b/.test(text);
  const spicy=!mild && /\b(spicy|hot)\b/.test(text);
  const diet=text.match(/\b(jain|veg|vegetarian|nonveg|eggetarian)\b/)?.[1];
  const follow=previous && !cuisine && !venue && !dessert && !words.length && (time||price||mild||spicy||excluded.length);
  // A flavour request alone should not let the model invent a dish or cuisine.
  const tasteOnly=(mild||spicy)&&!terms.replace(/\b(?:something|spicy|hot|mild|light|plain|simple|tasty|tangy|food|meal|aur|and|hai|sa|i|want|please|budget|under|veg|vegetarian)\b|[\d₹\s.,!?]/g,'');
  const base=follow?previous:{};
  const preferred=/chatpatt?[ai]|चटपट/i.test(rawText)?['Pani Puri','Bhel Puri','Dabeli','Sprouts Chaat','Vada Pav','Pav Bhaji']:
    /\b(light|halka)\b|हल्का/i.test(rawText)?['Idli Sambar','Rava Upma','Sprouts Chaat','Quinoa Salad','Millet Khichdi','Lemon Rice']:[];
  return {
    venue:venue?.id||base.venue, cuisine:cuisine||base.cuisine, dessert:!cuisine&&(dessert||base.dessert),
    words:cuisine?words.filter(w=>!cuisine.toLowerCase().split(' ').includes(w)):follow?base.words:words, diet:diet||base.diet,
    budget:Number(price?.[1]||price?.[2]||base.budget||user.profile.budget),
    maxEta:time?Number(time[1]):base.maxEta??Infinity,
    quantity:follow&&!count?base.quantity:quantity,
    spice:mild?'mild':spicy?'spicy':base.spice,tasteOnly,
    preferred:preferred.length?preferred:base.preferred||[],
    excluded:[...(base.excluded||[]),...excluded],
    specific:!!(cuisine||venue||dessert||words.length||mild||spicy||price||time||diet||follow)
  };
}

function matches(d,user,q) {
  const r=restaurantById.get(d.restaurant_id);
  if(!r?.is_open || r.city!==user.profile.city || !isDishAllowed(d,user))return false;
  if(q.cuisine&&r.cuisine!==q.cuisine)return false;
  if(q.favorites&&!q.favorites.has(d.id))return false;
  if(q.venue&&q.venue!==r.id)return false;
  if(q.dessert&&!/rasmalai|custard|chikki|gulab jamun|brownie/i.test(d.name))return false;
  if(q.diet==='nonveg' && d.veg_type!=='nonveg')return false;
  const profile={diet:q.diet==='vegetarian'?'veg':q.diet,allergens:q.excluded};
  if(!isDishAllowed(d,{profile}) || deliveryEta(d,r,user)>q.maxEta)return false;
  if(q.spice==='mild' && d.spice_level>2 || q.spice==='spicy' && d.spice_level<3)return false;
  const hay=(d.name+' '+r.cuisine).toLowerCase();
  return q.words.every(w=>hay.includes(w));
}

const pageSize=3;
function browseAction(text){
  const phrase=text.trim().toLowerCase().replace(/[.!?।]+$/,'').trim();
  if(/^(?:previous|back|previous (?:options|dishes)|pichle options)$/.test(phrase))return 'back';
  if(/^(?:all ratings|show all ratings)$/.test(phrase))return 'all';
  if(/^(?:show )?(?:4\+|4\+ only|4\+ rated|4 stars and above)$/.test(phrase))return 'four';
  if(/^(?:(?:show|give|suggest)(?: me)? )?(?:more|next|other|different|another|more good|more top rated|more highly rated)(?: 3)?(?: options| dishes| choices| suggestions| results)?(?: with good ratings?)?(?: please)?$/.test(phrase)
    || /^(?:something else|anything else|aur|aur dikhao|aur batao|aur options|kuch aur|kuch aur dikhao|और दिखाओ|कुछ और)$/.test(phrase))return 'more';
  return null;
}

// Keep all state-changing commands on the synchronous, original-text path.
export async function chatWithLanguage(user,text,selectionId){
  const t=normalizeIntentText(text);
  const local=selectionId||browseAction(text)||yes.test(t)||no.test(t)||timelyRequest.test(t)
    ||getDietPreference(t)||/^(?:option|number|#)?\s*\d+$/.test(t)
    ||/^(?:yes\b|confirm\b|preview cart|make it|set to|change to|swap|replace|badal|please swap|please replace|less spicy|kam spicy|do kar do|दो कर दो)/.test(t)
    ||/\b(?:usual|reorder|order again|wahi wala)\b/.test(t)
    ||restaurants.some(r=>'show me '+r.cuisine.toLowerCase()===t);
  if(local)return chatTurn(user,text,selectionId);
  if(!process.env.GEMINI_API_KEY?.trim()){
    return {...await chatTurn(user,text,selectionId),parser:'Local parser (Gemini not configured)'};
  }
  const before=pending.get(user.id);
  const profile=user.profile;
  const hints=await interpretFood(text,Boolean(before?.query));
  if(before!==pending.get(user.id)||profile!==user.profile)
    throw new Error('Your conversation changed. Please send your request again.');
  const result=await chatTurn(user,text,selectionId,hints);
  result.parser=hints?'Gemini':'Local fallback';
  return result;
}

function enrichSearch(q,hints,previous){
  if(!hints||hints.intent==='clarify')return;
  const prev=hints.intent==='refine'?previous:null;
  if(!q.preferred.length)q.preferred=hints.preferred?.length?hints.preferred:prev?.preferred||[];
  if(prev){
    q.venue ||= prev.venue;
    q.dessert ||= prev.dessert;
    if(!hints.quantity&&q.quantity===1)q.quantity=prev.quantity;
  }
  const keywords=q.tasteOnly?[]:hints.dish.toLowerCase().split(/[\s-]+/)
    .filter(w=>w&&!/^(spicy|tangy|tasty|mild|light|food|something|chatpatt?[ai])$/.test(w));
  if(!q.words.length)q.words=keywords.length?keywords:prev?.words??[];
  q.cuisine ||= (!q.tasteOnly&&hints.cuisine)||prev?.cuisine;
  q.diet ||= hints.diet||prev?.diet;
  q.spice ||= hints.spice||prev?.spice;
  // A model hint can tighten a limit or add an exclusion, never relax a local rule.
  q.excluded=[...new Set([...q.excluded,...(prev?.excluded||[]),...hints.avoid])];
  q.budget=Math.min(q.budget,hints.budget||Infinity,prev?.budget??Infinity);
  q.maxEta=Math.min(q.maxEta,hints.minutes||Infinity,prev?.maxEta??Infinity);
  if(q.quantity===1&&hints.quantity)q.quantity=hints.quantity;
  q.specific ||= Boolean(q.preferred.length||q.words.length||q.cuisine||q.diet||q.spice||hints.minutes||hints.budget);
}

export async function chatTurn(user, text, selectionId, hints=null) {
  const intent = normalizeIntentText(text).replace(/^ji (?:haan|yes)$/,'yes');
  const hindi = hints?.language==='hi'||wantsHindi(text)||pending.get(user.id)?.hindi;
  const say = (en, hi) => hindi ? hi : en;

  const toolCalls = [];
  const call = (name,args) => {
    const started = Date.now();
    try { const result = runTool(user,name,args); toolCalls.push({tool:name,input:args,output:result,duration_ms:Date.now()-started}); return result; }
    catch (e) { toolCalls.push({tool:name,input:args,error:e.message,duration_ms:Date.now()-started}); throw e; }
  };
  const prior=pending.get(user.id);
  const cart=viewCart(user);
  const action=browseAction(text);
  const currentList=prior?.options?.length?{options:prior.options,listId:prior.listId,browse:prior.browse}:{};
  const reply=(en,hi,extra={})=>({text:say(en,hi),toolCalls,cart:viewCart(user),...extra});
  if(selectionId && selectionId!==prior?.listId)
    return reply('Use the latest list of dishes.','Latest list se chuno.',currentList);
  if(action && !prior?.options?.length)
    return reply('Which dish or cuisine would you like to explore?','Kaunsi dish ya cuisine dekhni hai?',{clarifying:true});
  if(action&&cart.total!==prior.browse.cartTotal){
    pending.delete(user.id);
    return reply('Your cart total changed. Please search again for updated prices.', 'Cart total badal gaya. Phir se search karo.',{clarifying:true});
  }
  if(action==='more'&&!prior.browse.hasMore)
    return reply('These are the last matches. Try another cuisine or change your budget.','Ye aakhri matches hain. Doosri cuisine ya budget try karo.',currentList);
  if(action==='back'&&!prior.browse.page)
    return reply('These are the first results.','Ye pehle options hain.',currentList);
  function preview(message, budgetAccepted=false, lastDishId=prior?.lastDishId) {
    const current=viewCart(user);
    if(!current.items.length)return reply('Your cart is empty. What would you like?','Cart khaali hai. Kya chahiye?');
    const summary=current.items.map(i=>i.quantity+' × '+i.dish_name+' (₹'+i.price*i.quantity+')').join(', ')+' · ₹'+current.total;
    if(user.kind==='guest'){
      pending.set(user.id,{hindi,lastDishId});
      return reply(message+summary+'. Sign in to review and place your order.',message+summary+'. Order karne ke liye sign in karein.');
    }
    if(current.total>2000&&!budgetAccepted){
      pending.set(user.id,{needsBudgetConfirm:true,cart:current,hindi,lastDishId,expires:Date.now()+300000});
      return reply(message+summary+'. Above ₹2,000. Say yes to review before placing.',
        message+summary+'. ₹2,000 se zyada hai. Preview ke liye haan bolo.',{clarifying:true,needsBudgetConfirm:true});
    }
    const p=call('preview_order',{});
    pending.set(user.id,{...p,hindi,budgetAccepted,lastDishId,expires:Date.now()+p.expires_in_seconds*1000});
    return reply(message+summary+'. Say yes to place the order.',message+summary+'. Order ke liye haan bolo.',{confirmation_id:p.confirmation_id});
  }

  if(yes.test(intent)||intent==='preview cart'){
    if(prior?.options?.length && intent!=='preview cart')return reply('Choose a dish by number first.','Pehle dish ka number chuno.',currentList);
    if(intent==='preview cart'||!prior?.cart||JSON.stringify(cart.items)!==JSON.stringify(prior.cart.items)||Date.now()>=prior.expires)
      return preview('');
    if(prior.needsBudgetConfirm)return preview('',true);
    pending.delete(user.id);
    const args={confirmation_id:prior.confirmation_id,confirm_above_2000:prior.budgetAccepted};
    const order=await call('place_order',args);
    toolCalls.at(-1).output=order;
    cartRules.delete(user);
    return reply('Order '+order.id+' placed.','Order '+order.id+' place ho gaya.',{order});
  }
  pending.delete(user.id);
  if(no.test(intent))return reply('Okay. Your cart is unchanged.','Theek hai, cart mein koi badlav nahi hua.');
  const diet=getDietPreference(intent);
  if(diet && /^(i am|i'm|my diet|switch|change|set|i eat|i prefer)/.test(intent)){
    await updateProfile(user,{...user.profile,diet});
    return reply('Saved your '+diet+' preference. What would you like?',diet+' save kar diya. Kya chahiye?',{profile_updated:true,clarifying:true});
  }
  const number=intent.match(/^(?:option|number|#)?\s*(\d+)$/)?.[1];
  if(!action&&(number||selectionId||prior?.options?.some(o=>o.name.toLowerCase()===intent))){
    const selected=number?prior?.options?.[Number(number)-1]:prior?.options?.find(o=>o.name.toLowerCase()===intent);
    if(!selected||selectionId&&selectionId!==prior.listId){
      if(prior)pending.set(user.id,prior);
      return reply('Choose a number from the latest list.','Latest list se number chuno.',currentList);
    }
    const q=prior.query,d=dishes.find(x=>x.id===selected.id);
    if(!d||!matches(d,user,q)||cart.total+d.price*q.quantity>q.budget)
      return reply('Please search again. The cart or available options changed.','Cart ya options badal gaye. Phir se search karo.');
    call('add_to_cart',{dish_id:d.id,quantity:q.quantity});
    rememberRules(user,d.id,q);
    return preview('',false,d.id);
  }
  const edit=intent.match(/^(?:please )?(?:make it|change (?:it )?to|set (?:it )?to|make that) (one|two|three|four|\d+)(?: please)?[.!]?$/)
    ||intent.match(/^(?:isko )?(do|2|दो) (?:kar do|कर दो)[.!।]?$/);
  const swap=/^(?:please )?(?:swap|replace|badal)\b/.test(intent)
    || /^(?:less spicy|kam spicy|mild)$/.test(intent)&&!prior?.options;
  if(edit||swap){
    const paneer=swap&&/\b(?:paneer|panner)\b/.test(intent);
    const items=paneer?cart.items.filter(i=>/paneer/i.test(i.dish_name)):cart.items;
    if(!items.length){
      if(prior?.options?.length){
        pending.set(user.id,prior);
        return reply('Which option should I add first?','Pehle kaunsa option add karun?',{...currentList,clarifying:true});
      }
      return reply('Which dish should I start with?','Kaunsi dish chahiye?',{clarifying:true});
    }
    if(swap&&!/(?:less spicy|milder|mild|kam spicy|lower spice)/.test(intent)){
      return reply('What would you like instead?','Iski jagah kya chahiye?',{clarifying:true});
    }
    const item=items.find(i=>i.dish_id===prior?.lastDishId)??items.at(-1);
    const constraints=cartRules.get(user)?.get(item.dish_id);
    const budget=Math.min(constraints?.budget??Infinity,user.profile.budget);
    const otherTotal=cart.total-item.price*item.quantity;
    if(edit){
      const quantity=({one:1,two:2,three:3,four:4,do:2,'दो':2})[edit[1]]??Number(edit[1]);
      if(quantity<1||quantity>50)return reply('Choose 1–50 portions.','1–50 portions chuno.');
      const total=otherTotal+quantity*item.price;
      if(total>budget && quantity>item.quantity){
        return reply('That would cost ₹'+total+' against your ₹'+budget+' budget. Would you like a cheaper dish?',
          'Total ₹'+total+' hoga, budget ₹'+budget+' hai. Sasti dish dekhein?',{clarifying:true});
      }
      call('add_to_cart',{action:'set',dish_id:item.dish_id,quantity});
      return preview('',false,item.dish_id);
    }
    const q={...constraints,words:[],spice:null,dessert:false,favorites:null,excluded:constraints?.excluded??[],
      budget,maxEta:constraints?.maxEta??Infinity,quantity:item.quantity};
    const filters={city:user.profile.city,max_price:Math.max(0,(budget-otherTotal)/item.quantity),limit:120};
    const open=call('search_restaurants',filters);
    const ids=new Set(open.map(r=>r.id));
    const alternatives=dishes.filter(d=>
      ids.has(d.restaurant_id)&&d.price<=filters.max_price&&d.spice_level<item.spice_level&&
      d.veg_type===item.veg_type&&matches(d,user,q)&&
      (!paneer||!/paneer/i.test(d.name))&&d.name.split(' (')[0]!==item.dish_name.split(' (')[0]&&
      !cart.items.some(i=>i.dish_id===d.id)
    ).sort((a,b)=>Number(b.restaurant_id===item.restaurant_id)-Number(a.restaurant_id===item.restaurant_id)
      ||b.rating-a.rating||a.price-b.price);
    const next=alternatives[0];
    if(!next)return reply('No milder match within your preferences. Your cart is unchanged. Try another cuisine?',
      'Kam teekhi dish nahi mili. Cart wahi hai. Doosri cuisine dekhein?',{clarifying:true});
    const menu=call('get_menu',{restaurant_id:next.restaurant_id});
    if(!menu.dishes.some(d=>d.id===next.id))return reply('That dish is unavailable.','Yeh dish available nahi hai.');
    // Both cart tools are synchronous. Restore the original item if replacement fails.
    call('add_to_cart',{action:'remove',dish_id:item.dish_id});
    try{call('add_to_cart',{dish_id:next.id,quantity:item.quantity});}
    catch(error){
      call('add_to_cart',{dish_id:item.dish_id,quantity:item.quantity});
      throw error;
    }
    rememberRules(user,next.id,q);
    const spice=item.spice_level+' → '+next.spice_level+'/5';
    return preview(say('Swapped '+item.dish_name+' for '+next.name+' from '+menu.restaurant.name+' (spice '+spice+'). ',
      item.dish_name+' ki jagah '+next.name+' add kiya (spice '+spice+'). '),false,next.id);
  }
  const usual=/\b(usual|same as last time|order again|reorder|wahi wala)\b/.test(intent);
  const timed=timelyRequest.test(intent);
  const q=action?prior.query:parseRequest(user,intent,prior?.query,text);
  if(timed){
    q.meal=mealTime();
    q.preferred=mealPicks[q.meal];
    q.specific=true;
  }else if(!action&&!usual)enrichSearch(q,hints,prior?.query);
  if(usual){
    if(!q.venue&&/\b(?:from|at)\b/.test(intent))
      return reply('Which restaurant from your order history do you mean?', 'Order history mein se kaunsa restaurant chahiye?',{clarifying:true});
    const counts=orderCounts(user,q.venue);
    if(!counts.size&&q.venue)
      return reply('No past orders from this restaurant. Which dish would you like?', 'Yahan se pehle order nahi kiya. Kya khana hai?',{clarifying:true});
    if(!counts.size)return reply('No past orders yet. Which dish would you like?', 'Pehla order kya chahiye?',{clarifying:true});
    q.favorites=counts;
    q.specific=true;
  }
  if(q.diet==='nonveg'&&user.profile.diet!=='nonveg')
    return reply('Your saved diet excludes meat. Would you like a vegetarian option?', 'Aapki saved diet mein non-veg allowed nahi hai. Veg options dikhaun?',{clarifying:true});
  if(!q.specific&&/order from/.test(intent))return reply('I could not identify that restaurant. Which restaurant or cuisine should I search for?', 'Restaurant nahi mila. Kaunsa cuisine chahiye?',{clarifying:true});
  q.budget=Math.min(q.budget,user.profile.budget);
  if(!q.specific)return reply('Which dish, cuisine or budget would you like?','Kya khana hai ya kitna budget hai?',{clarifying:true});
  if(q.quantity<1||q.quantity>50)return reply('Choose 1–50 portions.','1–50 portions chuno.');
  if(cart.total>=q.budget)return reply('Your cart already reaches this budget. Change the budget or edit the cart?', 'Cart budget tak pahunch gaya hai. Budget ya cart badlein?',{clarifying:true});
  const filters={city:user.profile.city,limit:120,max_price:(q.budget-cart.total)/q.quantity};
  if(q.cuisine)filters.cuisine=q.cuisine;
  if(Number.isFinite(q.maxEta)) filters.max_eta_minutes=q.maxEta;
  const candidates=call('search_restaurants',filters);
  const ids=new Set(candidates.map(r=>r.id));
  const eligible=rules=>dishes.filter(d=>ids.has(d.restaurant_id)&&d.price<=filters.max_price&&matches(d,user,rules));
  let pool=eligible(q);
  // Only relax the name. Keep the same eligibility checks for selection and paging.
  if(!pool.length&&q.words.length&&!usual&&!action){
    const alternatives={...q,words:[],alternative:true,requestedWords:q.words};
    const other=eligible(alternatives);
    if(other.length){
      Object.assign(q,alternatives);
      pool=other;
    }
  }
  const preferred=new Set(q.preferred);
  // For unavailable dishes, prefer alternatives sharing the requested ingredients.
  const overlap=d=>q.requestedWords?.filter(w=>d.name.toLowerCase().split(/[^a-z]+/).includes(w)).length??0;
  pool.sort((a,b)=>overlap(b)-overlap(a)
    ||(q.favorites?.get(b.id)||0)-(q.favorites?.get(a.id)||0)
    ||Number(preferred.has(baseName(b)))-Number(preferred.has(baseName(a)))
    ||b.rating-a.rating||a.price-b.price);
  // A combo and a regular serving share a slot. Keep the highest-rated eligible variant.
  const names=new Set();
  const distinct=pool.filter(d=>{
    const key=d.name.split(' (')[0].toLowerCase();
    if(names.has(key))return false;
    names.add(key);
    return true;
  });
  const fourPlus=action==='four'||((action==='more'||action==='back')&&prior.browse.fourPlus);
  const ranked=fourPlus?distinct.filter(d=>d.rating>=4):distinct;
  if(fourPlus&&!ranked.length){
    pending.set(user.id,prior);
    return reply('No dishes rated 4 or higher match your filters.','4 ya zyada rating wali dish nahi mili.',currentList);
  }
  const requested=action==='more'?prior.browse.page+1:action==='back'?prior.browse.page-1:0;
  const page=Math.max(0,Math.min(requested,Math.ceil(ranked.length/pageSize)-1));
  const start=page*pageSize;
  const browse={page,fourPlus,cartTotal:cart.total,hasMore:start+pageSize<ranked.length,
    canFilter:distinct.some(d=>d.rating>=4)&&distinct.some(d=>d.rating<4)};
  const options=[], menus=new Map();
  const listId=randomUUID();
  for(const d of ranked.slice(start,start+pageSize)){
    const r=restaurantById.get(d.restaurant_id);
    if(!menus.has(r.id))menus.set(r.id,call('get_menu',{restaurant_id:r.id}));
    if(!menus.get(r.id).dishes.some(x=>x.id===d.id))continue;
    options.push({rating:d.rating,number:options.length+1,id:d.id,name:d.name,restaurant:r.name,quantity:q.quantity,
      price:d.price*q.quantity,eta:deliveryEta(d,r,user),spice_level:d.spice_level,veg_type:d.veg_type});
  }
  pending.set(user.id,{query:q,options,listId,hindi,browse});
  if(!options.length){
    if(q.quantity>1 && pool.length===0){
      const available=q.budget-cart.total;
      if(!dishes.some(d=>matches(d,user,q)))return reply(
        'No exact match in '+user.profile.city+' for '+q.quantity+' portions. You have ₹'+available+' left (₹'+Math.floor(available/q.quantity)+' per portion). Try another dish?',
        user.profile.city+' mein '+q.quantity+' portions ka match nahi mila. ₹'+Math.floor(available/q.quantity)+' per plate mein doosri dish dekhein?',{clarifying:true});
      const bulk=dishes.filter(d=>matches(d,user,q)).map(d=>cart.total+d.price*q.quantity);
      const minimum=Math.min(...bulk);
      if(Number.isFinite(minimum)&&minimum>2000)return reply('For '+q.quantity+' portions the lowest total is ₹'+minimum+', above ₹2,000 and your budget. What budget should I use?',q.quantity+' plates ka minimum ₹'+minimum+' hai. Naya budget kya rakhein?',{clarifying:true});
    }
    const cheapest=Math.min(...dishes.filter(d=>matches(d,user,q)).map(d=>cart.total+d.price*q.quantity));
    return Number.isFinite(cheapest)
      ?reply('The lowest matching cart total is ₹'+cheapest+'. Change the budget?','Sabse kam total ₹'+cheapest+' hai. Budget badlein?',{clarifying:true})
      :reply('No match in '+user.profile.city+' with these preferences. Try another dish or delivery time?',
        user.profile.city+' mein match nahi mila. Doosri dish ya delivery time try karein?',{clarifying:true});
  }
  if(q.alternative)return reply('No exact match within your filters. These alternatives fit ₹'+q.budget+'. Pick one if you like.',
    'Exact dish nahi mili. ₹'+q.budget+' ke andar ye doosre options hain. Pasand aaye toh chuno.',{options,listId,browse});
  if(action)return reply((fourPlus?'Rated 4★ and up within ₹':'Choices within ₹')+q.budget+'. Pick a dish or type its number.',
    '₹'+q.budget+' ke andar. Dish chuno ya number bhejo.',{options,listId,browse});
  if(q.meal)return reply('My picks for '+q.meal+' within ₹'+q.budget+'. Which one sounds good?',
    'Abhi '+q.meal+' ke liye ₹'+q.budget+' mein ye options hain. Kaunsa chahiye?',{options,listId,browse});
  const favorite=usual&&options[0];
  const prompt=favorite?'Your usual? '+favorite.name+' from '+favorite.restaurant+'. ':'';
  return reply(prompt+'Within ₹'+q.budget+' including your cart. Pick a dish or type its number.',
    'Cart mila kar ₹'+q.budget+' ke andar. Dish chuno ya number bhejo.',{options,listId,browse});
}
