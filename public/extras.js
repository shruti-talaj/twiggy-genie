// App controls share the existing chat, cart and authentication state.
$('#timePick').onclick=()=>sendText('Suggest something for now');
let cartSnapshot='',groupTimer,checkingGroup=false;
const snapshot=cart=>JSON.stringify(cart.items.map(item=>[item.dish_id,item.quantity]));
document.addEventListener('cartloaded',e=>{cartSnapshot=snapshot(e.detail)});

function renderInvite(group){
  clearInterval(groupTimer);
  $('#startGroup').hidden=!!group.invite;
  $('#inviteBox').hidden=!group.invite;
  $('#inviteLink').value='';
  if(!group.invite)return;
  $('#inviteLink').value=location.origin+'/group.html#'+group.invite;
  const end=new Date(group.expires).toLocaleTimeString('en-IN',{hour:'numeric',minute:'2-digit',timeZone:'Asia/Kolkata'});
  $('#expiry').textContent='Anyone with this link can see the cart and add dishes until '+end+' IST. Only you can check out.';
  groupTimer=setInterval(()=>{if(!document.hidden)updateGroup('host')},4000);
}
async function updateGroup(action){
  if(!signedIn||needsSetup)return;
  if(checkingGroup){
    if(action==='end')setTimeout(()=>updateGroup('end'),300);
    return;
  }
  checkingGroup=true;
  const before=cartSnapshot;
  try{
    const r=await fetch('/api/group/'+action,{method:action==='host'?'GET':'POST',headers:auth()});
    const group=await r.json();
    if(!r.ok)throw Error(group.error);
    if(!group.invite||action!=='host'||$('#inviteBox').hidden)renderInvite(group);
    if(group.cart&&before===cartSnapshot&&snapshot(group.cart)!==before&&!$('#send').disabled){
      pending=false;
      pauseTips();
      document.querySelectorAll('.confirmhint').forEach(h=>h.remove());
      disableChoices();
      await loadCart(group.cart);
      addMessage('Your group cart changed. Review the updated total before placing your order.');
    }
  }catch(e){
    if(action!=='host')toast(e.message);
  }finally{checkingGroup=false;}
}
document.addEventListener('genieready',()=>updateGroup('host'));
document.addEventListener('geniereply',e=>{
  if(e.detail.data.order||e.detail.data.profile)renderInvite({});
});
$('#startGroup').onclick=()=>signedIn?updateGroup('start'):$('#accountBtn').click();
$('#endGroup').onclick=()=>updateGroup('end');
$('#copyInvite').onclick=async()=>{
  try{await navigator.clipboard.writeText($('#inviteLink').value);toast('Group link copied');}
  catch{$('#inviteLink').select();toast('Select and copy this link');}
};

const voice=document.createElement('div');
voice.className='voice-controls';
voice.innerHTML='<button type="button" id="dictate" aria-pressed="false" title="Dictate a message"><svg width="15" height="17" viewBox="0 0 18 20" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="6" y="1" width="6" height="12" rx="3"/><path d="M3 9a6 6 0 0 0 12 0M9 15v4M5 19h8"/></svg><span>Speak</span></button><select aria-label="Voice language" id="voiceLang"><option value="en-IN">English</option><option value="hi-IN">हिन्दी</option></select><small id="voiceState" role="status"></small>';
$('#prompt').before(voice);
const SpeechInput=window.SpeechRecognition||window.webkitSpeechRecognition;
let listening;
const mic=$('#dictate'),voiceState=$('#voiceState');
const guide=document.createElement('button');
guide.type='button';
guide.textContent='Voice tips';
guide.title='Play short English prompts for choices, review and order placement';
guide.setAttribute('aria-pressed','false');
voiceState.before(guide);
const tips=Object.fromEntries(['options','review','placed'].map(key=>[key,new Audio('/'+key+'.wav')]));
for(const tip of Object.values(tips))tip.preload='none';
function pauseTips(){for(const tip of Object.values(tips))tip.pause();}
guide.onclick=()=>{
  pauseTips();
  const enabled=guide.getAttribute('aria-pressed')!=='true';
  guide.setAttribute('aria-pressed',String(enabled));
  voiceState.textContent=enabled?'English voice tips on.':'';
};
document.addEventListener('geniereply',({detail:{data}})=>{
  pauseTips();
  if(listening||guide.getAttribute('aria-pressed')!=='true')return;
  const tip=data.order?tips.placed:data.confirmation_id?tips.review:data.options?.length?tips.options:null;
  if(!tip)return;
  tip.currentTime=0;
  tip.play().catch(e=>{if(e.name!=='AbortError')voiceState.textContent='Audio unavailable. Follow the chat prompts.'});
});
document.addEventListener('visibilitychange',()=>{if(document.hidden){pauseTips();stopListening();}});
function stopListening(){
  if(listening){listening.abort();listening=null;}
  mic.setAttribute('aria-pressed','false');
  mic.querySelector('span').textContent='Speak';
}
mic.onclick=()=>{
  pauseTips();
  if(listening){stopListening();voiceState.textContent='';return;}
  if(!SpeechInput){voiceState.textContent='Voice input unavailable here. Try Chrome or type below.';return;}
  if($('#send').disabled)return;
  try{
    const input=new SpeechInput();
    listening=input;
    input.lang=$('#voiceLang').value;
    input.interimResults=false;
    input.onresult=event=>{
      if(listening!==input)return;
      const transcript=event.results[0][0].transcript.trim();
      const choice=transcript.toLowerCase().replace(/^(option|number|विकल्प)\s+/,'').replace(/[.!।]+$/,'');
      const words=/^(one|first|ek|एक|पहला)$/.test(choice)?'1':
        /^(two|second|do|दो|दूसरा)$/.test(choice)?'2':
        /^(three|third|teen|तीन|तीसरा)$/.test(choice)?'3':transcript;
      const field=$('#prompt');
      field.value=[field.value.trim(),words].filter(Boolean).join(' ');
      field.focus();
      voiceState.textContent='Review, then send.';
    };
    input.onerror=e=>{
      if(listening===input)voiceState.textContent=e.error==='not-allowed'?'Allow microphone access to dictate.':'Could not hear you. Try again or type.';
    };
    input.onend=()=>{
      if(listening!==input)return;
      listening=null;
      mic.setAttribute('aria-pressed','false');
      mic.querySelector('span').textContent='Speak';
      if(voiceState.textContent==='Listening…')voiceState.textContent='';
    };
    input.start();
    mic.setAttribute('aria-pressed','true');
    mic.querySelector('span').textContent='Stop';
    voiceState.textContent='Listening…';
  }catch{stopListening();voiceState.textContent='Voice input unavailable. Type below.'}
};
$('#chatForm').addEventListener('submit',()=>{stopListening();voiceState.textContent=''},true);
window.addEventListener('pagehide',stopListening);
