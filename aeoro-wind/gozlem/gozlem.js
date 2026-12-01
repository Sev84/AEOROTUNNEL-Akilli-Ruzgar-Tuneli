import {WIDTH,HEIGHT,frameFeatures,VisibilityModel} from './model.js';
const $ = id=>document.getElementById(id);
const names={clear:'İz görünmüyor',visible:'İz görünüyor',uncertain:'Kararsız',untrained:'Kalibrasyon bekleniyor'};
let model=new VisibilityModel(), player=null, objectUrl=null, epoch=0, frame=null, prediction='untrained', timer=null, timeout=null, analysis=true, session=0;
const records=[];
let canvas,ctx;
function clearCanvas(){
  canvas=document.createElement('canvas');canvas.width=WIDTH;canvas.height=HEIGHT;
  ctx=canvas.getContext('2d',{willReadFrequently:true});
}
function hint(s){$('state').textContent=s;}
function modelStatus(){
  $('nFog').textContent=model.samples.visible.length;
  $('nClear').textContent=model.samples.clear.length;
  const label=model.ready()?'Görüntü önerisi · '+names[prediction]:'Model için her sınıftan üç farklı örnek kaydedin.';
  if($('result').textContent!==label) $('result').textContent=label;
  $('clearRef').disabled=$('fogRef').disabled=!frame;
  $('record').disabled=!frame || !model.ready();
}
function disconnect(){
  epoch++;clearInterval(timer);clearTimeout(timeout);timer=null;timeout=null;
  if(player){
    if(player instanceof HTMLVideoElement){
      player.pause();player.srcObject?.getTracks().forEach(t=>t.stop());player.srcObject=null;
    }
    player.onerror=null;player.onloadeddata=null;player.removeAttribute('src');
    if(player instanceof HTMLVideoElement) player.load();
    player.remove();player=null;
  }
  if(objectUrl){URL.revokeObjectURL(objectUrl);objectUrl=null;}
  frame=null;model=new VisibilityModel();prediction='untrained';analysis=true;clearCanvas();
  $('placeholder').hidden=false;$('stop').disabled=true;$('connect').disabled=false;
  $('fog').checked=false;modelStatus();hint('Kaynak bağlı değil.');
}
function configure(){
  disconnect();
  $('addressLine').hidden=!['mjpeg','video'].includes($('mode').value);
  $('fileLine').hidden=$('mode').value!=='file';
}
function readFrame(){
  if(!analysis || !player) return;
  const available=player instanceof HTMLVideoElement?player.readyState>=2:player.naturalWidth>0;
  if(!available)return;
  const fresh=!frame;
  try{
    ctx.drawImage(player,0,0,WIDTH,HEIGHT);
    frame=frameFeatures(ctx.getImageData(0,0,WIDTH,HEIGHT).data);
    clearTimeout(timeout);$('placeholder').hidden=true;
    if(fresh)hint($('mode').value==='file'?'Kayıtlı video açık. Değerlendireceğiniz karede duraklatabilirsiniz.':'Kamera kaynağından görüntü alınıyor.');
    prediction=model.predict(frame);modelStatus();
  }catch(error){
    if (error.name==='SecurityError'){
      analysis=false;frame=null;clearTimeout(timeout);$('placeholder').hidden=true;
      hint('Görüntü yalnızca izlenebilir. Kaynak, tarayıcıda kare okumaya izin vermiyor. Analiz için aynı kaynağın yerel video kaydını seçebilirsiniz.');
      modelStatus();
    }
  }
}
async function connect(){
  const mode=$('mode').value;
  let url='';
  if(['video','mjpeg'].includes(mode)){
    try{
      const addr=new URL($('url').value);
      if(!['http:','https:'].includes(addr.protocol)||addr.username||addr.password)throw Error();
      if(location.protocol==='https:' && addr.protocol==='http:'){hint('Bu HTTPS sayfası için bir HTTPS kaynağı seçin veya paneli yerel bilgisayarda başlatın.');return;}
      url=addr.href;
    }catch{hint('Kartın seri çıktısındaki tarayıcı görüntü adresini girin (HTTP veya HTTPS).');return;}
  }
  if(mode==='file'&&!$('file').files.length){hint('Önce bir video dosyası seçin.');return;}
  disconnect();const token=epoch;session++;$('connect').disabled=true;$('stop').disabled=false;hint('Görüntü bekleniyor…');
  const media=document.createElement(mode==='mjpeg'?'img':'video');player=media;
  if(media instanceof HTMLVideoElement){media.muted=true;media.autoplay=true;media.playsInline=true;media.controls=mode==='file';}
  else {media.alt='Deneyap kamera görüntüsü';}
  let fallback=false;
  const fail=msg=>{if(token===epoch){disconnect();hint(msg);}};
  media.onerror=()=>{
    if(token!==epoch)return;
    if(url&&!fallback){
      fallback=true;media.removeAttribute('crossorigin');media.src=url;return;
    }
    fail('Görüntü açılamadı. Adresin tarayıcıda doğrudan oynatılabildiğini ve yerel ağ bağlantısını kontrol edin.');
  };
  $('screen').append(media);
  try{
    if(mode==='local'){
      if(!navigator.mediaDevices?.getUserMedia)throw Error('localhost veya HTTPS üzerinden açıp kamera izni verin.');
      const stream=await navigator.mediaDevices.getUserMedia({video:true,audio:false});
      if(token!==epoch){stream.getTracks().forEach(t=>t.stop());return;}
      media.srcObject=stream;
    } else if(mode==='file'){
      objectUrl=URL.createObjectURL($('file').files[0]);media.src=objectUrl;
    } else {media.crossOrigin='anonymous';media.src=url;}
    if(token!==epoch)return;
    if(media instanceof HTMLVideoElement)media.play().catch(()=>{});
    timeout=setTimeout(()=>{if(token===epoch&&!frame&&analysis)hint('Henüz kare alınamadı. Kaynağı ve biçimi kontrol edin veya kayıtlı videoyu seçin.');},10000);
    timer=setInterval(readFrame,230);
  }catch(e){fail('Kamera açılamadı. '+(e.name==='NotAllowedError'?'Tarayıcı kamera iznini kontrol edin.':e.message));}
}
function label(k){
  readFrame();if(!frame)return;
  if(model.samples[k].length>=100){hint('Bu oturumda sınıf başına 100 örnek kaydedilebilir.');return;}
  const added=model.add(k,frame);
  hint(added?'Kalibrasyon karesi eklendi. Farklı bir kare veya zaman aralığı seçin.':'Bu kare zaten kalibrasyon kümesinde. Yeni bir kare seçin.');
  prediction=model.predict(frame);modelStatus();
}
function record(){
  readFrame(); if(!frame||!model.ready()) return;
  if(model.recorded(frame)){hint('Bu kare kalibrasyonda kullanıldı. Bağımsız değerlendirme için videoda ilerleyin veya görüntünün değişmesini bekleyin.');return;}
  const t=player instanceof HTMLVideoElement && $('mode').value==='file'?player.currentTime:null;
  records.push([session,new Date().toISOString(),$('mode').value,t===null?'':t.toFixed(2),$('fog').checked?'açık':'kapalı',names[$('human').value],names[prediction],model.samples.clear.length,model.samples.visible.length]);
  $('notes').textContent=records.length+' gözlem kaydı. Son karşılaştırma: insan '+names[$('human').value].toLocaleLowerCase('tr')+', model '+names[prediction].toLocaleLowerCase('tr')+'.';
  $('csv').disabled=false;
}
function download(){
  if(!records.length)return;
  const rows=[['oturum','zaman_utc','kaynak','video_saniye','sis_operator_beyani','insan_etiketi','model_onerisi','referans_iz_yok','referans_iz_var'],...records];
  const data='\uFEFF'+rows.map(row=>row.map(x=>'"'+String(x).replaceAll('"','""')+'"').join(';')).join('\r\n');
  const href=URL.createObjectURL(new Blob([data],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.download='AEORO_WIND_gozlemler.csv';a.href=href;a.click();setTimeout(()=>URL.revokeObjectURL(href),3000);
}
$('mode').onchange=configure;$('connect').onclick=connect;$('stop').onclick=disconnect;
$('clearRef').onclick=()=>label('clear');$('fogRef').onclick=()=>label('visible');$('record').onclick=record;$('csv').onclick=download;
window.addEventListener('pagehide',disconnect);configure();
