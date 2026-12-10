const $=id=>document.getElementById(id);
const modes={
 turbine:{label:'Rüzgâr türbini',parts:['Fan','Rotor','Güç göstergesi'],goal:'Rüzgâr hızını iki katına çıkarınca rotorun mekanik gücü nasıl değişir?'},
 section:{label:'Kanat kesitleri',parts:['Fan','Kanat numunesi','Katsayı grafiği'],goal:'Aynı açıda hangi kesitte kaldırma/sürükleme oranı daha yüksek?'},
 wokwi:{label:'Wokwi simülasyonu',parts:['Hız komutu','Sanal ESP32','Seri monitör'],goal:'Arşiv oturumunda sis komutunun ilk açıldığı satırı bul.'}
};
let mode,chosen=null,placed=[],records=[],drag=null,ignoreClick=false;
function btn(t,fn){const b=document.createElement('button');b.textContent=t;b.onclick=fn;return b}
function install(key){mode=key;placed=[false,false,false];chosen=null;const m=modes[key];
 $('goal').textContent=m.goal;$('result').textContent='';$('feedback').textContent='İlk yuvaya uygun parçayı bul.';$('run').disabled=true;
 for(const b of $('modes').children)b.setAttribute('aria-pressed',b.dataset.key===key);
 $('slots').replaceChildren();$('parts').replaceChildren();
 ['Giriş','Test bölümü','Çıkış'].forEach((s,i)=>{const b=btn((i+1)+' · '+s,()=>place(i));b.className='slot';b.dataset.i=i;$('slots').append(b)});
 [2,0,1].forEach(i=>{const b=btn(m.parts[i],()=>{if(!ignoreClick)select(i)});b.className='part';b.dataset.i=i;b.onpointerdown=e=>{drag={id:i,x:e.clientX,y:e.clientY,p:e.pointerId,ghost:null};b.setPointerCapture(e.pointerId)};$('parts').append(b)});
 $('settings').innerHTML=key==='turbine'?'<label>Rüzgâr hızı <input type="range" id="speed" min="1" max="12" value="4" step="1"><strong id="v">4 m/s</strong></label><small>Örnek rotor çapı 0,20 m · hava yoğunluğu 1,225 kg/m³ · sabit güç katsayısı 0,30. P = ½ρAv³Cₚ.</small>':key==='section'?'<label>Kesit <select id="foil"><option>N1</option><option>N2</option><option>N3</option></select></label><label>Hücum açısı <select id="angle"><option>0</option><option selected>5</option><option>10</option></select>°</label><small>N1 düz · N2 simetrik · N3 kamburlu. FlexFoil viskoz çözüm, 160 panel, Re = 12.000.</small>':'<label>Arşiv satırı <input type="range" id="seq" min="1" max="18" value="1"><strong id="row">1 / 18</strong></label><small>Kayıtlı Wokwi oturumu · SIMULATION. Seri kayıtları sırayla incele.</small>';
 $('settings').oninput=()=>{if($('speed'))$('v').textContent=$('speed').value+' m/s';if($('seq'))$('row').textContent=$('seq').value+' / 18';$('result').textContent=''};
}
function select(i){chosen=i;for(const b of $('parts').children)b.setAttribute('aria-pressed',Number(b.dataset.i)===i);$('feedback').textContent=modes[mode].parts[i]+' seçildi. Uygun yuvaya dokun.'}
function place(i){if(chosen===null){$('feedback').textContent='Önce aşağıdan bir parça seç.';return}if(i!==chosen){$('feedback').textContent='Bu parça burada çalışmaz. Hava veya sinyalin izlediği yolu düşün.';return}if(placed.slice(0,i).includes(false)){$('feedback').textContent='Önce soldaki boş yuvayı tamamla.';return}
 placed[i]=true;const b=$('slots').children[i];b.classList.add('filled');b.textContent=modes[mode].parts[i];const part=$('parts').querySelector('[data-i="'+i+'"]');part.disabled=true;part.setAttribute('aria-pressed',false);chosen=null;$('run').disabled=!placed.every(Boolean);$('feedback').textContent=$('run').disabled?'Yerine oturdu. Sıradaki parçayı seç.':'Düzenek hazır. Koşulu seçip deneyi çalıştır.'}
document.addEventListener('pointermove',e=>{if(!drag||drag.p!==e.pointerId)return;if(!drag.ghost&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)>6){select(drag.id);drag.ghost=btn(modes[mode].parts[drag.id],null);drag.ghost.className='moving';document.body.append(drag.ghost)}if(drag.ghost){drag.ghost.style.left=e.clientX+'px';drag.ghost.style.top=e.clientY+'px'}});
document.addEventListener('pointerup',e=>{if(!drag||drag.p!==e.pointerId)return;if(drag.ghost){drag.ghost.remove();const s=document.elementFromPoint(e.clientX,e.clientY)?.closest('.slot');if(s)place(Number(s.dataset.i));ignoreClick=true;setTimeout(()=>ignoreClick=false,0)}drag=null});
document.addEventListener('pointercancel',()=>{drag?.ghost?.remove();drag=null});
const fmt=(x,n)=>x.toLocaleString('tr-TR',{minimumFractionDigits:n,maximumFractionDigits:n});
$('run').onclick=()=>{let c,r;if(mode==='turbine'){const v=+$('speed').value;c=v+' m/s';r=fmt(.5*1.225*Math.PI*.1**2*v**3*.30,3)+' W tahmini mekanik güç'}else if(mode==='section'){const m=$('foil').value,a=$('angle').value;c=m+' · '+a+'°';const row=foilData.find(e=>e.model===m&&e.alpha_deg===a);r=row.status==='CONVERGED'?'Cₗ '+fmt(+row.cl,3)+' · Cᴅ '+fmt(+row.cd,3)+' · oran '+fmt(row.cl/row.cd,2):'Çözüm yakınsamadı. Katsayı raporlanamıyor.'}else{const k=+$('seq').value-1,t=telemetry[k];c='Satır '+(k+1)+' · '+t.t_ms+' ms';r='Sis komutu '+(t.fog_operator_on?'açık':'kapalı')+' · model hızı '+fmt(t.speed_mps,3)+' m/s'}$('result').textContent=c+' → '+r;records.push([modes[mode].label,c,r]);const li=document.createElement('li');li.textContent=records.at(-1).join(' · ');$('history').prepend(li);$('empty').hidden=true;$('export').disabled=false};
$('export').onclick=()=>{const a=document.createElement('a');const quote=s=>'"'+s.replaceAll('"','""')+'"';a.href=URL.createObjectURL(new Blob(['\uFEFF'+[['Deney','Koşul','Sonuç'],...records].map(row=>row.map(quote).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}));a.download='AEORO_deney_defteri.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000)};
$('reset').onclick=()=>install(mode);for(const [k,v] of Object.entries(modes)){const b=btn(v.label,()=>install(k));b.dataset.key=k;$('modes').append(b)}install('turbine');
if(!matchMedia('(prefers-reduced-motion: reduce)').matches)$('preview').play().catch(()=>{});
// Native mouse dragging complements pointer dragging on touch and pen screens.
function nativeParts(){for(const b of $('parts').children){b.draggable=true;const touch=b.onpointerdown;b.onpointerdown=e=>{if(e.pointerType!=='mouse')touch(e)};b.ondragstart=e=>{select(+b.dataset.i);e.dataTransfer.setData('text/plain',b.dataset.i);e.dataTransfer.effectAllowed='move'};}
for(const b of $('slots').children){b.ondragover=e=>e.preventDefault();b.ondrop=e=>{e.preventDefault();if(chosen!==null)place(+b.dataset.i)}}}
nativeParts();new MutationObserver(nativeParts).observe($('parts'),{childList:true});
