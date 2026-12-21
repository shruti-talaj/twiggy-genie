import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import restaurants from '../restaurants.json' with { type: 'json' };
import dishes from '../dishes.json' with { type: 'json' };

export const db = { users: new Map(), tokens: new Map(), carts: new Map(), orders: new Map(), confirmations: new Map() };
const cityCenters = { Bengaluru:[12.9716,77.5946], Mumbai:[19.076,72.8777], Delhi:[28.6139,77.209], Hyderabad:[17.385,78.4867], Chennai:[13.0827,80.2707], Pune:[18.5204,73.8567] };
const norm = (s='') => String(s).toLowerCase().trim().replaceAll('_',' ').replace(/\s+/g,' ');
const hash = (s, salt) => scryptSync(s, salt, 32).toString('hex');

export function createUser(profile = {}, auth = {}) {
  const diet = ['veg','jain','eggetarian','nonveg'].includes(profile.diet) ? profile.diet : 'veg';
  const city = Object.hasOwn(cityCenters, profile.city) ? profile.city : 'Bengaluru';
  const id = randomUUID(); const salt = randomBytes(16).toString('hex');
  const user = { id, name: auth.name || 'Genie user', email: norm(auth.email || `${id}@eval.twiggy.local`), salt, passwordHash: auth.password ? hash(auth.password,salt) : null,
    profile: { name: auth.name || 'Genie user', address: profile.address || `${city} delivery address`, city, lat: Number(profile.lat) || cityCenters[city][0], lng: Number(profile.lng) || cityCenters[city][1], diet, allergens: Array.isArray(profile.allergens) ? profile.allergens.map(norm) : [], budget: Number(profile.budget) || 500 } };
  db.users.set(id,user); db.carts.set(id,{ user_id:id, items:[] });
  const token = randomBytes(32).toString('base64url'); db.tokens.set(token,id); return { user, token };
}
export function userForToken(token) { const id=db.tokens.get(token || ''); return id ? db.users.get(id) : null; }
export function authHeader(req) { const m=(req.headers.authorization||'').match(/^Bearer\s+(.+)$/i); return m?.[1]; }
export function requireUser(req) { const u=userForToken(authHeader(req)); if (!u) throw Object.assign(new Error('A valid bearer token is required.'),{status:401}); return u; }
export function safeUser(u) { const {id,name,profile}=u; return {id,name,profile}; }
export function login(email,password) { const u=[...db.users.values()].find(x=>x.email===norm(email)); if(!u?.passwordHash) return null; const actual=Buffer.from(hash(password,u.salt),'hex'), expected=Buffer.from(u.passwordHash,'hex'); return actual.length===expected.length&&timingSafeEqual(actual,expected)?u:null; }
export function issueToken(user){const token=randomBytes(32).toString('base64url');db.tokens.set(token,user.id);return token;}
function km(a,b,c,d){ const rad=x=>x*Math.PI/180, R=6371, x=rad(c-a), y=rad(d-b); const h=Math.sin(x/2)**2+Math.cos(rad(a))*Math.cos(rad(c))*Math.sin(y/2)**2; return 2*R*Math.asin(Math.sqrt(h)); }
export const deliveryKm=(r,u)=>km(u.profile.lat,u.profile.lng,r.lat,r.lng);
export const deliveryEta=(dish,r,u)=>dish.prep_minutes+Math.ceil(deliveryKm(r,u)/25*60);
function allowed(d,u){ const diet=u.profile.diet; if(diet==='veg' && d.veg_type!=='veg')return false; if(diet==='eggetarian' && d.veg_type==='nonveg')return false; if(diet==='jain' && !d.jain_friendly)return false; const allergens=new Set(u.profile.allergens.map(norm)); return !(d.allergens||[]).some(a=>allergens.has(norm(a))); }
export function searchRestaurants(u, q={}) {
  const term=norm(q.query||q.search||''); const wantedCuisine=norm(q.cuisine||''); const maxPrice=Number(q.max_price ?? q.maxPrice ?? Infinity); const minRating=Number(q.min_rating ?? q.minRating ?? 0); const maxEta=Number(q.max_eta_minutes ?? q.maxEtaMinutes ?? Infinity);
  return restaurants.filter(r=>r.city=== (q.city||u.profile.city) && r.is_open && (!wantedCuisine||norm(r.cuisine).includes(wantedCuisine)) && r.rating>=minRating && (!term||norm(`${r.name} ${r.cuisine}`).includes(term)))
    .map(r=>{ const menu=dishes.filter(d=>d.restaurant_id===r.id&&allowed(d,u)&&d.price<=maxPrice); const minEta=menu.length?Math.min(...menu.map(d=>deliveryEta(d,r,u))):Infinity; return {...r,delivery_eta_minutes:minEta,eligible_dish_count:menu.length}; })
    .filter(r=>r.eligible_dish_count>0&&r.delivery_eta_minutes<=maxEta).sort((a,b)=>b.rating-a.rating||a.delivery_eta_minutes-b.delivery_eta_minutes).slice(0,Number(q.limit)||20);
}
export function getMenu(u, restaurantId, filters={}) {
 const r=restaurants.find(x=>x.id===restaurantId); if(!r)throw Object.assign(new Error('Restaurant not found.'),{status:404});
 return {restaurant:r, dishes:dishes.filter(d=>d.restaurant_id===restaurantId && allowed(d,u) && (!filters.max_price||d.price<=filters.max_price) && (!filters.vegetarian||d.veg_type==='veg')).map(d=>({...d,delivery_eta_minutes:deliveryEta(d,r,u)}))};
}
export function viewCart(u){const c=db.carts.get(u.id); const items=c.items.map(i=>({...i})); const subtotal=items.reduce((s,i)=>s+i.price*i.quantity,0); return {user_id:u.id,items,subtotal,total:subtotal,currency:'INR'};}
function validateDish(u,d,quantity){ const r=restaurants.find(x=>x.id===d.restaurant_id); if(!r?.is_open)throw Object.assign(new Error('This restaurant is closed and cannot accept orders.'),{status:409}); if(!allowed(d,u))throw Object.assign(new Error('This dish conflicts with your diet or allergen profile.'),{status:422}); if(!Number.isInteger(quantity)||quantity<1||quantity>50)throw Object.assign(new Error('Quantity must be from 1 to 50.'),{status:400}); }
export function addToCart(u,dishId,quantity=1){ const d=dishes.find(x=>x.id===dishId); if(!d)throw Object.assign(new Error('Dish not found.'),{status:404}); validateDish(u,d,quantity); const r=restaurants.find(x=>x.id===d.restaurant_id); const c=db.carts.get(u.id); let i=c.items.find(x=>x.dish_id===d.id); if(i)i.quantity+=quantity; else c.items.push({dish_id:d.id,dish_name:d.name,restaurant_id:r.id,restaurant_name:r.name,price:d.price,quantity,veg_type:d.veg_type,allergens:d.allergens,spice_level:d.spice_level,delivery_eta_minutes:deliveryEta(d,r,u)}); return viewCart(u); }
export function setCartItem(u,dishId,quantity){ const c=db.carts.get(u.id), i=c.items.find(x=>x.dish_id===dishId); if(!i)throw Object.assign(new Error('Dish is not in your cart.'),{status:404}); if(quantity<=0)c.items=c.items.filter(x=>x!==i); else {const d=dishes.find(x=>x.id===dishId); validateDish(u,d,quantity); i.quantity=quantity;} return viewCart(u); }
export function previewOrder(u){ const cart=viewCart(u); if(!cart.items.length)throw Object.assign(new Error('Your cart is empty.'),{status:400}); const closed=cart.items.find(i=>!restaurants.find(r=>r.id===i.restaurant_id)?.is_open); if(closed)throw Object.assign(new Error(`${closed.restaurant_name} is closed.`),{status:409}); const violations=cart.items.filter(i=>!allowed(dishes.find(d=>d.id===i.dish_id),u)); if(violations.length)throw Object.assign(new Error('Cart contains a dish that conflicts with your profile.'),{status:422}); const confirmation_id=randomBytes(18).toString('base64url'); db.confirmations.set(confirmation_id,{user_id:u.id,cart:JSON.stringify(cart.items),expires_at:Date.now()+5*60*1000,used:false}); return {confirmation_id,expires_in_seconds:300,cart,total:cart.total,currency:'INR'}; }
export function placeOrder(u,confirmationId){ const c=db.confirmations.get(confirmationId); if(!c||c.user_id!==u.id||c.used||c.expires_at<Date.now())throw Object.assign(new Error('A valid, unexpired preview_order confirmation id for this user is required.'),{status:403}); const cart=viewCart(u); if(JSON.stringify(cart.items)!==c.cart)throw Object.assign(new Error('Cart changed after preview. Preview it again.'),{status:409}); c.used=true; const order={id:`T${randomBytes(5).toString('hex').toUpperCase()}`,user_id:u.id,status:'PLACED',items:cart.items,subtotal:cart.total,total:cart.total,created_at:new Date().toISOString(),history:[{status:'PLACED',at:new Date().toISOString()}]}; db.orders.set(order.id,order); db.carts.set(u.id,{user_id:u.id,items:[]}); return order; }
export function trackOrder(u,orderId){ const o=db.orders.get(orderId); if(!o||o.user_id!==u.id)throw Object.assign(new Error('Order not found.'),{status:404}); return o; }
export function cancelOrder(u,orderId){ const o=trackOrder(u,orderId); if(!['PLACED','ACCEPTED'].includes(o.status))throw Object.assign(new Error('This order can no longer be cancelled.'),{status:409}); o.status='CANCELLED';o.history.push({status:o.status,at:new Date().toISOString()});return o; }
export function advanceOrders(){const states=['PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED'];for(const o of db.orders.values()){if(o.status==='CANCELLED'||o.status==='DELIVERED')continue;const n=states.indexOf(o.status)+1;o.status=states[n];o.history.push({status:o.status,at:new Date().toISOString()});}}
export function dataCounts(){return {restaurants:restaurants.length,dishes:dishes.length};}
export { restaurants, dishes };
