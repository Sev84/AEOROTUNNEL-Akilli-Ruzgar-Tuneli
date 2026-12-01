import {WIDTH,HEIGHT,frameFeatures,VisibilityModel} from './model.js';
const $ = id=>document.getElementById(id);
const names={clear:'İz görünmüyor',visible:'İz görünüyor',uncertain:'Kararsız',untrained:'Kalibrasyon bekleniyor'};
let model=new VisibilityModel(), player=null, objectUrl=null, epoch=0, frame=null, prediction='untrained', timer=null, timeout=null, analysis=true, session=0;
const records=[];
let frozen=null;
const measureHelp=$('measureState').textContent;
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
  $('clearRef').disabled=$('fogRef').disabled=!frame || Boolean(frozen);
  $('freeze').disabled=!frame || Boolean(frozen);
  $('record').disabled=!frame || Boolean(frozen && frozen.widthPx===null);
}
function disconnect(){
  releaseFrame();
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
  if(!analysis || !player || frozen) return;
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
function releaseFrame(){
  frozen=null;
  $('frozenView').hidden=true;
  $('screen').classList.remove('isFrozen');
  $('cancelMeasure').hidden=true;
  $('fog').disabled=false;
  const surface=$('frozenFrame');
  surface.width=1;surface.height=1;
  $('measureState').textContent=measureHelp;
}
function fitFrozenFrame(){
  if(!frozen)return;
  const view=$('frozenView'),surface=$('frozenFrame');
  const scale=Math.min(view.clientWidth/surface.width,view.clientHeight/surface.height);
  surface.style.width=surface.width*scale+'px';
  surface.style.height=surface.height*scale+'px';
}
function showFrozenFrame(){
  const surface=$('frozenFrame'), g=surface.getContext('2d');
  g.drawImage(frozen.image,0,0);
  const size=Math.max(1, surface.width/350);
  g.lineWidth=size;
  function line(x1,y1,x2,y2,color){
    g.strokeStyle=color;g.beginPath();g.moveTo(x1,y1);g.lineTo(x2,y2);g.stroke();
  }
  if(frozen.first){
    const {x,y}=frozen.first;
    line(x,0,x,surface.height,'#28c6ff');
    line(x-4*size,y,x+4*size,y,'#ffb74d');
    if(frozen.widthPx!==null)line(x-4*size,frozen.lastY,x+4*size,frozen.lastY,'#ffb74d');
  }
  if(frozen.cursor){
    const {x,y}=frozen.cursor;
    line(x-4*size,y,x+4*size,y,'#fff');
    line(x,y-4*size,x,y+4*size,'#fff');
  }
}
function freezeFrame(){
  if(!player || !frame || frozen) return;
  const isVideo=player instanceof HTMLVideoElement;
  const width=isVideo?player.videoWidth:player.naturalWidth;
  const height=isVideo?player.videoHeight:player.naturalHeight;
  if(!width||!height) return;
  const snapshot=document.createElement('canvas');
  snapshot.width=width;snapshot.height=height;
  const utc=new Date().toISOString();
  const videoTime=isVideo && $('mode').value==='file'?player.currentTime:null;
  try {
    snapshot.getContext('2d').drawImage(player,0,0);
    ctx.drawImage(snapshot,0,0,WIDTH,HEIGHT);
    frame=frameFeatures(ctx.getImageData(0,0,WIDTH,HEIGHT).data);
  } catch {
    $('measureState').textContent='Kare dondurulamadı. Kayıtlı video kullanarak yeniden deneyin.';
    return;
  }
  frozen={image:snapshot,utc,videoTime,first:null,lastY:null,widthPx:null,cursor:null};
  prediction=model.predict(frame);
  const surface=$('frozenFrame');
  surface.width=width;surface.height=height;
  $('frozenView').hidden=false;
  $('screen').classList.add('isFrozen');
  $('cancelMeasure').hidden=false;
  $('fog').disabled=true;
  $('measureState').textContent='Modelin gerisindeki kesitte izin ilk kenarına dokunun. Klavyede oklarla ilerleyip Enter ile işaretleyebilirsiniz.';
  fitFrozenFrame();showFrozenFrame();modelStatus();
  surface.focus({preventScroll:true});
}
function markEdge(x,y){
  if(!frozen || frozen.widthPx!==null)return;
  frozen.cursor=null;
  if(!frozen.first){
    frozen.first={x,y};
    $('measureState').textContent='Kesit x = '+x+' px. Düşey çizgi üzerinde izin öteki kenarını işaretleyin.';
  }else{
    frozen.lastY=y;frozen.widthPx=Math.abs(y-frozen.first.y);
    $('measureState').textContent='İz genişliği '+frozen.widthPx+' px · Kesit x = '+frozen.first.x+' px. Gözlemi kaydedebilir veya ölçümü iptal edebilirsiniz.';
  }
  showFrozenFrame();modelStatus();
}
function canvasPoint(event){
  if(!frozen)return;
  const surface=event.currentTarget,b=surface.getBoundingClientRect();
  const px=(pos,offset,length,pixels)=>Math.max(0,Math.min(pixels-1,Math.floor((pos-offset)*pixels/length)));
  markEdge(px(event.clientX,b.left,b.width,surface.width),px(event.clientY,b.top,b.height,surface.height));
}
function canvasKey(event){
  if(!frozen || frozen.widthPx!==null || !['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Enter',' '].includes(event.key))return;
  event.preventDefault();
  const surface=$('frozenFrame'),step=event.shiftKey?10:1;
  const p=frozen.cursor || {...(frozen.first || {x:Math.floor(surface.width/2),y:Math.floor(surface.height/2)})};
  if(event.key==='Enter'||event.key===' '){markEdge(p.x,p.y);return;}
  p.x=frozen.first?frozen.first.x:Math.max(0,Math.min(surface.width-1,p.x+({'ArrowLeft':-step,'ArrowRight':step}[event.key]||0)));
  p.y=Math.max(0,Math.min(surface.height-1,p.y+({'ArrowUp':-step,'ArrowDown':step}[event.key]||0)));
  frozen.cursor=p;showFrozenFrame();
}
function readExperiment(){
  const modelInput=$('testModel'), trialInput=$('trialNumber'), angleInput=$('placementAngle');
  const name=modelInput.value.trim();
  const trial=trialInput.valueAsNumber;
  const angleText=angleInput.value.trim().replace('−','-').replace(',','.');
  modelInput.setCustomValidity(name ? '' : 'Bir model kodu veya adı girin.');
  trialInput.setCustomValidity(Number.isSafeInteger(trial) && trial>0 ? '' : 'Pozitif bir tam sayı girin.');
  const validAngle=angleText==='' || (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(angleText) && Number.isFinite(Number(angleText)));
  angleInput.setCustomValidity(validAngle ? '' : 'Açıyı derece cinsinden bir sayı olarak girin veya alanı boş bırakın.');
  if(!$('observationForm').reportValidity()) return null;
  return {name,trial,angle:angleText===''?'':String(Number(angleText))};
}
function record(event){
  event.preventDefault();
  const experiment=readExperiment();
  if(!experiment) return;
  readFrame(); if(!frame || (frozen && frozen.widthPx===null)) return;
  if(model.recorded(frame)){hint('Bu kare kalibrasyonda kullanıldı. Bağımsız değerlendirme için videoda ilerleyin veya görüntünün değişmesini bekleyin.');return;}
  const t=frozen?frozen.videoTime:(player instanceof HTMLVideoElement && $('mode').value==='file'?player.currentTime:null);
  const utc=frozen?frozen.utc:new Date().toISOString();
  const geometry=frozen?[frozen.widthPx,frozen.first.x,frozen.image.width,frozen.image.height]:['','','',''];
  const fog=$('fog').checked?'açık':'kapalı';
  const humanLabel=names[$('human').value], imageLabel=prediction==='untrained'?'':names[prediction];
  records.push([session,utc,$('mode').value,t===null?'':t.toFixed(2),fog,humanLabel,imageLabel,model.samples.clear.length,model.samples.visible.length,experiment.name,experiment.trial,experiment.angle,...geometry]);
  const row=$('observationRows').insertRow(0);
  const angleLabel=experiment.angle===''?'—':Number(experiment.angle).toLocaleString('tr',{maximumFractionDigits:20});
  for(const value of [experiment.name,experiment.trial,angleLabel,fog,humanLabel,imageLabel || names.untrained,geometry[0]===''?'—':geometry[0],geometry[1]===''?'—':geometry[1],frozen?geometry[2]+' × '+geometry[3]:'—']){
    row.insertCell().textContent=value;
  }
  $('observationLog').hidden=false;
  $('notes').textContent=records.length+' gözlem kaydı. Son kayıt '+experiment.name+', deneme '+experiment.trial+'.';
  $('csv').disabled=false;
  if(frozen){releaseFrame();readFrame();modelStatus();}
}
function download(){
  if(!records.length)return;
  const rows=[['oturum','zaman_utc','kaynak','video_saniye','sis_operator_beyani','insan_etiketi','model_onerisi','referans_iz_yok','referans_iz_var','model_kodu_adi','deneme_no','yerlesim_acisi_derece','iz_genisligi_px','kesit_x_px','kare_genisligi_px','kare_yuksekligi_px'],...records];
  const data='\uFEFF'+rows.map(row=>row.map(x=>'"'+String(x).replaceAll('"','""')+'"').join(';')).join('\r\n');
  const href=URL.createObjectURL(new Blob([data],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.download='AEORO_WIND_gozlemler.csv';a.href=href;a.click();setTimeout(()=>URL.revokeObjectURL(href),3000);
}
$('mode').onchange=configure;$('connect').onclick=connect;$('stop').onclick=disconnect;
$('clearRef').onclick=()=>label('clear');$('fogRef').onclick=()=>label('visible');$('observationForm').onsubmit=record;$('csv').onclick=download;
$('freeze').onclick=freezeFrame;
$('cancelMeasure').onclick=()=>{releaseFrame();readFrame();modelStatus();};
$('frozenFrame').onclick=canvasPoint;
$('frozenFrame').onkeydown=canvasKey;
new ResizeObserver(fitFrozenFrame).observe($('screen'));
for(const id of ['testModel','trialNumber','placementAngle']){
  $(id).addEventListener('input',event=>event.target.setCustomValidity(''));
}
window.addEventListener('pagehide',disconnect);configure();
