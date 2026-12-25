const $=s=>document.querySelector(s);
const invite=location.hash.slice(1);
let token=localStorage.getItem('twiggy_token'), menu=[],limit=12,busy=false;
async function request(path,body){
  const response=await fetch('/api/'+path,{method:body?'POST':'GET',
    headers:{'content-type':'application/json',authorization:'Bearer '+token},
    body:JSON.stringify(body)});
  const data=await response.json();
  if(!response.ok)throw Object.assign(Error(data.error),{status:response.status});
  return data;
}
function showMenu(){
  const term=$('#findDish').value.trim().toLowerCase();
  const matches=menu.filter(d=>(d.name+' '+d.restaurant).toLowerCase().includes(term));
  const list=$('#groupMenu');
  list.replaceChildren();
  if(!matches.length)list.textContent='No matching dishes in the remaining budget.';
  for(const d of matches.slice(0,limit)){
    const row=document.createElement('article'),title=document.createElement('strong');
    title.textContent=d.name+' · ₹'+d.price;
    const details=document.createElement('small');
    details.textContent=d.restaurant+' · ★ '+d.rating+' · '+d.diet+
      (d.allergens.length?' · Contains '+d.allergens.join(', '):'');
    const plus=document.createElement('button');
    plus.className='accent';
    plus.textContent='+ Add';
    plus.setAttribute('aria-label','Add '+d.name+' from '+d.restaurant);
    plus.onclick=()=>refresh(d);
    row.append(title,details,plus);
    list.append(row);
  }
  $('#more').hidden=matches.length<=limit;
}
async function refresh(dish){
  if(busy)return;
  busy=true;
  $('#groupMenu').inert=true;
  try{
    const data=await request(dish?'group/add':'group/view',{invite,dish_id:dish?.id});
    $('#shared').hidden=false;
    $('#groupInfo').textContent=data.city+' · Group closes at '+new Date(data.expires).toLocaleTimeString('en-IN',
      {hour:'numeric',minute:'2-digit',timeZone:'Asia/Kolkata'})+' IST';
    $('#groupTotal').textContent='Shared cart · ₹'+data.total+' · ₹'+data.remaining+' left';
    $('#groupItems').textContent=data.items.map(i=>i.quantity+' × '+i.name).join(' · ')||'Be the first to add a dish.';
    if(dish)$('#notice').textContent=dish.name+' added to the shared cart.';
    menu=data.menu;
    showMenu();
  }catch(e){
    if(e.status===409)$('#notice').textContent=e.message;
    else{$('#groupInfo').textContent=e.message;$('#shared').hidden=true;}
  }finally{busy=false;$('#groupMenu').inert=false;}
}
async function initializeGroup(){
  if(!/^[A-Za-z0-9_-]{32}$/.test(invite))throw Error('Open the complete invitation link from your host.');
  let me;
  if(token)try{me=await request('me');}catch(e){if(e.status!==401)throw e;}
  if(me?.user.signedIn){
    $('#member').textContent='Using your saved diet and allergies alongside the host’s preferences.';
  }else{
    $('#guestPrefs').hidden=false;
    $('#member').textContent='Choose your preferences before adding. These apply only to your dishes.';
    $('#diet').value=me?.user.profile.diet||'veg';
    $('#avoid').value=me?.user.profile.allergens.join(', ')||'';
    const apply=async()=>{
      const allergens=$('#avoid').value.split(',').map(x=>x.trim()).filter(Boolean);
      token=(await request('auth/guest',{diet:$('#diet').value,allergens})).token;
    };
    await apply();
    $('#guestPrefs').oninput=()=>{$('#groupMenu').hidden=true;$('#notice').textContent='Apply your preferences to refresh the menu.'};
    $('#guestPrefs').onsubmit=async e=>{
      e.preventDefault();
      if(busy)return;
      try{await apply();await refresh();$('#notice').textContent='';$('#groupMenu').hidden=false;}
      catch(error){$('#notice').textContent=error.message;}
    };
  }
  await refresh();
  setInterval(()=>{if(!document.hidden&&!$('#shared').hidden)refresh()},10000);
}
$('#more').onclick=()=>{limit+=12;showMenu()};
$('#findDish').oninput=()=>{limit=12;showMenu()};
initializeGroup().catch(e=>$('#groupInfo').textContent=e.message);
