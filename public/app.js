const $=s=>document.querySelector(s);let token=localStorage.getItem('twiggy_token');let profile=JSON.parse(localStorage.getItem('twiggy_profile')||'{"diet":"veg","allergens":[],"city":"Bengaluru","budget":500}');let pending=false;
function auth(){return {authorization:`Bearer ${token}`,'content-type':'application/json'}}
async function createDemo(){const r=await fetch('/api/auth/guest',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(profile)});const x=await r.json();token=x.token;localStorage.setItem('twiggy_token',token);}
function toast(s){const e=$('#toast');e.textContent=s;e.classList.add('show');setTimeout(()=>e.classList.remove('show'),2400)}
const chatScroll=$('#chatScroll');
const splitView=window.matchMedia('(min-width: 701px)');
let followReplies=true;
chatScroll.addEventListener('scroll',()=>{
  followReplies=chatScroll.scrollHeight-chatScroll.scrollTop-chatScroll.clientHeight<48;
},{passive:true});
function revealReply(element){
  if(!splitView.matches){
    element.scrollIntoView({block:'nearest'});
    return;
  }
  if(followReplies)chatScroll.scrollTop=chatScroll.scrollHeight;
}
// Keep streaming text in view unless the user scrolled up to read earlier messages.
const replyResize=new ResizeObserver(()=>{
  if(splitView.matches && followReplies && $('#messages').childElementCount)chatScroll.scrollTop=chatScroll.scrollHeight;
});
replyResize.observe($('#messages'));
replyResize.observe($('#cuisinePicker'));
function addMessage(text,who='genie'){const d=document.createElement('div');d.className=`bubble ${who}`;d.textContent=text;if(who==='genie'&&pending){const h=document.createElement('div');h.className='confirmhint';h.textContent='Say “yes” to place this order.';d.append(h)}$('#messages').append(d);revealReply(d);return d}
function trace(call){const e=document.createElement('div');e.className='trace-entry';const n=document.createElement('strong');n.textContent='↳ '+call.tool;const p=document.createElement('pre');if(call.error)p.textContent=call.error;else if(call.tool==='search_restaurants')p.textContent=`${Array.isArray(call.output)?call.output.length:0} restaurants checked`;else if(call.tool==='get_menu')p.textContent=`${call.output?.dishes?.length||0} safe dishes returned`;else if(call.tool==='add_to_cart')p.textContent=`Cart total ₹${call.output?.total??'—'}`;else if(call.tool==='preview_order')p.textContent=`Preview ready · ₹${call.output?.total??'—'}`;else if(call.tool==='place_order')p.textContent=`Order ${call.output?.id||''} placed`;else p.textContent=JSON.stringify(call.input);e.append(n,p);$('#trace').prepend(e);$('#trace .trace-empty')?.remove()}
function updateProfileChip(){const label={veg:'Veg',jain:'Jain',eggetarian:'Eggetarian',nonveg:'Non-veg'}[profile.diet]||'Veg';$('#profileCity').textContent=profile.city||'Bengaluru';$('#profileDiet').textContent=label}
async function updateQuantity(dishId,quantity){pending=false;const r=await fetch(`/api/cart/items/${dishId}`,{method:'PATCH',headers:auth(),body:JSON.stringify({quantity})});const data=await r.json();if(!r.ok){toast(data.error||'Could not update cart');return}await loadCart(data)}
let cuisineRequest;
async function refreshCuisines(cartTotal){
  cuisineRequest?.abort();
  if(needsSetup)return;
  const request=new AbortController();
  cuisineRequest=request;
  const picker=$('#cuisinePicker'),list=$('#cuisineList');
  const remaining=profile.budget-cartTotal;
  $('#editBudget').textContent='₹'+Math.max(0,remaining)+(cartTotal?' left':' budget')+' · Edit';
  list.replaceChildren();
  picker.hidden=false;
  if(remaining<=0){
    list.textContent='Your cart has reached your budget. Edit your cart or budget to browse more.';
    return;
  }
  list.textContent='Finding cuisines near you…';
  try{
    const params=new URLSearchParams({max_price:remaining,limit:120});
    const response=await fetch('/api/restaurants?'+params,{headers:auth(),signal:request.signal});
    if(!response.ok)throw Error();
    const restaurants=await response.json();
    if(request.signal.aborted)return;
    const cuisines=[...new Set(restaurants.map(r=>r.cuisine))].sort();
    list.replaceChildren();
    if(!cuisines.length)list.textContent='No open restaurants match your preferences and remaining budget.';
    for(const cuisine of cuisines){
      const button=document.createElement('button');
      button.type='button';
      button.textContent=cuisine;
      button.onclick=()=>sendText('Show me '+cuisine);
      list.append(button);
    }
  }catch{
    if(!request.signal.aborted){
      const retry=document.createElement('button');
      retry.type='button';
      retry.textContent='Retry loading cuisines';
      retry.onclick=()=>refreshCuisines(cartTotal);
      list.replaceChildren(retry);
    }
  }
}
async function loadCart(cart){if(!cart){try{const r=await fetch('/api/cart',{headers:auth()});if(r.ok)cart=await r.json()}catch{}}if(!cart)return;refreshCuisines(cart.total);const body=$('#cartBody');body.innerHTML='';$('#itemCount').textContent=cart.items.reduce((n,i)=>n+i.quantity,0);$('#subtotal').textContent=`₹${cart.total}`;$('#checkout').disabled=!cart.items.length;$('#checkout span').textContent=!signedIn?'Sign in to order':pending?'Place order':'Review order';
  $('.secure').textContent=signedIn?'You’ll confirm before placing your order.':'You can bring your cart after signing in.';
  guestCartTotal=signedIn?0:cart.total;
  document.dispatchEvent(new CustomEvent('cartloaded',{detail:cart}));
  $('#returnAction').hidden=!!cart.items.length||!signedIn||needsSetup||!$('#returnAction').textContent;
  for(const i of cart.items){const row=document.createElement('div');row.className='cart-item';const icon=document.createElement('div');icon.className='dishmark';icon.textContent=i.veg_type==='veg'?'🥬':i.veg_type==='egg'?'🥚':'🍗';const content=document.createElement('div');content.className='item-content';const info=document.createElement('div');info.className='dishinfo';const b=document.createElement('b');b.textContent=i.dish_name;const meta=document.createElement('div');meta.className='dishmeta';meta.textContent=`${i.restaurant_name} · ~${i.delivery_eta_minutes} min`;info.append(b,meta);const bottom=document.createElement('div');bottom.className='item-bottom';const controls=document.createElement('div');controls.className='qty-control';const minus=document.createElement('button');minus.type='button';minus.textContent='−';minus.setAttribute('aria-label',`Remove one ${i.dish_name}`);if(i.quantity===1)minus.title='Remove item';minus.addEventListener('click',()=>updateQuantity(i.dish_id,i.quantity-1));const qty=document.createElement('span');qty.textContent=i.quantity;const plus=document.createElement('button');plus.type='button';plus.textContent='+';plus.setAttribute('aria-label',`Add one ${i.dish_name}`);plus.addEventListener('click',()=>updateQuantity(i.dish_id,i.quantity+1));controls.append(minus,qty,plus);const price=document.createElement('div');price.className='dishprice';price.textContent=`₹${i.price*i.quantity}`;bottom.append(controls,price);content.append(info,bottom);row.append(icon,content);body.append(row)}if(!cart.items.length){body.innerHTML='<div class="empty"><div class="emptyicon">♧</div><b>Your cart is taking a break</b><span>Ask Genie to find your next favourite.</span></div>'}}
async function loadOrders(){const host=$('#orderHistory');if(!host)return;try{const response=await fetch('/api/orders',{headers:auth()});if(!response.ok)throw new Error('Could not load order history');const orders=await response.json();host.innerHTML='';if(!orders.length){host.innerHTML='<div class="history-empty">Your placed orders will show up here.</div>';return}for(const order of orders){const card=document.createElement('article');card.className='history-order';const heading=document.createElement('div');heading.className='history-heading';const id=document.createElement('strong');id.textContent=order.id;const status=document.createElement('span');status.className='history-status';status.dataset.status=order.status;status.textContent=orderStatusNames[order.status]||order.status;heading.append(id,status);const items=document.createElement('div');items.className='history-items';items.textContent=order.items.map(item=>`${item.dish_name} × ${item.quantity}`).join(', ');const footer=document.createElement('div');footer.className='history-footer';const date=document.createElement('span');date.textContent=new Date(order.created_at).toLocaleString();const total=document.createElement('strong');total.textContent=`₹${order.total}`;footer.append(date,total);card.append(heading,items,footer);host.append(card)}}catch{host.innerHTML='<div class="history-empty">Order history is temporarily unavailable.</div>'}}const orderStatusNames={PLACED:'Order placed',ACCEPTED:'Restaurant accepted',PREPARING:'Being prepared',OUT_FOR_DELIVERY:'On the way',DELIVERED:'Delivered',CANCELLED:'Cancelled'};
async function followOrder(order,bubble){const badge=document.createElement('div');badge.className='order-status';const dot=document.createElement('i');const label=document.createElement('span');badge.append(dot,label);bubble.append(badge);const update=value=>{badge.dataset.status=value.status;label.textContent=`${value.id} · ${orderStatusNames[value.status]||value.status}`};update(order);try{const response=await fetch(`/api/orders/${encodeURIComponent(order.id)}/stream`,{headers:auth()});if(!response.ok){label.textContent=`${order.id} · Live tracking unavailable`;return;}const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='';while(true){const {value,done}=await reader.read();if(done)break;buffer+=decoder.decode(value,{stream:true});const frames=buffer.split('\n\n');buffer=frames.pop();for(const frame of frames){if(!/^event: status$/m.test(frame))continue;const raw=frame.match(/^data: (.+)$/m)?.[1];if(!raw)continue;const current=JSON.parse(raw);update(current);loadOrders();if(['DELIVERED','CANCELLED'].includes(current.status)){await reader.cancel();return;}}}}catch{label.textContent=`${order.id} · Status updates paused`;}}
function showChoices(bubble,data){
  const choices=document.createElement('div');
  choices.className='dish-options';
  for(const o of data.options){
    const button=document.createElement('button');
    button.type='button';
    button.className='dish-option';
    const title=document.createElement('strong');
    title.textContent=o.number+'. '+(o.quantity>1?o.quantity+' × ':'')+o.name+' · ₹'+o.price;
    const meta=document.createElement('span');
    meta.textContent=o.restaurant+' · '+o.veg_type+' · ~'+o.eta+' min · Spice '+o.spice_level+'/5';
    const rating=document.createElement('span');
    rating.className='dish-rating';
    rating.textContent='★ '+o.rating.toFixed(1);
    rating.setAttribute('aria-label','Dish rating '+o.rating+' out of 5');
    button.append(title,rating,meta);
    button.addEventListener('click',()=>sendText(String(o.number),data.listId));
    choices.append(button);
  }
  if(data.browse){
    const {page,hasMore,fourPlus,canFilter}=data.browse;
    const controls=document.createElement('div');
    controls.className='browse-actions';
    function action(label,message){
      const button=document.createElement('button');
      button.type='button';
      button.textContent=label;
      button.addEventListener('click',()=>sendText(message,data.listId));
      controls.append(button);
    }
    if(page>0)action('← Previous','Previous options');
    if(fourPlus)action('All ratings','Show all ratings');
    else if(canFilter)action('4★ & up','Show 4+ rated');
    if(hasMore)action('Show more →','Show more');
    if(controls.childElementCount)choices.append(controls);
    if(!hasMore){
      const end=document.createElement('small');
      end.textContent=fourPlus?'End of matches rated 4★ and up.':'No more dishes match these preferences.';
      choices.append(end);
    }
  }
  bubble.append(choices);
  revealReply(choices);
}
function disableChoices(){
  document.querySelectorAll('.dish-options button').forEach(b=>b.disabled=true);
}
async function sendText(text,listId){
  if(needsSetup||!text.trim()||$('#send').disabled)return;
  followReplies=true;
  disableChoices();
  $('#cuisineList').inert=true;
  $('#checkout').disabled=true;
$('#prompt').value='';addMessage(text,'user');$('#send').disabled=true;let bubble=addMessage('','genie'),full='',doneData=null;try{const response=await fetch('/api/chat/stream',{method:'POST',headers:auth(),body:JSON.stringify({text,listId})});if(!response.ok){const e=await response.json();throw new Error(e.error||'Could not reach Genie.')}const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='';while(true){const {value,done}=await reader.read();if(done)break;buffer+=decoder.decode(value,{stream:true});const frames=buffer.split('\n\n');buffer=frames.pop();for(const frame of frames){const event=frame.match(/^event: (.+)$/m)?.[1];const raw=frame.match(/^data: (.+)$/m)?.[1];if(!raw)continue;const data=JSON.parse(raw);if(event==='parser'){
  const entry=document.createElement('div');
  entry.className='trace-entry';
  entry.textContent='Request interpreted by '+data.name;
  $('#trace').prepend(entry);
  $('#trace .trace-empty')?.remove();
}else if(event==='token'){full+=data.text;bubble.textContent=full}else if(event==='tool')trace(data);else if(event==='done'){doneData=data;if(data.profile){profile=data.profile;localStorage.setItem('twiggy_profile',JSON.stringify(profile));updateProfileChip()}pending=!!data.confirmation_id;bubble.textContent=full;if(pending){const h=document.createElement('div');h.className='confirmhint';h.textContent='Say “yes” to place this order.';bubble.append(h)}if(data.order){toast(`Order ${data.order.id} placed`);followOrder(data.order,bubble);loadOrders()}if(data.options?.length)showChoices(bubble,data);
  document.dispatchEvent(new CustomEvent('geniereply',{detail:{text:full,data}}));
  await loadCart(data.cart);
  if(data.needsBudgetConfirm){pending=true;$('#checkout span').textContent='Continue to preview'}
  if(!signedIn&&data.cart.total&&/^(?:yes|haan|preview cart)\b/i.test(text))$('#accountBtn').click();}else if(event==='error')throw new Error(data.message)}}}catch(e){bubble.textContent=e.message;toast(e.message);await loadCart()}finally{$('#cuisineList').inert=false;$('#send').disabled=false;$('#prompt').focus()}}
$('#chatForm').addEventListener('submit',e=>{e.preventDefault();sendText($('#prompt').value)});$('#prompt').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();$('#chatForm').requestSubmit()}});$('#checkout').addEventListener('click',()=>signedIn?sendText(pending?'yes':'preview cart'):$('#accountBtn').click());$('#refreshOrders').addEventListener('click',loadOrders);$('#clearTrace').addEventListener('click',()=>$('#trace').innerHTML='<div class="trace-empty">Tool calls will appear here</div>');$('#clearCart').addEventListener('click',async()=>{const r=await fetch('/api/cart',{headers:auth()});const c=await r.json();for(const i of c.items)await fetch(`/api/cart/items/${i.dish_id}`,{method:'PATCH',headers:auth(),body:JSON.stringify({quantity:0})});pending=false;loadCart({items:[],total:0});});
const dialog=$('#profileDialog');
let needsSetup=false;
function setSetupMode(required){
  needsSetup=required;
  $('#profileSetup').hidden=required===false;
  $('#chatForm').hidden=required;
  $('.fineprint').hidden=required;
  $('.intro').hidden=required;
  if(required){
    $('#cuisinePicker').hidden=true;
    $('#profileCity').textContent='Set up profile';
    $('#profileDiet').textContent='';
  }else updateProfileChip();
}
$('#setupBtn').addEventListener('click',openProfile);

function readProfile(form){
  const fields=new FormData(form);
  return {
    address:fields.get('address').trim(),city:fields.get('city'),diet:fields.get('diet'),
    allergens:fields.get('allergens').split(',').map(x=>x.trim()).filter(Boolean),
    budget:Number(fields.get('budget'))
  };
}
function openProfile(){
  const fields=$('#profileForm').elements;
  fields.city.value=profile.city;
  fields.diet.value=profile.diet;
  fields.allergens.value=(profile.allergens||[]).join(', ');
  fields.address.value=profile.address===profile.city+' delivery address'?'':profile.address||'';
  fields.budget.value=profile.budget||500;
  $('#profileError').textContent='';
  dialog.showModal();
}
$('#editBudget').addEventListener('click',openProfile);
$('#profileSummary').addEventListener('click',openProfile);
$('#profileDialog .dialogclose').addEventListener('click',()=>dialog.close());
$('#profileForm').addEventListener('submit',async e=>{
  e.preventDefault();
  const changes=readProfile(e.currentTarget);
  try{
    const response=await fetch('/api/me',{method:'PATCH',headers:auth(),body:JSON.stringify(changes)});
    const data=await response.json();
    if(!response.ok)throw new Error(data.error||'Could not save preferences');
    profile=data.profile;
    localStorage.setItem('twiggy_profile',JSON.stringify(profile));
    pending=false;
    disableChoices();
    dialog.close();
    setSetupMode(false);
    if(!sessionStorage.getItem('twiggy_transfer'))returnAction.textContent='';
    await loadCart();
    toast('Preferences saved');
  }catch(error){$('#profileError').textContent=error.message}
});
updateProfileChip();
const account=$('#accountDialog');
let signup=false, signedIn=false, guestCartTotal=0;
const returnAction=document.createElement('button');
returnAction.type='button';
returnAction.id='returnAction';
returnAction.hidden=true;
returnAction.className='dish-option';
$('#cuisinePicker').before(returnAction);
function showReturningChoice(user,usual){
  if(!signedIn)return;
  const saved=JSON.parse(sessionStorage.getItem('twiggy_transfer')||'null');
  if(saved?.owner===user.id){
    returnAction.textContent='Bring my guest cart · ₹'+saved.total;
    returnAction.onclick=async()=>{
      returnAction.disabled=true;
      try{
        const r=await fetch('/api/cart/restore',{method:'POST',headers:auth(),body:JSON.stringify({guestToken:saved.token})});
        const cart=await r.json();
        if(!r.ok)throw Error(cart.error);
        sessionStorage.removeItem('twiggy_transfer');
        returnAction.textContent='';
        await loadCart(cart);
        await sendText('preview cart');
      }catch(e){toast(e.message)}
      finally{returnAction.disabled=false}
    };
  }else if(usual){
    returnAction.textContent='Your usual? '+usual.name+' · '+usual.restaurant+' · ₹'+usual.price;
    returnAction.onclick=()=>sendText('My usual from '+usual.restaurant);
  }
}
function authMode(create){
  signup=create;
  $('#authError').textContent='';
  $('#accountTitle').textContent=$('#accountSubmit').textContent=create?'Create account':'Sign in';
  $('#switchMode').textContent=create?'Already registered? Sign in':'Create an account';
  $('#accountPassword').autocomplete=create?'new-password':'current-password';
  $('#accountNote').textContent=create?'You can set your food preferences in the app.':guestCartTotal?'After signing in, you can bring your cart if it fits your saved preferences.':'Sign in to see your orders and favourites.';
}
$('#switchMode').onclick=()=>authMode(!signup);
account.addEventListener('close',()=>$('#accountForm').reset());
$('#closeAccount').onclick=()=>account.close();
const myProfile=$('#myProfile');
$('#myProfile .dialogclose').onclick=()=>myProfile.close();
$('#editProfile').onclick=()=>{
  myProfile.close();
  openProfile();
};
$('#accountBtn').onclick=()=>{
  if(!signedIn){
    authMode(false);
    account.showModal();
    return;
  }
  const details=$('#profileDetails');
  details.replaceChildren();
  if(needsSetup){
    details.textContent='Set your delivery and food preferences to start ordering.';
  }else{
    const rows=[
      ['City',profile.city],
      ['Address',profile.address],
      ['Diet',$('#profileDiet').textContent],
      ['Allergens',profile.allergens.join(', ')||'None listed'],
      ['Default budget','₹'+profile.budget]
    ];
    for(const [label,value] of rows){
      const key=document.createElement('dt');
      const description=document.createElement('dd');
      key.textContent=label;
      description.textContent=value;
      details.append(key,description);
    }
  }
  $('#editProfile').textContent=needsSetup?'Set up my profile':'Edit profile';
  $('#logoutError').textContent='';
  myProfile.showModal();
};
$('#logoutBtn').onclick=async()=>{
  try{
    const r=await fetch('/api/auth/logout',{method:'POST',headers:auth()});
    if(!r.ok&&r.status!==401)throw Error();
    sessionStorage.removeItem('twiggy_transfer');
    localStorage.removeItem('twiggy_token');
    localStorage.removeItem('twiggy_profile');
    location.reload();
  }catch{$('#logoutError').textContent='Could not sign out. Try again.'}
};
$('#accountForm').onsubmit=async event=>{
  event.preventDefault();
  $('#accountSubmit').disabled=true;
  try{
    const r=await fetch(signup?'/api/auth/signup':'/api/auth/login',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({email:$('#accountEmail').value.trim(),password:$('#accountPassword').value})
    });
    const data=await r.json();
    if(!r.ok)throw Error(data.error);
    sessionStorage.removeItem('twiggy_transfer');
    if(guestCartTotal)sessionStorage.setItem('twiggy_transfer',JSON.stringify({token,owner:data.user.id,total:guestCartTotal}));
    localStorage.setItem('twiggy_token',data.token);
    localStorage.setItem('twiggy_profile',JSON.stringify(data.user.profile));
    location.reload();
  }catch(e){$('#authError').textContent=e.message}
  finally{$('#accountSubmit').disabled=false}
};
async function initialize(){
  $('#send').disabled=$('#accountBtn').disabled=true;
  try{
    if(!token)await createDemo();
    let r=await fetch('/api/me',{headers:auth()});
    if(r.status===401){
      localStorage.removeItem('twiggy_profile');
      profile={diet:'veg',city:'Bengaluru',budget:500,allergens:[]};
      await createDemo();
      r=await fetch('/api/me',{headers:auth()});
      toast('Session expired. Using a new guest profile.');
    }
    if(!r.ok)throw Error('Could not load profile');
    const {user,usual,meal}=await r.json();
    $('#timePick').textContent='✦ Picks for '+meal;
    $('#timePick').hidden=false;
    profile=user.profile;
    signedIn=user.signedIn;
    showReturningChoice(user,usual);
    if(signedIn){
      const avatar=$('#accountBtn');
      avatar.classList.add('avatar');
      avatar.textContent=user.email?.[0]?.toUpperCase()||'U';
      avatar.title='My profile';
      avatar.setAttribute('aria-label','My profile');
      $('#profileEmail').textContent=user.email||'';
    }
    setSetupMode(user.needsSetup===true);
    await Promise.all([loadCart(),loadOrders()]);
    document.dispatchEvent(new Event('genieready'));
  }catch(e){toast(e.message)}
  finally{$('#send').disabled=$('#accountBtn').disabled=false}
}
document.addEventListener('DOMContentLoaded',initialize);
