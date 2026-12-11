'use strict';
let activeDictation;
function voiceButton(label='Falar') {
 return '<button type="button" class="secondary" data-dictate>'+esc(label)+'</button><small class="voice-status" role="status"></small>';
}
document.addEventListener('click',event=>{
 const button=event.target.closest('[data-dictate]');
 if(!button)return;
 const form=button.closest('form'), field=form?.querySelector('#raw,[name=message]');
 const status=form?.querySelector('.voice-status');
 if(!field||!status)return;
 if(activeDictation?.button===button){activeDictation.rec.stop();return;}
 const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
 if(!Speech||!window.isSecureContext){
  status.textContent='Ditado direto indisponível. Use o microfone do teclado ou digite.';field.focus();return;
 }
 try{activeDictation?.rec.abort()}catch{}
 const rec=new Speech(), owner=LeeAccount.account(), label=button.textContent, initial=field.value.trim();
 let resultText='', gotError=false;activeDictation={button,rec};
 rec.lang='pt-BR';rec.interimResults=false;rec.continuous=false;
 status.textContent='O navegador pode usar um serviço externo para converter a fala em texto.';
 button.textContent='Encerrar ditado';button.setAttribute('aria-pressed','true');
 rec.onstart=()=>{if(field.isConnected)status.textContent='Ouvindo… o navegador pode processar sua fala externamente.'};
 rec.onresult=e=>{
  if(LeeAccount.account()!==owner||!field.isConnected)return;
  for(let i=e.resultIndex;i<e.results.length;i++)if(e.results[i].isFinal)resultText+=' '+e.results[i][0].transcript.trim();
  field.value=(initial+resultText).trim().slice(0,field.maxLength);
  field.dispatchEvent(new Event('input',{bubbles:true}));
 };
 rec.onerror=()=>{gotError=true;if(field.isConnected)status.textContent='Não foi possível ouvir. Confira a permissão do microfone ou digite.'};
 const finish=()=>{
  clearTimeout(timeout);
  if(activeDictation?.rec===rec)activeDictation=null;
  button.textContent=label;button.setAttribute('aria-pressed','false');
  if(!gotError&&field.isConnected)status.textContent=resultText?'Revise o texto antes de continuar.':'Nenhuma fala identificada.';
 };
 const timeout=setTimeout(()=>{try{rec.stop()}catch{finish()}},30000);
 rec.onend=finish;
 try{rec.start()}catch{gotError=true;status.textContent='Não foi possível iniciar o microfone.';finish();}
});
document.addEventListener('click',event=>{if(event.target.closest('[data-nav],[data-account=logout]'))try{activeDictation?.rec.abort()}catch{}},true);
document.addEventListener('visibilitychange',()=>{if(document.hidden)try{activeDictation?.rec.abort()}catch{}});
