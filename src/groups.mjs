import {randomBytes} from 'node:crypto';
import {db,dishes,restaurants,isDishAllowed,needsSetup,viewCart} from './commerce.mjs';
import {runTool} from './tools.mjs';
import {resetChat} from './agent.mjs';

// The invitation authorizes additions only. It is never a login or MCP token.
const invites=new Map();
const venues=new Map(restaurants.map(r=>[r.id,r]));
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};

function active(group){
  return group.expires>Date.now()&&group.cart===db.carts.get(group.host.id)
    &&group.profile===group.host.profile;
}
export function expireGroups(){
  for(const [key,group] of invites)if(!active(group))invites.delete(key);
}
export function endGroup(host){
  for(const [key,group] of invites)if(group.host===host)invites.delete(key);
}
export function hostGroup(host,action){
  if(host.kind!=='account'||needsSetup(host))fail(403,'Sign in and complete your profile to host.');
  expireGroups();
  if(action==='end')endGroup(host);
  let group=[...invites.values()].find(g=>g.host===host);
  if(action==='start'&&!group){
    const key=randomBytes(24).toString('base64url');
    group={key,host,cart:db.carts.get(host.id),profile:host.profile,expires:Date.now()+30*60_000};
    invites.set(key,group);
  }
  return group?{invite:group.key,expires:group.expires,cart:viewCart(host)}:{invite:null};
}

export function sharedCart(member,{invite,dish_id},add){
  const group=invites.get(invite);
  if(!group||!active(group))fail(410,'This group link has expired or been closed.');
  if(needsSetup(member))fail(403,'Finish your profile in Twiggy first.');
  const {host}=group;
  const {city,budget}=host.profile;
  const eligible=(d,remaining)=>{
    const venue=venues.get(d.restaurant_id);
    return venue.city===city&&venue.is_open&&d.price<=remaining&&isDishAllowed(d,host)&&isDishAllowed(d,member);
  };
  if(add){
    const dish=dishes.find(d=>d.id===dish_id);
    if(!dish||!eligible(dish,budget-viewCart(host).total))
      fail(409,'This dish no longer fits the group budget or food preferences.');
    runTool(host,'add_to_cart',{dish_id,quantity:1});
    resetChat(host);
  }
  const cart=viewCart(host);
  const menu=dishes.filter(d=>eligible(d,budget-cart.total))
    .sort((a,b)=>b.rating-a.rating||a.price-b.price)
    .map(d=>({id:d.id,name:d.name,price:d.price,rating:d.rating,diet:d.veg_type,
      restaurant:venues.get(d.restaurant_id).name,allergens:d.allergens}));
  return {city,expires:group.expires,menu,total:cart.total,remaining:Math.max(0,budget-cart.total),
    items:cart.items.map(i=>({name:i.dish_name,quantity:i.quantity,price:i.price}))};
}
