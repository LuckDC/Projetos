'use strict';
let pendingTaskImage=null;
function taskImageField() {
 const saved=draft?.imageId;
 return '<label>Foto da tarefa <input id="task-photo" type="file" accept="image/*"></label>'+
  '<p id="task-photo-status" class="meta" role="status">'+(pendingTaskImage?'Foto selecionada. Será salva na sua conta.':saved?'Esta tarefa já tem uma foto. Selecione outra para substituir.':'Opcional. A foto fica privada na sua conta.')+'</p>';
}
screen.addEventListener('change',e=>{
 if(e.target.id!=='task-photo')return;
 const f=e.target.files?.[0];
 if(!f)return;
 const msg=document.getElementById('task-photo-status');
 if(!f.type.startsWith('image/')||f.size>20_000_000){
  e.target.value='';msg.textContent='Escolha uma imagem de até 20 MB.';return;
 }
 pendingTaskImage=f;msg.textContent='Foto selecionada. Será salva na sua conta.';
});
async function encodeTaskPhoto(file){
 const url=URL.createObjectURL(file);
 try{
  const img=new Image();
  await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=reject;img.src=url});
  const scale=Math.min(1,1440/Math.max(img.naturalWidth,img.naturalHeight));
  const c=document.createElement('canvas');c.width=Math.max(1,Math.round(img.naturalWidth*scale));c.height=Math.max(1,Math.round(img.naturalHeight*scale));
  const ctx=c.getContext('2d',{alpha:false});ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(img,0,0,c.width,c.height);
  const raw=c.toDataURL('image/jpeg',0.8).split(',')[1];
  if(raw&&raw.length<=2000000)return raw;
  throw new Error('Não foi possível reduzir a foto.');
 }catch{throw new Error('Não foi possível abrir a foto. Tente outra em JPEG ou PNG.')}
 finally{URL.revokeObjectURL(url)}
}
