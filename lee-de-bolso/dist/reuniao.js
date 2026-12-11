'use strict';
const emptyMeeting=()=>({phase:'ready',kind:'idle',msg:'',title:'',people:'',to:'',text:'',ata:'',start:0,blob:null,url:'',recognizer:null,stream:null,rec:null,parts:[],timer:null,wants:false,partial:'',id:'',candidates:[],review:null,receipt:null,notionResults:[],action:'',elapsedPause:0,pausedAt:0,resumeSpeech:false,dirty:false,meetingDate:'',meetingTime:''});
let pm=emptyMeeting();
const NS='lee-piloto-v1';
const nativeMeeting='https://www.notion.so/';
const gm='https://mail.google.com/';
function pilotKey(){const id=globalThis.LeeAccount?.account()?.id;return id?NS+'-conta-'+id:null}
function pilotRead(){try{const key=pilotKey();return key?JSON.parse(localStorage.getItem(key))||{}:{}}catch{return {}}}
function pilotLog(k,n=1){try{const key=pilotKey();if(!key)return;let p=pilotRead();const d=dateKey();p[d]||={};p[d][k]=(p[d][k]||0)+n;for(const day of Object.keys(p))if(day<dateKey(-13))delete p[day];localStorage.setItem(key,JSON.stringify(p))}catch{}}
const metrics={gravações:'Gravações concluídas',voz:'Transcrições capturadas',atas:'Atas geradas',minutos:'Minutos gravados',falhas:'Interrupções do microfone'};
function pilotSummary(){const p=pilotRead(), days=Object.keys(p).filter(d=>d>=dateKey(-6)).sort();let sum=Object.entries(metrics).map(([k,n])=>n+': '+days.reduce((t,d)=>t+(p[d][k]||0),0));return 'Lee de Bolso · indicadores de uso dos últimos sete dias neste aparelho\nDias com registros: '+days.length+'\n'+sum.join('\n')+'\nO resumo contém apenas contagens de uso.'}
function pButton(k,name,style='secondary',disabled=false){return '<button type="button" class="'+style+'" data-pilot="'+k+'" '+(disabled?'disabled':'')+'>'+name+'</button>'}
function pLink(url,name){return '<a class="secondary gmail-link" href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">'+name+'</a>'}
function pmField(k,label,opts={}){const tag=opts.rows?'textarea':'input';const val=esc(pm[k]);return '<label>'+label+'<'+tag+' data-pm="'+k+'" '+(opts.rows?'rows="'+opts.rows+'" maxlength="'+(k==='ata'?64000:45000)+'"':'maxlength="500" value="'+val+'"')+'>'+(opts.rows?val+'</textarea>':'')+'</label>'}
function meetingPage(){
 const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
 const active=pm.kind==='recording', paused=pm.kind==='paused', busy=pm.kind!=='idle';
 const banner=title('Reuniões','Grave uma reunião ou use suas notas para preparar a ata.');
 const recordActions=pm.phase==='ready'
  ?pButton('start','Gravar reunião','primary',busy)+(active?pButton('pause','Pausar gravação'):paused?pButton('resume','Retomar gravação','primary'):'')+
    pButton('stop','Encerrar reunião','secondary',!(active||paused))
  :pButton('restart','Nova reunião')+pButton('audio','Baixar áudio','secondary',!pm.blob);
 const stamp=pm.start?new Date(pm.start):null;
 const actualDate=pm.meetingDate||(stamp?dateKey(0):'');
 const actualTime=pm.meetingTime||(stamp?new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(stamp):'');
 const form='<section class="panel form section"><h2>Dados da reunião</h2>'+pmField('title','Assunto')+
  '<div class="two"><label>Data da reunião<input type="date" data-pm="meetingDate" value="'+esc(actualDate)+'"></label>'+
  '<label>Hora (Brasília)<input type="time" data-pm="meetingTime" value="'+esc(actualTime)+'"></label></div>'+
  pmField('people','Participantes')+pmField('to','E-mails dos destinatários, separados por vírgula')+
  pmField('text','Transcrição ou notas da reunião',{rows:6})+
  '<small>Revise a transcrição e complete as informações antes de gerar a ata.</small><div class="row">'+
  pButton('ata',pm.ata?'Atualizar ata':'Gerar ata','primary')+pButton('candidates','Sugerir tarefas')+'</div></section>';
 const archive=!busy&&suite.meetings.length?'<section class="panel section"><h2>Reuniões salvas</h2>'+suite.meetings
  .slice().sort((a,b)=>b.savedAt.localeCompare(a.savedAt)).map(m=>'<article class="task"><strong>'+esc(m.title||'Reunião')+
  '</strong><div class="row actions"><button class="tiny" data-pilot="open" data-meeting="'+esc(m.id)+'">Abrir</button>'+
  '<button class="tiny" data-pilot="delete-saved" data-meeting="'+esc(m.id)+'">Excluir</button></div></article>').join('')+'</section>':'';
 return banner+'<section class="panel form"><h2>Gravação</h2><p class="meta">Peça o consentimento dos participantes e mantenha a tela aberta durante a gravação.</p>'+
 (!busy&&pm.phase==='ready'&&SR?'<label class="check"><input data-pm="wants" type="checkbox" '+(pm.wants?'checked':'')+
  '> Ativar transcrição automática</label><small>O navegador pode usar um serviço externo para transcrever a fala.</small>':'')+
 (!SR&&pm.phase==='ready'?'<small>A transcrição automática está indisponível neste navegador. Você pode colar uma transcrição ou digitar suas notas.</small>':'')+
 '<div class="row">'+recordActions+(pm.phase==='ready'&&!busy?pButton('paste','Já tenho a transcrição'):'')+'</div>'+
 '<p id="pilot-mic" class="meta" role="status"'+(pm.msg?'':' hidden')+'>'+esc(pm.msg)+'</p>'+
 (pm.blob?'<audio controls style="width:100%" src="'+esc(pm.url)+'"></audio>':'')+
 ((active||paused)&&pm.wants?'<div><small>Prévia da transcrição</small><p id="pilot-live" class="result">'+esc((pm.text+' '+pm.partial).slice(-550))+'</p><p id="live-candidates" class="result meta">'+esc(taskEvidence(pm.text).map(t=>'• '+t.evidence).join('\n'))+'</p></div>':'')+
 (suite.features.notion?pLink(nativeMeeting,'Abrir Notion'):'')+'</section>'+
 (pm.phase!=='ready'?form+meetingCandidates():'')+
 (pm.ata?'<section class="panel form section"><h2>Ata da reunião</h2>'+pmField('ata','Texto da ata',{rows:10})+
 '<div class="row">'+pButton('copy-ata','Copiar ata')+pButton('file','Baixar ata')+pButton('documento','Baixar documento')+pButton('mail','Abrir rascunho no e-mail')+
 (suite.features.gmail?pLink(gm,'Abrir Gmail'):'')+'</div>'+gmailReview()+'</section>':'')+
 (pm.phase!=='ready'?'<section class="panel section"><h2>Salvar e sincronizar</h2><p class="meta">As informações da reunião ficam na conta por 30 dias. Para guardar o áudio, baixe o arquivo antes de fechar esta aba.</p>'+
 '<div class="row actions">'+pButton('save','Salvar reunião na conta','primary')+pButton('discard','Descartar rascunho')+'</div></section>':'')+
 archive+'<section class="panel section"><h2>Indicadores de uso</h2><p class="meta">Resumo dos últimos sete dias neste aparelho.</p>'+
 '<div class="row actions">'+pButton('summary','Copiar indicadores')+'</div></section>';
}
function redraw(){if(view==='reuniao')render()}
function status(message){
 pm.msg=message;
 const element=document.getElementById('pilot-mic');
 if(element){element.hidden=!message;element.textContent=message}
}
function live(){const el=document.getElementById('pilot-live');if(el)el.textContent=(pm.text+' '+pm.partial).trim().slice(-550)}
function stopTracks(){pm.stream?.getTracks().forEach(t=>t.stop());pm.stream=null;clearInterval(pm.timer);pm.timer=null}
function clearMeeting(){
 const previous=pm;
 stopTracks();
 if(previous.rec){previous.rec.onstop=null;previous.rec.ondataavailable=null;previous.rec.onerror=null;if(['recording','paused'].includes(previous.rec.state))previous.rec.stop()}
 if(previous.recognizer){previous.recognizer.onresult=null;previous.recognizer.onerror=null;previous.recognizer.onend=null;try{previous.recognizer.abort()}catch{}}
 if(previous.url)URL.revokeObjectURL(previous.url);
 pm=emptyMeeting();
}
function setRecognition(){
 const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
 if(!pm.wants||!Speech||pm.recognizer)return;
 const meeting=pm;
 try{
  const recognizer=new Speech();
  meeting.recognizer=recognizer;
  recognizer.lang='pt-BR';recognizer.continuous=true;recognizer.interimResults=true;
  recognizer.onresult=event=>{
   if(pm!==meeting||meeting.recognizer!==recognizer||meeting.ata)return;
   const previous=meeting.text;
   const partial=[];
   for(let index=event.resultIndex;index<event.results.length;index++){
    const result=event.results[index], text=result[0]?.transcript?.trim();
    if(!text)continue;
    if(result.isFinal)meeting.text=[meeting.text,text].filter(Boolean).join('\n').slice(0,45000);
    else partial.push(text);
   }
   meeting.partial=partial.join(' ');
   if(!previous&&meeting.text)pilotLog('voz');
   if(meeting.phase==='review'&&meeting.text!==previous){
    meeting.dirty=true;
    const field=screen.querySelector('[data-pm=text]');
    if(field&&field.value===previous)field.value=meeting.text;
   }
   live();updateLiveCandidates();
  };
  recognizer.onerror=()=>{
   if(pm===meeting&&meeting.recognizer===recognizer&&meeting.kind==='recording'){
    status('A transcrição foi interrompida. A gravação continua.');
   }
  };
  recognizer.onend=()=>{
   if(pm!==meeting||meeting.recognizer!==recognizer)return;
   meeting.recognizer=null;meeting.partial='';live();
   if(meeting.resumeSpeech&&meeting.kind==='recording'){
    meeting.resumeSpeech=false;setRecognition();
   }else if(meeting.kind==='recording'){
    status('A transcrição foi interrompida. Você pode completar as notas ao encerrar.');
   }
  };
  recognizer.start();
 }catch{
  meeting.recognizer=null;
  status('A gravação começou. A transcrição automática está indisponível.');
 }
}
function finish(){
 if(!pm.rec)return;
 stopTracks();pm.rec=null;pm.kind='idle';pm.phase='review';
 pm.partial='';
 if(pm.parts.length){
  const type=pm.parts.find(x=>x.type)?.type||'audio/webm';
  pm.blob=new Blob(pm.parts,{type});
  pm.url=URL.createObjectURL(pm.blob);
  pilotLog('gravações');pilotLog('minutos',Math.round((Date.now()-pm.start-pm.elapsedPause)/60000));
 }
 pm.parts=[];if(pm.text.trim()){pm.dirty=true;extractCandidates()}
 const message=pm.blob?'Gravação encerrada. Revise a transcrição ou complete as notas.':'O áudio ficou indisponível. Você pode preparar a ata a partir das suas notas.';
 status(message);redraw();screen.querySelector('[data-pm=title]')?.focus();
}
async function startMeeting(){
 if(pm.kind!=='idle'||pm.phase!=='ready')return;
 if(!window.isSecureContext||!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){status('A gravação está indisponível aqui. Use uma transcrição ou notas para preparar a ata.');return}
 const pending=pm;
 pm.kind='starting';pm.msg='Aguardando autorização do microfone…';redraw();
 try{
  const stream=await navigator.mediaDevices.getUserMedia({audio:true,video:false});
  if(pm!==pending){stream.getTracks().forEach(track=>track.stop());return}
  pm.stream=stream;
  if(view!=='reuniao'){stopTracks();pm.kind='idle';pm.msg='A gravação foi cancelada ao sair de Reuniões.';return}
  pm.parts=[];pm.rec=new MediaRecorder(pm.stream);
  pm.rec.ondataavailable=event=>{if(pm===pending&&event.data.size)pm.parts.push(event.data)};
  pm.rec.onstop=()=>{if(pm===pending)finish()};
  pm.rec.onerror=()=>{
   if(pm!==pending)return;
   pilotLog('falhas');
   if(['recording','paused'].includes(pm.rec?.state))stopMeeting();
  };
  pm.stream.getTracks().forEach(track=>track.addEventListener('ended',()=>{
   if(pm===pending&&['recording','paused'].includes(pm.kind))stopMeeting();
  }));
  pm.rec.start(1000);pm.kind='recording';pm.start=Date.now();pm.meetingDate=dateKey();
  pm.meetingTime=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(pm.start);pm.msg='Gravando…';redraw();
  pm.timer=setInterval(()=>{
   const wall=Date.now()-pm.start;
   if(wall>=5400000){stopMeeting();return}
   if(pm.kind!=='recording')return;
   const s=Math.floor((wall-pm.elapsedPause)/1000);
   const el=document.getElementById('pilot-mic');
   if(el&&pm.msg==='Gravando…')el.textContent='Gravando · '+String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0');
  },1000);
  setRecognition();
 }catch(e){if(pm!==pending)return;stopTracks();pm.kind='idle';pilotLog('falhas');pm.msg=e?.name==='NotAllowedError'?'Autorize o microfone nas configurações do navegador para gravar.':'Verifique se o microfone está disponível e tente gravar novamente.';redraw()}
}
function stopRecognition(){
 const recognizer=pm.recognizer;
 pm.resumeSpeech=false;
 if(recognizer)try{recognizer.stop()}catch{pm.recognizer=null}
}
function pauseMeeting(){
 if(pm.rec?.state!=='recording')return;
 pm.rec.pause();pm.kind='paused';pm.pausedAt=Date.now();pm.msg='Gravação pausada.';stopRecognition();redraw();
}
function resumeMeeting(){
 if(pm.rec?.state!=='paused')return;
 pm.rec.resume();pm.kind='recording';pm.elapsedPause+=Date.now()-pm.pausedAt;pm.pausedAt=0;
 pm.msg='Gravando…';redraw();
 if(pm.recognizer)pm.resumeSpeech=true;
 else setRecognition();
}
function stopMeeting(){
 if(!['recording','paused'].includes(pm.rec?.state))return;
 if(pm.kind==='paused'){pm.elapsedPause+=Date.now()-pm.pausedAt;pm.pausedAt=0}
 pm.kind='stopping';pm.msg='Preparando a gravação para revisão…';redraw();
 stopRecognition();pm.rec.stop();
}
function transcriptLines(text){return text.trim().split(/\n+|(?<=[.!?])\s+/).map(l=>l.trim().replace(/^[-•]\s*/, '')).filter(Boolean)}
function ataFromText(){
 const lines=transcriptLines(pm.text);
 const decisions=lines.filter(l=>/^(decis[aã]o|decidimos|ficou decidido|foi decidido|aprovamos)\b/i.test(l));
 const steps=lines.filter(l=>/^(tarefa|pr[oó]ximo passo|encaminhamento|ficou combinado)\b/i.test(l));
 const format=list=>list.length?list.map(l=>'• '+l).join('\n'):'Nenhum trecho identificado nas notas.';
 const date=/^\d{4}-\d{2}-\d{2}$/.test(pm.meetingDate)?pm.meetingDate.split('-').reverse().join('/'):'Não informada';
 const time=pm.meetingTime?pm.meetingTime+' (Brasília)':'Não informada';
 return ['ATA DE REUNIÃO','Assunto: '+(pm.title.trim()||'Reunião'),'Data: '+date+' | Hora: '+time,
  'Participantes: '+(pm.people.trim()||'Não informados'),'','1. Pauta e registro',format(lines),
  '','2. Decisões',format(decisions),'','3. Encaminhamentos',format(steps),'','Rascunho para conferência.'].join('\n');
}
function pDownload(url,name){const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove()}
function ataFile(){const u=URL.createObjectURL(new Blob([pm.ata],{type:'text/plain;charset=utf-8'}));pDownload(u,'ata-da-reuniao.txt');setTimeout(()=>URL.revokeObjectURL(u),1500)}
function ataDocument(){
 const lines=pm.ata.split('\n');
 const html='<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Ata de reunião</title><style>@page{size:A4;margin:22mm}body{font:16px/1.6 system-ui;max-width:740px;margin:36px auto;padding:0 20px;color:#182841}h1{font-size:26px;border-bottom:2px solid #2854a1}h2{font-size:18px;break-after:avoid}p{margin:5px 0;overflow-wrap:anywhere}</style><main>'+
 lines.map((line,i)=>!line?'':i===0?'<h1>'+esc(line)+'</h1>':/^[1-3]\. /.test(line)?'<h2>'+esc(line)+'</h2>':'<p>'+esc(line)+'</p>').join('')+'</main></html>';
 const u=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'}));pDownload(u,'ata-da-reuniao.html');setTimeout(()=>URL.revokeObjectURL(u),1500);
}
async function pilotCopy(t,m){try{await navigator.clipboard.writeText(t);toast(m)}catch{toast('A cópia está indisponível neste navegador.')}}
document.addEventListener('input',e=>{
 const k=e.target.dataset.pm;
 if(['title','people','to','text','ata','meetingDate','meetingTime'].includes(k)){
  pm[k]=e.target.value;pm.dirty=true;
  if(k==='title'||k==='people'||k==='to'||k==='ata'||k==='meetingDate'||k==='meetingTime'){
   pm.review=null;
   document.getElementById('gmail-review')?.setAttribute('hidden','');
  }
  if(k==='text'){
   pm.candidates=[];
   document.getElementById('meeting-candidates')?.setAttribute('hidden','');
  }
 }
 if(k==='wants')pm.wants=e.target.checked;
 const candidate=pm.candidates[Number(e.target.dataset.candidate)];
 if(candidate&&e.target.dataset.field){
  const field=e.target.dataset.field;candidate[field]=field==='selected'?e.target.checked:e.target.value;
 }
});
document.addEventListener('click',e=>{
 const button=e.target.closest('[data-pilot]');const k=button?.dataset.pilot;
 if(k==='start')return startMeeting();
 if(k==='stop')return stopMeeting();
 if(k==='pause')return pauseMeeting();
 if(k==='resume')return resumeMeeting();
 if(k==='paste'){pm.phase='review';redraw();screen.querySelector('[data-pm=text]')?.focus()}
 if(k==='restart'){
  if((pm.blob||pm.dirty)&&!confirm('Começar outra reunião e fechar o rascunho e o áudio atuais?'))return;
  clearMeeting();redraw();
 }
 if(k==='audio'&&pm.blob){let type=pm.blob.type;pDownload(pm.url,'lee-reuniao-'+dateKey()+'.'+(/mp4|aac/.test(type)?'m4a':/ogg/.test(type)?'ogg':'webm'))}
 if(k==='ata'){
  if(!pm.text.trim())return toast('Adicione a transcrição ou as notas para gerar a ata.');
  if(pm.ata&&!confirm('Gerar novamente a ata a partir das notas? As edições feitas no texto da ata serão substituídas.'))return;
  if(!pm.ata)pilotLog('atas');pm.ata=ataFromText().slice(0,64000);pm.dirty=true;pm.review=null;extractCandidates();redraw();screen.querySelector('[data-pm=ata]')?.focus();
 }
 if(k==='candidates'){extractCandidates();redraw()}
 if(k==='prepare-gmail')return prepareGmail();
 if(k==='send-gmail')return sendGmail();
 if(k==='publish-notion')return publishNotion();
 if(k==='save')return saveMeeting();
 if(k==='open')return openMeeting(button.dataset.meeting);
 if(k==='delete-saved')return deleteMeeting(button.dataset.meeting);
 if(k==='discard'){if(confirm('Descartar o rascunho e o áudio desta aba?')){clearMeeting();redraw()}return}
 if(k==='copy-ata')return pilotCopy(pm.ata,'Ata copiada.');
 if(k==='file')return ataFile();
 if(k==='documento')return ataDocument();
 if(k==='summary')return pilotCopy(pilotSummary(),'Indicadores copiados.');
 if(k==='mail'){
  const list=pm.to.split(/[;,]/).map(s=>s.trim()).filter(Boolean);
  if(!list.length||list.some(s=>!/^[^\s@,;?&]+@[^\s@,;?&]+\.[^\s@,;?&]+$/.test(s)))return toast('Informe endereços de e-mail válidos para os destinatários.');
  if(!pm.ata.trim())return toast('A ata está vazia.');
  const dest=list.map(s=>encodeURIComponent(s).replace(/%40/g,'@')).join(',');
  const href='mailto:'+dest+'?subject='+encodeURIComponent('Ata: '+(pm.title.trim()||'Reunião'))+'&body='+encodeURIComponent(pm.ata);
  if(href.length>5000){ataFile();toast('A ata foi baixada. Anexe o arquivo à mensagem no seu e-mail.');return}
  location.href=href;
 }
});
window.addEventListener('beforeunload',e=>{if(pm.kind!=='idle'||pm.blob||pm.dirty){e.preventDefault();e.returnValue=''}});
window.addEventListener('pagehide',()=>{if(['recording','paused'].includes(pm.kind))stopMeeting();stopTracks()});


function taskEvidence(text){
 const directive=/^(tarefa|pr[oó]ximo passo|encaminhamento|ficou combinado)\b[:\s-]*/i;
 const candidates=new Map();
 for(const line of transcriptLines(text)){
  if(!directive.test(line))continue;
  const evidence=line.slice(0,1000);
  const key=norm(evidence).replace(/\s+/g,' ');
  if(candidates.has(key))continue;
  candidates.set(key,{evidence,title:(evidence.replace(directive,'')||evidence).slice(0,220),owner:'',due:'',selected:false});
  if(candidates.size===15)break;
 }
 return [...candidates.values()];
}
function extractCandidates(){
 pm.id ||= uuid();pm.candidates=taskEvidence(pm.text);pm.notionResults=[];
}
function updateLiveCandidates(){
 const target=document.getElementById('live-candidates');
 if(target)target.textContent=taskEvidence(pm.text).map(task=>'• '+task.evidence).join('\n');
}
function meetingCandidates(){
 if(!pm.candidates.length)return '';
 const linked=suite.features.notion&&LeeIntegrations.usable('notion')&&LeeIntegrations.integration('notion')?.target;
 const candidateField=(index,entry,field,label,options)=>'<label>'+label+'<input data-candidate="'+index+'" data-field="'+field+'" '+options+
  ' value="'+esc(entry[field])+'"></label>';
 const candidates=pm.candidates.map((entry,index)=>'<article class="task form"><label class="check"><input data-candidate="'+index+
  '" data-field="selected" type="checkbox" '+(entry.selected?'checked':'')+'> Incluir tarefa</label>'+
  '<p class="meta">Trecho da transcrição</p><blockquote class="result">'+esc(entry.evidence)+'</blockquote>'+
  candidateField(index,entry,'title','Tarefa','maxlength="220"')+'<div class="two">'+
  candidateField(index,entry,'owner','Responsável','maxlength="150"')+candidateField(index,entry,'due','Prazo','type="date"')+'</div></article>').join('');
 const results=pm.notionResults.map(item=>'<li>'+esc(item.title)+'. '+esc(item.message||
  ({sent:'Registrada no Notion.',sending:'Publicação em andamento.',unknown:'Confirme o resultado no Notion.'}[item.status]||'Confira no Notion.'))+'</li>').join('');
 return '<section id="meeting-candidates" class="panel section"><h2>Tarefas sugeridas</h2><p class="meta">Revise o trecho, o responsável e o prazo antes de selecionar.</p>'+
  candidates+(linked?'<div class="row actions">'+pButton('publish-notion','Confirmar tarefas no Notion','primary',Boolean(pm.action))+'</div>':
  '<p class="meta section">Conecte o Notion e escolha uma fonte de dados em Integrações.</p>')+
  (results?'<ul role="status" class="meta">'+results+'</ul>':'')+'</section>';
}
function gmailReview(){
 const usable=LeeIntegrations.usable('gmail');
 const state=LeeIntegrations.integration('gmail')?.status;
 const result=pm.receipt?.status;
 const receiptText={sent:'Ata enviada pelo Gmail.',sending:'Envio em andamento. Confira os itens enviados no Gmail.',unknown:'Confira nos itens enviados do Gmail se a ata foi entregue.'};
 if(result)return '<p class="meta" role="status">'+esc(receiptText[result]||'Confira a entrega no Gmail.')+'</p>';
 if(!usable||!suite.features.gmail){
  const messages={paused:'Gmail pausado em Integrações.',reauthorize:'Reconecte o Gmail para preparar o envio.',unconfigured:'O envio pelo Gmail aguarda configuração.'};
  return '<p class="meta">'+esc(messages[state]||'Conecte o Gmail em Integrações para enviar por aqui.')+'</p>';
 }
 const prepared=pm.review;
 return '<div class="row">'+pButton('prepare-gmail','Revisar envio pelo Gmail','secondary',Boolean(pm.action))+'</div>'+
 (prepared?'<div id="gmail-review" class="panel form"><h3>Revise a mensagem</h3><p class="meta">'+
  'De '+esc(prepared.from)+'<br>Para '+esc(prepared.recipients.join(', '))+'<br>'+esc(prepared.subject)+'</p>'+
  '<p class="result">'+esc(prepared.text)+'</p><div class="row">'+
  pButton('send-gmail','Confirmar e enviar pelo Gmail','primary',Boolean(pm.action))+'</div></div>':'');
}
async function meetingAction(name, work){
 if(pm.action)return;
 const current=pm;
 current.action=name;redraw();
 try{await work(current)}
 catch(error){if(pm===current)toast(error.message||'Não foi possível concluir esta operação.')}
 finally{if(pm===current){current.action='';redraw();void LeeIntegrations.refresh()}}
}
function prepareGmail(){
 return meetingAction('prepare',async current=>{
  const draft={meetingId:current.id||=uuid(),title:current.title,to:current.to,text:current.ata};
  const response=await LeeAccount.request('/gmail/drafts',{method:'POST',body:draft});
  if(pm!==current)return;
  if(current.ata!==draft.text||current.title!==draft.title||current.to!==draft.to)return toast('A mensagem mudou. Prepare a revisão novamente.');
  current.review=response.review||null;
  current.receipt=response.receipt||null;
 });
}
function sendGmail(){
 const approved=pm.review;
 if(!approved)return;
 return meetingAction('send',async current=>{
  const response=await LeeAccount.request('/gmail/send',{method:'POST',body:{id:approved.id,approved:true}});
  if(pm===current){current.receipt=response.receipt;current.review=null}
 });
}
function publishNotion(){
 const tasks=pm.candidates.filter(item=>item.selected).map(({title,evidence,owner,due})=>({title,evidence,owner,due}));
 if(!tasks.length)return toast('Selecione as tarefas que quer registrar.');
 return meetingAction('notion',async current=>{
  const body={meetingId:current.id||=uuid(),subject:current.title,tasks,approved:true};
  const response=await LeeAccount.request('/notion/tasks',{method:'POST',body});
  if(pm===current)current.notionResults=response.results;
 });
}
function saveMeeting(){
 if(!pm.text.trim()&&!pm.ata.trim())return toast('Informe notas ou gere uma ata para guardar.');
 pm.id ||= uuid();
 const previous=suite.meetings.find(meeting=>meeting.id===pm.id);
 const {id,title,people,to,text,ata,meetingDate,meetingTime}=pm;
 pm.savedAt=previous?.savedAt||new Date().toISOString();
 suite.meetings=suite.meetings.filter(meeting=>meeting.id!==id).concat({
  id,title,people,to,text,ata,savedAt:pm.savedAt,meetingDate,meetingTime
 });
 pm.dirty=false;if(persistSuite())toast('Reunião registrada.');redraw();
}
function openMeeting(id){
 const saved=suite.meetings.find(meeting=>meeting.id===id);
 if(!saved||pm.kind!=='idle')return;
 if((pm.dirty||pm.blob)&&!confirm('Abrir esta reunião e fechar o rascunho atual?'))return;
 clearMeeting();
 Object.assign(pm,saved,{phase:'review'});
 extractCandidates();
 redraw();
}
function deleteMeeting(id){
 if(!suite.meetings.some(meeting=>meeting.id===id)||!confirm('Excluir esta reunião da conta?'))return;
 suite.meetings=suite.meetings.filter(meeting=>meeting.id!==id);
 if(pm.id===id)clearMeeting();
 persistSuite();redraw();toast('Reunião excluída.');
}
