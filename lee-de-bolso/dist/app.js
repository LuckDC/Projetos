'use strict';
const areas=['Trabalho','Pessoal','Imóveis'];
const screen=document.getElementById('screen'), notice=document.getElementById('notice');
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const norm=x=>String(x??'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
const brasiliaDate=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'});
function dateKey(offset=0){
 const values=Object.fromEntries(brasiliaDate.formatToParts(new Date()).map(part=>[part.type,part.value]));
 const day=[values.year,values.month,values.day].join('-');
 if(!offset)return day;
 const d=new Date(day+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+offset);return d.toISOString().slice(0,10);
}
const fmt=x=>x?x===dateKey()?'Hoje':x===dateKey(1)?'Amanhã':x.slice(8,10)+'/'+x.slice(5,7):'Sem prazo';
let data={tasks:[],updated:'',cleanPilot:true}, view='hoje', area='Todas', filter='open', capture='', draft=null, query='', answer='', timer;
function toast(t){notice.textContent=t;clearTimeout(timer);timer=setTimeout(()=>{notice.textContent=''},3200)}
function persist(){data.updated=new Date().toISOString();return LeeAccount.save()}
const stateText={open:'Em aberto',waiting:'Aguardando',done:'Concluída'};
const order=(a,b)=>Number(b.urgent)-Number(a.urgent)||(a.due||'9999').localeCompare(b.due||'9999');
const pick=(s)=>data.tasks.filter(t=>t.state===s).sort(order);
const title=(heading,description='')=>'<h1 tabindex="-1">'+esc(heading)+'</h1>'+
 (description?'<p class="sub">'+esc(description)+'</p>':'');
const countLabel=(count,singular,plural=singular+'s')=>count+' '+(count===1?singular:plural);
function card(t,controls=true){return '<article class="task"><strong>'+esc(t.title)+'</strong><div class="meta">'+esc(t.area)+' · '+esc(fmt(t.due))+(t.urgent?' · <span class="urgent">Urgente</span>':'')+(t.who&&t.state==='waiting'?' · '+esc(t.who):'')+'</div>'+(controls?'<div class="row actions">'+(t.state==='done'?btn(t,'reabrir','Reabrir'):btn(t,'feito','Concluir')+btn(t,'adiar','Adiar 1 dia'))+btn(t,'editar','Editar')+(t.imageId?'<a class="tiny gmail-link" href="/api/task-images/'+encodeURIComponent(t.imageId)+'" target="_blank" rel="noopener">Ver foto</a>':'')+'</div>':'')+'</article>'}
function btn(t,a,label){return '<button class="tiny" data-action="'+a+'" data-id="'+esc(t.id)+'">'+label+'</button>'}
function chips(arr,current,name){return arr.map(a=>'<button class="chip" data-'+name+'="'+esc(a)+'" aria-pressed="'+(a===current)+'">'+esc(a)+'</button>').join('')}
function list(arr,empty,ctrl){return arr.length?arr.map(t=>card(t,ctrl)).join(''):'<p class="empty">'+empty+'</p>'}
function today(){
 const open=pick('open'), waiting=pick('waiting'), done=pick('done');
 const urgent=open.filter(task=>task.urgent).length;
 const now=dateKey();
 const time=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format();
 const next=LeeIntegrations.events().filter(event=>event.date>now ||
  (event.all?(event.date===now||event.endDate>now):(event.date===now&&event.time>=time)))
  .sort((first,second)=>first.date.localeCompare(second.date)||first.time.localeCompare(second.time))[0];
 const nextDetails=next?'<article class="task"><strong>'+esc(next.title)+'</strong><p class="meta">'+
  esc(fmt(next.all&&next.date<now?now:next.date))+(next.all?' · Dia inteiro':' às '+esc(next.time))+
  '</p></article>':'<p class="empty">Nenhum compromisso futuro na agenda.</p>';
 return title('Hoje')+
  '<section class="hero"><p><strong>'+countLabel(urgent,'tarefa urgente','tarefas urgentes')+'</strong> e <strong>'+
  countLabel(waiting.length,'retorno pendente','retornos pendentes')+'</strong>.</p><div class="row">'+
  '<button class="primary" data-nav="capturar">Nova tarefa</button><button class="secondary" data-nav="reuniao">Gravar reunião</button></div></section>'+
  '<section class="panel task-overview"><h2>Resumo das tarefas</h2><div class="numbers numbers-task">'+
  [['open','Em aberto',open.length],['waiting','Aguardando',waiting.length],['done','Concluídas',done.length]].map(([state,label,total])=>
   '<div class="number tone-'+state+'"><b>'+total+'</b>'+label+'</div>').join('')+'</div></section>'+
  '<div class="suite-launch"><button class="secondary" data-nav="tarefas">Ver todas as tarefas</button>'+
  '<button class="secondary" data-nav="integracoes">Integrações</button></div>'+
  '<div class="grid"><section class="panel"><h2>Prioridades</h2>'+list(open.slice(0,3),'Suas tarefas em aberto aparecem aqui.')+
  '</section><div class="stack"><section class="panel"><h2>Próximo compromisso</h2>'+nextDetails+
  '<div class="row actions"><button class="secondary" data-nav="agenda">Abrir agenda</button></div></section>'+
  '<section class="panel"><h2>Aguardando retorno</h2>'+list(waiting.slice(0,3),'Nenhum retorno pendente.',false)+'</section></div></div>';
}
function capturePage(){return title(draft?.id?'Editar tarefa':'Nova tarefa',draft?'Revise os dados antes de salvar.':'Digite ou fale. Você pode revisar antes de salvar.')+
'<section class="panel form">'+(!draft?'<form id="quick" class="form"><label>O que precisa ser feito?<textarea id="raw" rows="3" maxlength="220" required placeholder="Revisar a proposta amanhã">'+esc(capture)+'</textarea></label>'+taskImageField()+'<div class="row"><button class="primary">Revisar tarefa</button>'+voiceButton('Falar tarefa')+'<button type="button" class="secondary" id="example">Usar exemplo</button></div></form>':
'<form id="review" class="form"><label>Tarefa<input name="title" maxlength="220" required value="'+esc(draft.title)+'"></label><div class="two"><label>Área<select name="area">'+areas.map(a=>'<option'+(a===draft.area?' selected':'')+'>'+a+'</option>').join('')+'</select></label><label>Prazo<input name="due" type="date" value="'+esc(draft.due)+'"></label></div><div class="two"><label>Status<select name="state">'+Object.entries(stateText).map(([k,v])=>'<option value="'+k+'"'+(k===draft.state?' selected':'')+'>'+v+'</option>').join('')+'</select></label><label>Responsável ou contato<input name="who" maxlength="70" value="'+esc(draft.who)+'" placeholder="Opcional"></label></div><label class="check"><input name="urgent" type="checkbox" '+(draft.urgent?'checked':'')+'> Marcar como urgente</label>'+taskImageField()+'<div class="row"><button class="primary">Salvar tarefa</button><button type="button" class="secondary" id="cancel">Cancelar</button></div></form>')+'</section>'}
function tasks(){const arr=pick(filter).filter(t=>area==='Todas'||t.area===area);return title('Tarefas','Filtre por área e situação.')+'<div class="row">'+chips(['Todas',...areas],area,'area')+'</div><div class="row section">'+Object.entries(stateText).map(([k,v])=>'<button class="chip" data-filter="'+k+'" aria-pressed="'+(filter===k)+'">'+v+' · '+pick(k).filter(t=>area==='Todas'||t.area===area).length+'</button>').join('')+'</div><section class="panel section">'+list(arr,'Nenhuma tarefa com estes filtros.')+'</section>'}
function consult(){return title('Consultar tarefas','Busque por título, área ou responsável.')+'<section class="panel"><form id="ask" class="form"><label>O que você quer encontrar?<input name="query" required maxlength="160" value="'+esc(query)+'" placeholder="O que está pendente para hoje?"></label><div class="row"><button class="primary">Buscar</button><button class="secondary" type="button" id="qExample">Usar exemplo</button></div></form><p id="answer" class="result section" aria-live="polite">'+esc(answer)+'</p></section>'}
function render(focus=false){if(!globalThis.LeeAccount?.active())return;document.querySelectorAll('nav button').forEach(b=>b.setAttribute('aria-current',b.dataset.nav===view?'page':'false'));screen.innerHTML=({hoje:today,capturar:capturePage,tarefas:tasks,consultar:consult,reuniao:()=>meetingPage()}[view]??(()=>suiteView(view)))();LeeAccount.syncStatus();if(focus){window.scrollTo(0,0);screen.querySelector('h1').focus({preventScroll:true})}}
function infer(raw){let n=norm(raw), due=/\bamanha\b/.test(n)?dateKey(1):/\bhoje\b/.test(n)?dateKey():'';const m=raw.match(/\b([0-3]?\d)\/([01]?\d)(?:\/(20\d{2}))?\b/);if(m){const d=new Date(+(m[3]||dateKey().slice(0,4)),+m[2]-1,+m[1]);if(d.getDate()===+m[1]&&d.getMonth()===+m[2]-1)due=[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')}const who=raw.match(/\b(?:com|do|da|de)\s+([A-ZÁÉÍÓÚÂÊÔÃÕÇ][\p{L}'-]+)(?:\s+([A-ZÁÉÍÓÚÂÊÔÃÕÇ][\p{L}'-]+))?/u);const clean=due?raw.replace(/\s+(?:hoje|amanh[ãa]|(?:dia\s+)?\d{1,2}\/\d{1,2}(?:\/20\d{2})?)[.!]?$/i,''):raw;return {title:clean,area:/\b(vistoria|imovel|locataria|inquilina|buzios)\b/.test(n)?'Imóveis':/\b(corrida|treino|academia|mercado|pessoal)\b/.test(n)?'Pessoal':'Trabalho',due,urgent:/\burgente\b/.test(n),state:/^(aguard|esper)/.test(n)?'waiting':'open',who:who?[who[1],who[2]].filter(Boolean).join(' '):''}}
function search(q){let n=norm(q);if(/financeir|saldo|receber este mes|quanto falta/.test(n))return 'Abra Finanças para consultar o saldo e as projeções.';let ignore=new Set('que esta estao ficou falta quero saber qual quais quem onde como para com sobre tarefa tarefas pendente pendentes retorno retornos minhas meus hoje todas todos feito feitos feitas aguardando'.split(' '));let words=n.split(/[^a-z0-9]+/).filter(w=>w.length>2&&!ignore.has(w));let matches=data.tasks.filter(t=>words.every(w=>norm(t.title+' '+t.who+' '+t.area).includes(w)));if(/pendente|em aberto/.test(n))matches=matches.filter(t=>t.state!=='done');if(/\bhoje\b/.test(n))matches=matches.filter(t=>t.due===dateKey());if(/aguardando/.test(n))matches=matches.filter(t=>t.state==='waiting');if(/\bfeit[ao]s?\b/.test(n))matches=matches.filter(t=>t.state==='done');return matches.length?matches.slice(0,8).map(t=>'• '+t.title+' | '+stateText[t.state]+(t.who?' ('+t.who+')':'')+' | '+fmt(t.due)).join('\n')+(matches.length>8?'\nMostrando 8 de '+matches.length+'.':''):'Nenhuma tarefa encontrada.'}
document.addEventListener('click',event=>{
 const button=event.target.closest('button');
 if(!button||!globalThis.LeeAccount?.active())return;
 const {nav,area:nextArea,filter:nextFilter,action,id}=button.dataset;
 if(nav){
  if(view==='reuniao'&&nav!==view&&['recording','paused'].includes(pm.kind)){
   stopMeeting();
   toast('Gravação encerrada. A revisão está em Reuniões.');
  }
  if(nav==='capturar'&&view!=='capturar'){draft=null;capture='';pendingTaskImage=null}
  view=nav;render(true);return;
 }
 if(nextArea){area=nextArea;render();screen.querySelector('[data-area="'+area+'"]')?.focus();return}
 if(nextFilter){filter=nextFilter;render();screen.querySelector('[data-filter="'+filter+'"]')?.focus();return}
 if(button.id==='example'){
  capture='Revisar a proposta amanhã';
  const input=document.getElementById('raw');input.value=capture;input.focus();return;
 }
 if(button.id==='qExample'){
  query='O que está pendente para hoje?';answer=search(query);render();
  const result=document.getElementById('answer');result.tabIndex=-1;result.focus();return;
 }
 if(button.id==='cancel'){view=draft?.id?'tarefas':'capturar';draft=null;pendingTaskImage=null;render(true);return}
 if(!action)return;
 const task=data.tasks.find(item=>item.id===id);
 if(!task)return;
 if(action==='editar'){pendingTaskImage=null;draft={...task,original:{...task}};view='capturar';render(true);return}
 const feedback={feito:'Tarefa concluída.',reabrir:'Tarefa reaberta.',adiar:'Prazo adiado em um dia.'};
 if(!Object.hasOwn(feedback,action))return;
 if(action==='feito')task.state='done';
 if(action==='reabrir')task.state='open';
 if(action==='adiar'){
  const today=dateKey(), base=task.due&&task.due>=today?task.due:today;
  const date=new Date(base+'T12:00:00Z');
  date.setUTCDate(date.getUTCDate()+1);task.due=date.toISOString().slice(0,10);
 }
 if(persist())toast(feedback[action]);
 render();screen.querySelector('h1').focus({preventScroll:true});
});
screen.addEventListener('input',e=>{if(e.target.id==='raw')capture=e.target.value});
screen.addEventListener('submit',async event=>{
 const form=event.target;
 if(!['quick','review','ask'].includes(form.id))return;
 event.preventDefault();
 if(form.id==='quick'){
  capture=document.getElementById('raw').value.trim();
  if(!capture)return toast('Descreva a tarefa para continuar.');
  draft=infer(capture);render();screen.querySelector('[name=title]').focus();return;
 }
 const fields=new FormData(form);
 if(form.id==='ask'){
  query=String(fields.get('query')).trim();
  answer=query?search(query):'Digite o que deseja buscar.';
  document.getElementById('answer').textContent=answer;return;
 }
 const name=String(fields.get('title')).trim();
 if(!name||!draft)return toast('Informe o título da tarefa.');
 if(draft.original){
  const current=data.tasks.find(item=>item.id===draft.id);
  if(!current||!Object.keys(draft.original).every(key=>current[key]===draft.original[key])){
   return toast('Esta tarefa mudou em outro aparelho. Reabra a tarefa antes de editar.');
  }
 }
 if(form.dataset.saving)return;
 const task={
  id:draft.id||uuid(),title:name,area:fields.get('area'),due:fields.get('due'),state:fields.get('state'),
  who:String(fields.get('who')).trim(),urgent:fields.has('urgent'),...(draft.imageId?{imageId:draft.imageId}:{})
 };
 if(pendingTaskImage){
  const owner=LeeAccount.account(), currentDraft=draft;
  form.dataset.saving='true';form.querySelector('button.primary').disabled=true;
  try{
   const jpeg=await encodeTaskPhoto(pendingTaskImage);
   if(LeeAccount.account()!==owner||draft!==currentDraft||!form.isConnected)return;
   const {id}=await LeeAccount.request('/task-images',{method:'POST',body:{jpeg}});
   if(LeeAccount.account()!==owner||draft!==currentDraft||!form.isConnected)return;
   if(draft.original&&JSON.stringify(data.tasks.find(t=>t.id===draft.id))!==JSON.stringify(draft.original))
    return toast('Esta tarefa mudou em outro aparelho. Reabra para editar.');
   task.imageId=id;
  }catch(error){if(LeeAccount.account()===owner&&form.isConnected)toast(error.message);return}
  finally{delete form.dataset.saving;form.querySelector('button.primary').disabled=false}
 }
 data.tasks=data.tasks.filter(item=>item.id!==task.id).concat(task);
 if(persist())toast('Tarefa registrada.');
 draft=null;capture='';pendingTaskImage=null;view='tarefas';filter=task.state;area='Todas';render(true);
});
