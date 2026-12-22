import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import restaurantRows from '../restaurants.json' with { type: 'json' };
import dishes from '../dishes.json' with { type: 'json' };

// Descriptions contain untrusted free text. Never send them to a tool consumer.
const restaurants=restaurantRows.map(({description,...fields})=>fields);
export const db = { users: new Map(), tokens: new Map(), carts: new Map(), orders: new Map(), confirmations: new Map() };
const cityCenters = { Bengaluru:[12.9716,77.5946], Mumbai:[19.076,72.8777], Delhi:[28.6139,77.209], Hyderabad:[17.385,78.4867], Chennai:[13.0827,80.2707], Pune:[18.5204,73.8567] };
const norm = (s='') => String(s).toLowerCase().trim().replaceAll('_',' ').replace(/\s+/g,' ');
const canonicalAllergen = (value) => { const a=norm(value); if(['paneer','panner','milk','milk protein','casein','lactose','dairy'].includes(a))return 'dairy'; if(['wheat','gluten'].includes(a))return 'gluten'; if(['tree nut','tree nuts','treenut','almond','cashew','almonds','cashews'].includes(a))return 'tree nut'; if(['soya'].includes(a))return 'soy'; if(['peanuts'].includes(a))return 'peanut'; return a; };
const hash = (s, salt) => scryptSync(s, salt, 32).toString('hex');

export function createUser(profile = {}, auth = {}) {
  const needsProfile=!!auth.password && Object.keys(profile).length===0;
  if(auth.password && !needsProfile) profile=validatedProfile(profile);
  const diet = ['veg','jain','eggetarian','nonveg'].includes(profile.diet) ? profile.diet : 'veg';
  const city = Object.hasOwn(cityCenters, profile.city) ? profile.city : 'Bengaluru';
  const id = randomUUID(); const salt = randomBytes(16).toString('hex');
  const user = { id, name: auth.name || 'Genie user', email: String(auth.email || `${id}@eval.twiggy.local`).trim().toLowerCase(), salt, passwordHash: auth.password ? hash(auth.password,salt) : null,
    profile: { name: auth.name || 'Genie user', address: profile.address || `${city} delivery address`, city, lat: Number(profile.lat) || cityCenters[city][0], lng: Number(profile.lng) || cityCenters[city][1], diet, allergens: Array.isArray(profile.allergens) ? profile.allergens.map(norm) : [], budget: Number(profile.budget) || 500 } };
  if(needsProfile){
    user.profile={name:user.name,city:'',address:'',diet:'',allergens:[],budget:500};
  }
  db.users.set(id,user); db.carts.set(id,{ user_id:id, items:[] });
  const token = randomBytes(32).toString('base64url'); db.tokens.set(token,id); return { user, token };
}
function validatedProfile(input) {
  const {city,diet,allergens=[],budget,address} = input??{};
  if(typeof address!=='string'||!address.trim()||address.length>300){
    throw Object.assign(new Error('Enter a delivery address up to 300 characters.'),{status:400});
  }
  if (typeof city!=='string'||!Object.hasOwn(cityCenters,city) || !['veg','nonveg','eggetarian','jain'].includes(diet)
      || !Array.isArray(allergens) || !allergens.every(x=>typeof x==='string')
      || !Number.isSafeInteger(budget) || budget<=0) {
    throw Object.assign(new Error('Check your city, diet, allergens and budget.'),{status:400});
  }
  return {...input,address:address.trim(),allergens:allergens.map(norm).filter(Boolean)};
}
export function updateProfile(user, input) {
  const {city,diet,budget,allergens,address}=validatedProfile({...user.profile,...input});
  const next={...user.profile,city,diet,budget,allergens,address};
  if(city!==user.profile.city){
    [next.lat,next.lng]=cityCenters[city];

  }

  const cart=viewCart(user);
  const conflict=cart.items.some(i=>!isDishAllowed(dishes.find(d=>d.id===i.dish_id),{profile:next}));
  if(cart.items.length && (city!==user.profile.city || conflict || cart.total>budget)){
    throw Object.assign(new Error('Clear or edit your cart before saving these preferences.'),{status:409});
  }
  user.profile=next;
  for(const [key,c] of db.confirmations) if(c.user_id===user.id) db.confirmations.delete(key);
  return next;
}
export function userForToken(token) { const id=db.tokens.get(token || ''); return id ? db.users.get(id) : null; }
export function authHeader(req) { const m=(req.headers.authorization||'').match(/^Bearer\s+(.+)$/i); return m?.[1]; }
export function requireUser(req) { const u=userForToken(authHeader(req)); if (!u) throw Object.assign(new Error('A valid bearer token is required.'),{status:401}); return u; }
export function needsSetup(user){
  return !!user.passwordHash && !user.profile.address;
}
export function safeUser(u) { const {id,name,profile}=u; return {id,name,profile,email:u.passwordHash?u.email:undefined,signedIn:!!u.passwordHash,needsSetup:needsSetup(u)}; }
export function login(email,password) { const u=[...db.users.values()].find(x=>x.email===String(email).trim().toLowerCase()); if(!u?.passwordHash) return null; const actual=Buffer.from(hash(password,u.salt),'hex'), expected=Buffer.from(u.passwordHash,'hex'); return actual.length===expected.length&&timingSafeEqual(actual,expected)?u:null; }
export function issueToken(user){const token=randomBytes(32).toString('base64url');db.tokens.set(token,user.id);return token;}
function km(a,b,c,d){ const rad=x=>x*Math.PI/180, R=6371, x=rad(c-a), y=rad(d-b); const h=Math.sin(x/2)**2+Math.cos(rad(a))*Math.cos(rad(c))*Math.sin(y/2)**2; return 2*R*Math.asin(Math.sqrt(h)); }
export const deliveryKm=(r,u)=>km(u.profile.lat,u.profile.lng,r.lat,r.lng);
const travelMinutes=(r,u)=>Math.ceil(deliveryKm(r,u)/25*60);
export const deliveryEta=(dish,r,u)=>dish.prep_minutes+travelMinutes(r,u);
export function isDishAllowed(d,u){ if(needsSetup(u))return false; const diet=u.profile.diet; if(diet==='veg' && d.veg_type!=='veg')return false; if(diet==='eggetarian' && d.veg_type==='nonveg')return false; if(diet==='jain' && (!d.jain_friendly||d.veg_type!=='veg'))return false; const allergens=new Set(u.profile.allergens.map(canonicalAllergen)); const dishAllergens=(d.allergens||[]).map(canonicalAllergen); if(allergens.has('dairy')&&/\b(?:paneer|panner)\b/i.test(d.name))dishAllergens.push('dairy'); return !dishAllergens.some(a=>allergens.has(a)); }
const menus=new Map();
for(const dish of dishes){
  if(!menus.has(dish.restaurant_id))menus.set(dish.restaurant_id,[]);
  menus.get(dish.restaurant_id).push(dish);
}

function numericFilter(value,key,fallback){
  if(value==null)return fallback;
  const n=Number(value);
  if(!String(value).trim() || !Number.isFinite(n) || n<0)
    throw Object.assign(new Error(key+' must be a non-negative number.'),{status:400});
  return n;
}

function menuFilters(q){
  const veg=String(q.vegetarian??q.veg??false).toLowerCase();
  if(!['true','false','1','0'].includes(veg))
    throw Object.assign(new Error('Use true or false for vegetarian.'),{status:400});
  return {
    vegetarian:veg==='true'||veg==='1',
    maxPrice:numericFilter(q.max_price??q.maxPrice,'max_price',Infinity),
    maxEta:numericFilter(q.max_eta_minutes??q.maxEtaMinutes,'max_eta_minutes',Infinity)
  };
}

function matchingDishes(user,restaurant,filters){
  const travel=travelMinutes(restaurant,user);
  const results=[];
  for(const d of menus.get(restaurant.id)??[]){
    if(filters.vegetarian&&d.veg_type!=='veg')continue;
    if(d.price>filters.maxPrice||!isDishAllowed(d,user))continue;
    const eta=d.prep_minutes+travel;
    if(eta<=filters.maxEta)results.push({...d,delivery_eta_minutes:eta});
  }
  return results;
}

export function searchRestaurants(user,q={}){
  const city=norm(q.city||user.profile.city);
  const term=norm(q.query||q.search);
  const cuisine=norm(q.cuisine);
  const rating=numericFilter(q.min_rating??q.minRating,'min_rating',0);
  const limit=numericFilter(q.limit,'limit',20);
  if(!Number.isInteger(limit)||limit<1||rating>5)
    throw Object.assign(new Error('Use a positive integer limit and a rating from 0 to 5.'),{status:400});
  const filters=menuFilters(q);
  const results=[];
  for(const r of restaurants){
    if(!r.is_open||norm(r.city)!==city||r.rating<rating||!norm(r.cuisine).includes(cuisine))continue;
    const menu=matchingDishes(user,r,filters);
    const matches=term&&!norm(r.name+' '+r.cuisine).includes(term)
      ?menu.filter(d=>norm(d.name).includes(term)):menu;
    if(!matches.length)continue;
    results.push({...r,eligible_dish_count:matches.length,
      delivery_eta_minutes:Math.min(...matches.map(d=>d.delivery_eta_minutes))});
  }
  return results.sort((a,b)=>b.rating-a.rating||a.delivery_eta_minutes-b.delivery_eta_minutes).slice(0,limit);
}

export function getMenu(user,restaurantId,q={}){
  const restaurant=restaurants.find(r=>r.id===restaurantId);
  if(!restaurant)throw Object.assign(new Error('Restaurant not found.'),{status:404});
  return {restaurant,dishes:matchingDishes(user,restaurant,menuFilters(q))};
}
export function viewCart(u){const c=db.carts.get(u.id); const items=c.items.map(i=>({...i})); const subtotal=items.reduce((s,i)=>s+i.price*i.quantity,0); return {user_id:u.id,items,subtotal,total:subtotal,currency:'INR'};}
function validateDish(u,d,quantity){
 if(needsSetup(u))throw Object.assign(new Error('Set your delivery and food preferences before adding items.'),{status:409});
 const r=restaurants.find(x=>x.id===d.restaurant_id); if(!r?.is_open)throw Object.assign(new Error('This restaurant is closed and cannot accept orders.'),{status:409}); if(!isDishAllowed(d,u))throw Object.assign(new Error('This dish conflicts with your diet or allergen profile.'),{status:422}); if(!Number.isInteger(quantity)||quantity<1||quantity>50)throw Object.assign(new Error('Quantity must be from 1 to 50.'),{status:400}); }
function invalidatePreviews(user){
 for(const [id,p] of db.confirmations)if(p.user_id===user.id)db.confirmations.delete(id);
}
export function addToCart(u,dishId,quantity=1){ const d=dishes.find(x=>x.id===dishId); if(!d)throw Object.assign(new Error('Dish not found.'),{status:404}); validateDish(u,d,quantity); const r=restaurants.find(x=>x.id===d.restaurant_id); const c=db.carts.get(u.id); let i=c.items.find(x=>x.dish_id===d.id); if(i){validateDish(u,d,i.quantity+quantity);i.quantity+=quantity;} else c.items.push({dish_id:d.id,dish_name:d.name,restaurant_id:r.id,restaurant_name:r.name,price:d.price,quantity,veg_type:d.veg_type,allergens:d.allergens,spice_level:d.spice_level,delivery_eta_minutes:deliveryEta(d,r,u)}); invalidatePreviews(u); return viewCart(u); }
export function setCartItem(u,dishId,quantity){ const c=db.carts.get(u.id), i=c.items.find(x=>x.dish_id===dishId); if(!i)throw Object.assign(new Error('Dish is not in your cart.'),{status:404}); if(quantity===0)c.items=c.items.filter(x=>x!==i); else {const d=dishes.find(x=>x.id===dishId); validateDish(u,d,quantity); i.quantity=quantity;} invalidatePreviews(u); return viewCart(u); }
export function previewOrder(u){ const cart=viewCart(u); if(!cart.items.length)throw Object.assign(new Error('Your cart is empty.'),{status:400}); const closed=cart.items.find(i=>!restaurants.find(r=>r.id===i.restaurant_id)?.is_open); if(closed)throw Object.assign(new Error(`${closed.restaurant_name} is closed.`),{status:409}); const violations=cart.items.filter(i=>!isDishAllowed(dishes.find(d=>d.id===i.dish_id),u)); if(violations.length)throw Object.assign(new Error('Cart contains a dish that conflicts with your diet or allergen profile.'),{status:422}); invalidatePreviews(u); const confirmation_id=randomBytes(18).toString('base64url'); db.confirmations.set(confirmation_id,{user_id:u.id,cart:JSON.stringify(cart.items),expires_at:Date.now()+5*60*1000,used:false}); return {confirmation_id,requires_extra_confirmation:cart.total>2000,expires_in_seconds:300,cart,total:cart.total,currency:'INR'}; }
export function placeOrder(u,confirmationId,extraConfirmed=false){ const c=db.confirmations.get(confirmationId); if(!c||c.user_id!==u.id||c.used||c.expires_at<=Date.now())throw Object.assign(new Error('A valid, unexpired preview_order confirmation id for this user is required.'),{status:403}); const cart=viewCart(u); if(JSON.stringify(cart.items)!==c.cart)throw Object.assign(new Error('Cart changed after preview. Preview it again.'),{status:409}); for(const item of cart.items) validateDish(u,dishes.find(d=>d.id===item.dish_id),item.quantity);
 if(cart.total>2000 && extraConfirmed!==true)throw Object.assign(new Error('Above ₹2,000. Ask again and set confirm_above_2000 only after a second approval.'),{status:409});
 c.used=true; invalidatePreviews(u); const order={id:`T${randomBytes(5).toString('hex').toUpperCase()}`,user_id:u.id,status:'PLACED',items:cart.items,subtotal:cart.total,total:cart.total,created_at:new Date().toISOString(),history:[{status:'PLACED',at:new Date().toISOString()}]}; db.orders.set(order.id,order); db.carts.set(u.id,{user_id:u.id,items:[]}); return order; }
export function trackOrder(u,orderId){ const o=db.orders.get(orderId); if(!o||o.user_id!==u.id)throw Object.assign(new Error('Order not found.'),{status:404}); return o; }
export function listOrders(u){ return [...db.orders.values()].filter(o=>o.user_id===u.id).sort((a,b)=>new Date(b.created_at)-new Date(a.created_at)); }
export function cancelOrder(u,orderId){ const o=trackOrder(u,orderId); if(!['PLACED','ACCEPTED'].includes(o.status))throw Object.assign(new Error('This order can no longer be cancelled.'),{status:409}); o.status='CANCELLED';o.history.push({status:o.status,at:new Date().toISOString()});return o; }
const lifecycle=['PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED'];
export function advanceOrders(now=Date.now()){
  const updated=[];
  for(const order of db.orders.values()){
    const step=lifecycle.indexOf(order.status);
    if(step<0||step===lifecycle.length-1)continue;
    const since=Date.parse(order.history.at(-1).at);
    if(now-since<30_000)continue;
    order.status=lifecycle[step+1];
    order.history.push({status:order.status,at:new Date(now).toISOString()});
    updated.push(order);
  }
  return updated;
}
export function dataCounts(){return {restaurants:restaurants.length,dishes:dishes.length};}
export { restaurants, dishes };
