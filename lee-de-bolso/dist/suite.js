'use strict';
const Z='America/Sao_Paulo';
const googleCalendar='https://calendar.google.com/';
const PAGES={agenda:'Agenda',financas:'Finanças',integracoes:'Integrações',config:'Ajustes',assistente:'Conversar',reuniao:'Reuniões'};
const CAT=['Geral','Mercado','Moradia','Transporte','Saúde','Educação','Assinaturas','Trabalho','Lazer'];
const FT={saida:'Despesa',entrada:'Receita',reembolso:'Reembolso a receber',adiantamento:'Adiantamento reembolsável'};
const FS={pendente:'Pendente',realizado:'Realizado'};
let suite={theme:'claro',mode:'direto',features:{google:true,gmail:true,notion:true},ledger:[],balance:null,events:[],imported:'',notes:[],budgets:{},meetings:[]};
let smonth=dateKey().slice(0,7), agendaDate=dateKey(), finDraft=null, recentUndo=null, transcript=[];
const validDate=(s)=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&!isNaN(new Date(s+'T12:00:00Z'))&&new Date(s+'T12:00:00Z').toISOString().slice(0,10)===s;
const rangeDate=(d,a)=>{let x=new Date(d+'T12:00:00Z');x.setUTCDate(x.getUTCDate()+a);return x.toISOString().slice(0,10)};
const human=d=>validDate(d)?new Intl.DateTimeFormat('pt-BR',{weekday:'short',day:'2-digit',month:'short',timeZone:'UTC'}).format(new Date(d+'T12:00:00Z')):'Sem data';
const BR=n=>n===null?'Não informado':new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(n/100);
const opt=(rows,val)=>Object.entries(rows).map(([k,v])=>'<option value="'+esc(k)+'"'+(k===val?' selected':'')+'>'+esc(v)+'</option>').join('');
const sb=(action,label,style='secondary',attrs='')=>'<button type="button" class="'+style+'" data-suite-action="'+esc(action)+'" '+attrs+'>'+esc(label)+'</button>';
const link=(url,txt)=>'<a href="'+esc(url)+'" target="_blank" rel="noopener noreferrer" class="secondary gmail-link">'+esc(txt)+'</a>';
const uuid=()=>globalThis.crypto?.randomUUID?.()||Date.now()+'-'+Math.random().toString(36).slice(2);
function persistSuite(){return LeeAccount.save()}
function showSetting(){let dark=suite.theme==='escuro'||(suite.theme==='sistema'&&window.matchMedia?.('(prefers-color-scheme: dark)').matches);document.documentElement.dataset.theme=dark?'dark':'light';document.querySelector('meta[name=theme-color]')?.setAttribute('content',dark?'#101a2e':'#ffffff');document.documentElement.style.colorScheme=dark?'dark':'light'}
function getCents(raw,negative=false){
 let s=String(raw).trim().replace(/^R\$\s*/i,'').replace(/\s/g,'');let sign=1;
 if(negative&&s.startsWith('-')){sign=-1;s=s.slice(1)}
 let groups;
 if(/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(s))groups=s.replace(/\./g,'').split(',');
 else if(/^\d+(?:[,.]\d{1,2})?$/.test(s))groups=s.split(/[,.]/);
 else return null;
 const cents=Number(groups[0])*100+Number((groups[1]||'').padEnd(2,'0'));
 return Number.isSafeInteger(cents)&&cents<=10000000000?sign*cents:null;
}
function ledgerTotals(month){
 const xs=suite.ledger.filter(t=>t.when.slice(0,7)===month);
 const pending=xs.filter(t=>t.state==='pendente');
 const total=(list,types)=>list.filter(t=>types.includes(t.type)).reduce((p,e)=>p+e.cents,0);
 const toPay=total(pending,['saida']), toGet=total(pending,['entrada']), refunds=total(pending,['reembolso']), advances=total(pending,['adiantamento']);
 const actual=suite.balance?.cents??null;
 const projection=actual!==null&&month>=suite.balance.date.slice(0,7)?suite.ledger.filter(e=>e.state==='pendente'&&e.when.slice(0,7)<=month).reduce((n,e)=>n+(['saida','adiantamento'].includes(e.type)?-e.cents:e.cents),actual):null;
 return {xs,toPay,toGet,refunds,advances,projection,actual,expenses:total(xs.filter(t=>t.state==='realizado'),['saida'])};
}
function inferFin(raw){
 let m=raw.match(/(?:^|[\s:])(?:R\$\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[,.]\d{1,2})?)(?=$|\s|[.!?])/i);
 const n=norm(raw);
 const type=/\badiantamento\b|\badiantei\b/.test(n)?'adiantamento':/\breembolso|\breembols/.test(n)?'reembolso':/\b(recebi|receber|receita|entrou|salario)\b/.test(n)?'entrada':'saida';
 const state=/\b(paguei|gastei|recebi|entrou|reembolsado|adiantei)\b/.test(n)&&!/\b(a receber|a pagar|vence|pendente)\b/.test(n)?'realizado':'pendente';
 let when=/\bamanha\b/.test(n)?rangeDate(dateKey(),1):dateKey();
 const md=raw.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\b/);
 if(md){const d=(md[3]||dateKey().slice(0,4))+'-'+md[2].padStart(2,'0')+'-'+md[1].padStart(2,'0');if(validDate(d))when=d}
 const group=/mercado|padaria/.test(n)?'Mercado':/aluguel|\bluz\b|agua|internet/.test(n)?'Moradia':/uber|carro|combustivel/.test(n)?'Transporte':/saude|farmacia|medic/.test(n)?'Saúde':/faculdade|curso/.test(n)?'Educação':/spotify|amazon|tim\b/.test(n)?'Assinaturas':/reembols|atac fire/.test(n)?'Trabalho':'Geral';
 return {label:raw.trim().slice(0,160),type,state,cents:m?getCents(m[1]):null,when,category:group};
}
const nextBudgetMonth=()=>rangeDate(dateKey().slice(0,7)+'-01',35).slice(0,7);
function finPage(){
 const x=ledgerTotals(smonth), next=nextBudgetMonth(), planned=suite.budgets[next];
 const cnt=(label,n,tone='')=>'<div class="number '+tone+'"><b>'+esc(BR(n))+'</b>'+esc(label)+'</div>';
 const sorted=x.xs.slice().sort((a,b)=>b.when.localeCompare(a.when)||a.label.localeCompare(b.label));
 return title('Finanças','Acompanhe o saldo, os valores pendentes e o orçamento.')+
 '<section class="panel form"><h2>Saldo informado</h2><form id="suite-balance" class="form"><div class="two"><label>Saldo na conta (R$)<input name="valor" inputmode="decimal" value="'+esc(x.actual===null?'':(x.actual/100).toFixed(2).replace('.',','))+'" placeholder="0,00" required></label><label>Data do saldo<input name="data" type="date" value="'+esc(suite.balance?.date??dateKey())+'" required></label></div><div class="row"><button class="primary">Atualizar saldo</button></div><small>Atualize o saldo manualmente depois de pagar ou receber.</small></form></section>'+
 '<section class="panel section"><div class="row"><h2>Resumo do mês</h2><label class="suite-inline">Mês <input type="month" id="suite-month" value="'+esc(smonth)+'"></label></div>'+
 '<div class="numbers">'+cnt('A pagar',x.toPay,'tone-pay')+cnt('A receber',x.toGet,'tone-done')+cnt('Reembolsos pendentes',x.refunds,'tone-waiting')+(x.advances?cnt('Adiantamentos a pagar',x.advances):'')+cnt('Projeção até o fim do mês',x.projection)+'</div><p class="meta">A projeção considera o saldo e os valores pendentes até o mês selecionado. Despesas pagas no mês: '+esc(BR(x.expenses))+'.</p></section>'+
 '<details class="panel section"><summary>Orçamento do próximo mês</summary><form id="suite-budget" class="form"><label>Limite para '+esc(next.slice(5)+'/'+next.slice(0,4))+' (R$)<input name="valor" inputmode="decimal" required placeholder="0,00" value="'+esc(planned===undefined?'':(planned/100).toFixed(2).replace('.',','))+'"></label><div class="row"><button class="secondary">Salvar orçamento</button></div></form></details>'+
 '<section class="panel form section"><h2>Novo lançamento</h2>'+
 (finDraft?financeForm(finDraft):'<form id="suite-phrase" class="form"><label>Descreva o lançamento<input name="phrase" maxlength="160" placeholder="Ex.: gastei R$ 88,00 no mercado"></label><div class="row"><button class="primary">Revisar lançamento</button>'+sb('manual-fin','Preencher manualmente')+'</div></form>')+
 '</section><section class="panel section"><h2>Lançamentos do mês</h2>'+
 (sorted.length?sorted.map(t=>'<article class="task"><strong>'+esc(t.label)+' · '+esc(BR(t.cents))+'</strong><div class="meta">'+esc(human(t.when))+' · '+esc(FT[t.type])+' · '+esc(FS[t.state])+' · '+esc(t.category)+'</div><div class="row actions">'+sb('edit-fin','Editar','tiny','data-item="'+esc(t.id)+'"')+sb('status-fin',t.state==='pendente'?'Marcar como realizado':'Marcar como pendente','tiny','data-item="'+esc(t.id)+'"')+sb('remove-fin','Excluir','tiny','data-item="'+esc(t.id)+'"')+'</div></article>').join(''):'<p class="empty">Sem lançamentos neste mês.</p>')+
 '<div class="row actions">'+(sorted.length?sb('csv-fin','Exportar CSV do mês'):'')+(recentUndo?sb('undo-fin','Desfazer última alteração'):'')+'</div></section>';
}
function replaceLedgerItem(id,next){
 suite.ledger=suite.ledger.filter(item=>item.id!==id);
 if(next)suite.ledger.push(next);
}
function updateLedger(id,next){
 const before=suite.ledger.find(item=>item.id===id)??null;
 recentUndo={id,before,after:next};
 replaceLedgerItem(id,next);
}
function financeForm(t){return '<form class="form" id="suite-fin-form"><label>Descrição<input name="label" maxlength="160" required value="'+esc(t.label)+'"></label><div class="two"><label>Valor (R$)<input name="valor" required inputmode="decimal" value="'+esc(t.cents===null?'':(t.cents/100).toFixed(2).replace('.',','))+'"></label><label>Data<input type="date" name="when" required value="'+esc(t.when)+'"></label><label>Tipo<select name="type">'+opt(FT,t.type)+'</select></label><label>Situação<select name="state">'+opt(FS,t.state)+'</select></label></div><label>Categoria<select name="category">'+opt(Object.fromEntries(CAT.map(y=>[y,y])),t.category)+'</select></label><div class="row"><button class="primary">Salvar lançamento</button>'+sb('cancel-fin','Cancelar')+'</div></form>'}
function icsText(x){return x.replace(/\\([nN,;\\])/g,(_,v)=>v==='n'||v==='N'?' ':v).trim().slice(0,180)}
function icsTime(raw,tz=''){
 const m=raw.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);if(!m)return null;
 const date=[m[1],m[2],m[3]].join('-');if(!validDate(date))return null;
 if(!m[4])return {date,time:'',all:true};
 if(+m[4]>23||+m[5]>59||+m[6]>59)return null;
 const t=m[4]+':'+m[5];if(!m[7]&&(!tz||tz===Z))return {date,time:t,all:false};
 const initial=new Date(date+'T'+t+':'+m[6]+'Z');
 let d=initial;
 if(!m[7]){try{
  const f=new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'numeric',second:'numeric',hourCycle:'h23'});
  for(let i=0;i<2;i++){const p=Object.fromEntries(f.formatToParts(d).map(q=>[q.type,+q.value]));const rendered=Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second);d=new Date(d.getTime()+initial.getTime()-rendered);}
 }catch{return null}}
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:Z,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(d).map(q=>[q.type,q.value]));
 return {date:[p.year,p.month,p.day].join('-'),time:p.hour+':'+p.minute,all:false};
}
function calendarParse(s){
 if(!/BEGIN:VCALENDAR/i.test(s))throw Error('Arquivo .ics inválido.');
 const arr=[];let event=null, skipped=0;
 for(const line of s.replace(/\r?\n[ \t]/g,'').split(/\r?\n/)){
  if(line==='BEGIN:VEVENT'){event={};continue}
  if(line==='END:VEVENT'){
   if(event&&event.STATUS?.raw!=='CANCELLED'){
    if(event.RRULE){skipped++}
    else if(event.DTSTART){const st=icsTime(event.DTSTART.raw,event.DTSTART.tz);const end=event.DTEND?icsTime(event.DTEND.raw,event.DTEND.tz):null;if(st)arr.push({...st,endDate:end?.date??st.date,ends:end?.time??'',id:(event.UID?.raw??event.SUMMARY?.raw??'calendar').slice(0,250)+'|'+st.date+'|'+st.time,title:icsText(event.SUMMARY?.raw??'Compromisso'),source:icsText(event['X-LEE-SOURCE']?.raw??'Agenda importada')});else skipped++}
   }
   event=null;continue
  }
  if(!event)continue;const j=line.indexOf(':');if(j<0)continue;const [k,...p]=line.slice(0,j).split(';');if(['STATUS','DTSTART','DTEND','UID','SUMMARY','RRULE','X-LEE-SOURCE'].includes(k))event[k]={raw:line.slice(j+1),tz:p.find(x=>x.startsWith('TZID='))?.slice(5).replace(/"/g,'')};
 }
 return {arr,skipped};
}
function agendaRows(d,events=LeeIntegrations.events()){
 return {ts:data.tasks.filter(t=>t.state!=='done'&&t.due===d),ev:events.filter(e=>e.date===d||(e.all&&e.date<d&&e.endDate>d)).sort((a,b)=>a.time.localeCompare(b.time))};
}
function agendaPage(){
 const now=dateKey(), month=agendaDate.slice(0,7), first=month+'-01', start=new Date(first+'T12:00:00Z'), events=LeeIntegrations.events();
 const prefix=(start.getUTCDay()+6)%7, last=new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+1,0)).getUTCDate();
 const headings=['Seg','Ter','Qua','Qui','Sex','Sáb','Dom'].map(d=>'<span class="calendar-weekday">'+d+'</span>').join('');
 const cells=Array.from({length:Math.ceil((prefix+last)/7)*7},(_,i)=>{
  const d=rangeDate(first,i-prefix), {ts,ev}=agendaRows(d,events);
  const label=human(d)+': '+countLabel(ev.length,'compromisso')+' e '+countLabel(ts.length,'tarefa');
  return sb('agenda-day',String(Number(d.slice(8))),'cal-day'+(d.slice(0,7)!==month?' cal-out':''),
   'data-date="'+d+'" aria-label="'+esc(label)+'" aria-pressed="'+(d===agendaDate)+'"'+(d===now?' aria-current="date"':'')).replace('</button>',
    '<span class="cal-marks" aria-hidden="true">'+(ev.length?'<i class="cal-event"></i>':'')+(ts.length?'<i class="cal-task"></i>':'')+'</span></button>');
 }).join('');
 const {ts,ev}=agendaRows(agendaDate,events);
 const late=data.tasks.filter(t=>t.state!=='done'&&t.due&&t.due<now), free=data.tasks.filter(t=>t.state!=='done'&&!t.due);
 const info=ev.map(event=>'<article class="task"><strong>'+esc(event.title)+'</strong><p class="meta">'+
  esc(event.all?'Dia inteiro':event.time+(event.ends?'–'+event.ends:''))+' · '+esc(event.source)+'</p></article>').join('')+
  ts.map(task=>card(task,false)).join('');
 const monthLabel=new Intl.DateTimeFormat('pt-BR',{month:'long',year:'numeric',timeZone:'UTC'}).format(start);
 return title('Agenda','Escolha um dia para ver tarefas e compromissos. Horário de Brasília.')+
  '<section class="panel agenda-panel"><div class="calendar-header"><h2 aria-live="polite">'+esc(monthLabel)+'</h2><div class="row">'+
  sb('back-month','‹','tiny','aria-label="Mês anterior"')+sb('agenda-today','Hoje','tiny')+sb('next-month','›','tiny','aria-label="Próximo mês"')+
  '</div></div><div class="calendar-grid" aria-label="Calendário mensal">'+headings+cells+'</div></section>'+
  '<section class="panel section"><h2>'+esc(agendaDate===now?'Hoje · '+human(agendaDate):human(agendaDate))+'</h2>'+
  (info||'<p class="empty">Nenhuma tarefa ou compromisso neste dia.</p>')+'</section>'+
  (late.length?'<details class="panel section"><summary>Tarefas atrasadas ('+late.length+')</summary>'+late.map(t=>card(t,false)).join('')+'</details>':'')+
  (free.length?'<details class="panel section"><summary>Tarefas sem prazo ('+free.length+')</summary>'+free.map(t=>card(t,false)).join('')+'</details>':'');
}
function calendarImportSettings(){
 return suite.features.google?'<details class="panel section"><summary>Importar arquivo de agenda</summary><div class="row actions"><label class="secondary suite-file">Importar calendário (.ics)'+
 '<input id="suite-ics" type="file" accept=".ics,text/calendar"></label></div>'+
 (suite.imported?'<p class="meta">'+esc(countLabel(suite.events.length,'compromisso')+' na última importação · '+suite.imported)+'</p>':'')+'</details>':'';
}
function settingsPage(){
 return title('Ajustes')+LeeAccount.settings()+
  '<section class="panel form section"><h2>Aparência e conversa</h2><label>Tema<select id="suite-theme">'+
  opt({claro:'Claro',escuro:'Escuro',sistema:'Mesmo tema do aparelho'},suite.theme)+'</select></label>'+
  '<label>Detalhe das respostas do Lee<select id="suite-mode">'+
  opt({direto:'Resumidas',detalhado:'Com mais detalhes'},suite.mode)+'</select></label></section>'+calendarImportSettings();
}
function respond(q){
 const n=norm(q);
 if(/\b(gastei|paguei|recebi|reembolso)\b/.test(n)&&/\d/.test(n)){const p=inferFin(q);if(p.cents!==null){finDraft=p;return {text:'Separei um lançamento de '+BR(p.cents)+'. Revise em Finanças antes de salvar.',go:'financas'}}}
 if(/pag|receb|saldo|gast|financ|reembols/.test(n)){
  const m=/proxim[oa] mes/.test(n)?rangeDate(dateKey().slice(0,7)+'-01',35).slice(0,7):dateKey().slice(0,7);
  const x=ledgerTotals(m);
  return {text:'Mês '+m+'\nA pagar: '+BR(x.toPay)+'\nA receber: '+BR(x.toGet)+'\nReembolsos: '+BR(x.refunds)+'\nSaldo informado: '+BR(x.actual)+(suite.mode==='detalhado'?'\nProjeção: '+BR(x.projection)+'\nA consulta inclui '+countLabel(x.xs.length,'lançamento')+' deste mês.':'')};
 }
 if(/agenda|compromisso|semana|tarefas.*hoje/.test(n)){
  const d=dateKey(), task=data.tasks.filter(t=>t.state!=='done'&&t.due===d), event=LeeIntegrations.events().filter(e=>e.date===d||(e.all&&e.date<d&&e.endDate>d));
  return {text:'Hoje você tem '+countLabel(task.length,'tarefa')+' e '+countLabel(event.length,'compromisso')+' na agenda.'+(suite.mode==='detalhado'?'\n'+[...task.map(t=>'Tarefa: '+t.title),...event.map(e=>(e.time||'Dia inteiro')+' · '+e.title)].slice(0,10).join('\n')+'\nHorário de Brasília.':'') ,go:'agenda'};
 }
 if(/\bata\b|\breuniao\b/.test(n)&&/gmail|envia|manda|prepara/.test(n)){
  return {text:'Abra Reuniões para preparar a ata. Revise a mensagem e os destinatários antes de enviar.',go:'reuniao'};
 }
 if(/notion|gmail|login|integrac|calendario/.test(n))return {text:'Em Integrações você pode conectar serviços, conferir permissões e atualizar a agenda.',go:'integracoes'};
 let terms=n.match(/[a-z0-9]+/g)||[];let skip=new Set(['que','quais','estao','esta','pendente','pendencias','pendentes','quero','saber','falta','tarefas','tarefa','com','sobre','preciso','qual','das','meu','minhas','para','lista','mostra','me','devo']);terms=terms.filter(s=>s.length>2&&!skip.has(s));
 let tasks=data.tasks.filter(t=>t.state!=='done'&&terms.every(w=>norm(t.title+' '+t.area+' '+t.who).includes(w)));
 if(!tasks.length)return {text:'Nenhuma tarefa corresponde à busca. Tente “pendências” ou “agenda de hoje”.'};
 return {text:tasks.slice(0,suite.mode==='detalhado'?10:4).map(t=>'• '+t.title+(suite.mode==='detalhado'?' | '+(t.due?human(t.due):'sem data')+' | '+stateText[t.state]:'')).join('\n')};
}
function assistantPage(){
 const remote=LeeIntegrations.aiSelected();
 const samples=['Agenda de hoje','Quanto falta pagar?','Pendências'].map(q=>sb('sample-chat',q,'tiny','data-query="'+esc(q)+'"')).join('');
 const localHistory=transcript.map(m=>'<div class="suite-bubble"><strong>'+esc(m.who)+'</strong><p>'+esc(m.text)+'</p>'+(m.go?sb('go','Abrir '+PAGES[m.go],'tiny','data-page="'+m.go+'"'):'')+'</div>').join('');
 return title('Conversar')+
 '<section class="panel form">'+LeeIntegrations.chatMode()+
 (remote?LeeIntegrations.chatView():'<div class="row">'+samples+'</div><div aria-live="polite">'+localHistory+'</div>')+
 '<form id="suite-chat" class="form"><label>Sua mensagem<input name="message" maxlength="'+(remote?1500:280)+'" required placeholder="Ex.: quanto falta receber?"></label><div class="row"><button class="primary" '+(remote&&LeeIntegrations.asking()?'disabled':'')+'>Perguntar</button>'+voiceButton('Falar pergunta')+'</div></form></section>';
}
function suiteView(key){return ({agenda:agendaPage,financas:finPage,integracoes:LeeIntegrations.page,config:settingsPage,assistente:assistantPage})[key]?.()??''}
function suiteRender(focus=false){render(focus)}
function askSuite(q){transcript.push({who:'Você',text:q});const a=respond(q);transcript.push({who:'Lee',...a});transcript=transcript.slice(-14);suiteRender();screen.querySelector('#suite-chat input')?.focus()}
function dlSuite(data,name,type){const u=URL.createObjectURL(new Blob([data],{type}));const a=document.createElement('a');a.href=u;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),1200)}
function csvSafe(s){s=String(s);if(/^[\s]*[=+\-@]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'}
document.addEventListener('change',async e=>{
 const el=e.target;if(el.id==='suite-theme'){suite.theme=el.value;persistSuite();showSetting();return}
 if(el.id==='suite-mode'){suite.mode=el.value;persistSuite();return}
 if(el.dataset.feature&&Object.hasOwn(suite.features,el.dataset.feature)){suite.features[el.dataset.feature]=el.checked;persistSuite();return}
 if(el.id==='suite-month'&&/^\d{4}-\d{2}$/.test(el.value)){smonth=el.value;suiteRender();return}
 if(el.id==='suite-ics'){
  const file=el.files?.[0], account=LeeAccount.account();
  el.value='';
  if(!file||!account)return;
  if(file.size>3000000)return toast('Escolha um calendário de até 3 MB.');
  try{
   const text=await file.text();
   if(LeeAccount.account()!==account)return;
   const result=calendarParse(text);
   if(!result.arr.length)return toast('O arquivo não contém compromissos que possam ser importados. Seu calendário foi mantido.');
   const events=new Map(result.arr.slice(0,3000).map(event=>[event.id,event]));
   if(suite.events.length&&!confirm('Substituir os compromissos importados pelo conteúdo deste arquivo?'))return;
   suite.events=[...events.values()];
   suite.imported=new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:Z}).format(new Date());
   if(persistSuite())toast(countLabel(events.size,'compromisso importado','compromissos importados')+'.'+
    (result.skipped?' '+countLabel(result.skipped,'evento não pôde ser importado','eventos não puderam ser importados')+'.':''));
   suiteRender();
  }catch(error){toast(error.message||'Não foi possível importar.')}
 }
});
document.addEventListener('submit',e=>{
 const id=e.target.id;if(!id?.startsWith('suite-'))return;e.preventDefault();const f=new FormData(e.target);
 if(id==='suite-chat'){const q=String(f.get('message')??'').trim();if(q){if(LeeIntegrations.aiSelected())void LeeIntegrations.ask(q);else askSuite(q)}return}
 if(id==='suite-balance'){const cents=getCents(f.get('valor'),true),date=f.get('data');if(cents===null||!validDate(date)||date>dateKey())return toast('Informe um valor válido e uma data até hoje.');suite.balance={cents,date};if(persistSuite())toast('Saldo atualizado.');suiteRender();return}
 if(id==='suite-budget'){
  const cents=getCents(f.get('valor'));if(cents===null)return toast('Informe um valor válido para o orçamento.');
  suite.budgets[nextBudgetMonth()]=cents;if(persistSuite())toast('Orçamento registrado.');suiteRender();return;
 }
 if(id==='suite-phrase'){const q=String(f.get('phrase')??'').trim();if(!q)return toast('Descreva o lançamento ou preencha os campos.');finDraft=inferFin(q);suiteRender();return}
 if(id==='suite-fin-form'){
  const label=String(f.get('label')??'').trim(),cents=getCents(f.get('valor')),when=f.get('when'),type=f.get('type'),state=f.get('state'),category=f.get('category');
  if(!label||!cents||!validDate(when)||!Object.hasOwn(FT,type)||!Object.hasOwn(FS,state)||!CAT.includes(category))return toast('Confira a descrição, a data e o valor do lançamento.');
  if(finDraft?.id){
   const current=suite.ledger.find(item=>item.id===finDraft.id);
   if(!current||!Object.keys(finDraft).every(key=>finDraft[key]===current[key])){
    return toast('Este lançamento mudou em outro aparelho. Abra-o de novo para editar.');
   }
  }
  const item={id:finDraft?.id??uuid(),label,cents,when,type,state,category};updateLedger(item.id,item);smonth=when.slice(0,7);finDraft=null;if(persistSuite())toast('Lançamento registrado.');suiteRender();
 }
});
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-suite-action]');if(!b)return;const a=b.dataset.suiteAction;
 if(a==='go'&&Object.hasOwn(PAGES,b.dataset.page)){view=b.dataset.page;suiteRender(true);return}
 if(a==='sample-chat'){askSuite(b.dataset.query);return}
 if(a==='agenda-today')agendaDate=dateKey();
 if(a==='agenda-day'&&validDate(b.dataset.date))agendaDate=b.dataset.date;
 if(a==='back-month'||a==='next-month'){const d=new Date(agendaDate.slice(0,7)+'-01T12:00:00Z');d.setUTCMonth(d.getUTCMonth()+(a==='back-month'?-1:1));agendaDate=d.toISOString().slice(0,10)}
 if(a.startsWith('agenda-')||a.endsWith('-month')){
  suiteRender();document.querySelector(a==='agenda-day'?'[data-date="'+agendaDate+'"]':'[data-suite-action="'+a+'"]')?.focus();return;
 }
 if(a==='manual-fin')finDraft={label:'',type:'saida',state:'pendente',when:dateKey(),cents:null,category:'Geral'};
 if(a==='cancel-fin')finDraft=null;
 if(a==='edit-fin')finDraft=suite.ledger.find(x=>x.id===b.dataset.item)??null;
 if(['status-fin','remove-fin'].includes(a)){
  const item=suite.ledger.find(x=>x.id===b.dataset.item);
  if(!item)return;
  if(a==='remove-fin'&&!confirm('Excluir este lançamento?'))return;
  updateLedger(item.id,a==='remove-fin'?null:{...item,state:item.state==='pendente'?'realizado':'pendente'});
  persistSuite();
 }
 if(a==='undo-fin'&&recentUndo){
  const {id,before,after}=recentUndo;
  const current=suite.ledger.find(item=>item.id===id)??null;
  if(JSON.stringify(current)!==JSON.stringify(after))return toast('Esse lançamento já mudou em outro aparelho.');
  replaceLedgerItem(id,before);recentUndo=null;persistSuite();
 }
 if(a==='csv-fin'){const h=['Data','Descrição','Tipo','Situação','Categoria','Valor (R$)'];const rows=ledgerTotals(smonth).xs.map(x=>[x.when,x.label,FT[x.type],FS[x.state],x.category,(x.cents/100).toFixed(2).replace('.',',')]);return dlSuite('\uFEFF'+[h,...rows].map(x=>x.map(csvSafe).join(';')).join('\r\n'),'lee-financas-'+smonth+'.csv','text/csv;charset=utf-8')}
 suiteRender();
});
showSetting();
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change',showSetting);

