(() => {
'use strict';
/* ───────── Placeholder data: replace with the real cameras and zones ───────── */
const STATES = {
  online:      {label:'Online',             icon:'i-check'},
  recording:   {label:'Recording',          icon:'i-rec'},
  alert:       {label:'Alert',              icon:'i-alert'},
  offline:     {label:'Offline',            icon:'i-camoff'},
  unavailable: {label:'Stream unavailable', icon:'i-streamoff'},
  loading:     {label:'Loading',            icon:'i-load'}
};
const CAMS = [
  {id:1, name:'Camera name 1', zone:'Zone name', state:'online'},
  {id:2, name:'Camera name 2', zone:'Zone name', state:'recording'},
  {id:3, name:'Camera name 3', zone:'Zone name', state:'alert'},
  {id:4, name:'Camera name 4', zone:'Zone name', state:'offline'},
  {id:5, name:'Camera name 5', zone:'Zone name', state:'unavailable'},
  {id:6, name:'Camera name 6', zone:'Zone name', state:'online'}
];
const EVENTS = [ // recent activity (layout sample)
  {type:'motion',  cam:2}, {type:'alert', cam:3}, {type:'offline', cam:4}, {type:'motion', cam:1}, {type:'motion', cam:6}
];
const ROWS = [ // archive rows (layout sample)
  {cam:2, type:'motion', where:'main'}, {cam:3, type:'alert', where:'main'}, {cam:1, type:'motion', where:'main'},
  {cam:4, type:'offline', where:'main'}, {cam:6, type:'motion', where:'nas', off:9}, {cam:2, type:'alert', where:'nas', off:12}, {cam:5, type:'motion', where:'nas', off:20}
];
const DAY_SEGS = [[0,300],[330,720],[760,1100],[1130,1440]];  // layout sample
const DAY_EVS  = [{m:95,t:'mo'},{m:312,t:'al'},{m:540,t:'mo'},{m:735,t:'mo'},{m:1020,t:'al'},{m:1190,t:'mo'}];
const NAS_FROM_DAY = 7; // preview rule: footage older than this many days is shown as stored on ArgoNAS

const $ = (s, r=document) => r.querySelector(s);
const $$ = (s, r=document) => [...r.querySelectorAll(s)];
const mq = q => window.matchMedia(q);
const reduced = mq('(prefers-reduced-motion: reduce)').matches;
const el = (h) => { const t = document.createElement('template'); t.innerHTML = h.trim(); return t.content.firstElementChild; };
const ico = (id, cls='') => `<svg class="i ${cls}" aria-hidden="true"><use href="#${id}"/></svg>`;
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

const S = {scenario:'mixed', snapshots:reduced, layout:mq('(min-width:900px)').matches?'3':'1', cam:null, off:0, min:1440, paused:false, retry:false,
           f:{cams:new Set(CAMS.map(c=>c.id)), types:new Set(['motion','alert','offline']), where:new Set(['main','nas']), preset:'7'}};
try{ const v = localStorage.getItem('argo-preview-snapshots'); if(v!==null) S.snapshots = v==='1'; }catch(e){}

const camState = c => S.scenario==='loading' ? 'loading' : c.state;
const badge = (st, cls='') => `<span class="badge b-${st} ${cls}">${ico(STATES[st].icon)}${STATES[st].label}</span>`;

/* ───────── Status bar ───────── */
function renderStatus(){
  const sts = CAMS.map(camState);
  const loading = S.scenario==='loading';
  const up = sts.filter(s => s!=='offline' && s!=='loading').length;
  const nasDown = S.scenario==='nas';
  const cams = loading ? 'Checking…' : `${up} of ${CAMS.length} online`;
  const warn = !loading && up < CAMS.length;
  $('#statusbar').innerHTML = `
    <a class="st ${warn?'warn':''}" href="#status" aria-label="Cameras: ${cams}. Open status">
      <span class="l">${ico(warn?'i-camoff':'i-cam')}Cameras</span><span class="v">${cams}</span></a>
    <a class="st" href="#status" aria-label="Main disk: usage appears here. Open status">
      <span class="l">${ico('i-disk')}Main disk</span><span class="bar ghost" role="img" aria-label="No usage data yet"></span></a>
    <a class="st ${nasDown?'warn':''}" href="#status" aria-label="ArgoNAS: ${nasDown?'not connected':'usage appears here'}. Open status">
      <span class="l">${ico(nasDown?'i-diskoff':'i-disk')}ArgoNAS</span>${nasDown?'<span class="v">Not connected</span>':''}<span class="bar ${nasDown?'off':'ghost'}" role="img" aria-label="${nasDown?'Not connected':'No usage data yet'}"></span></a>`;
}

/* ───────── Live grid ───────── */
function tileHTML(c, opts={}){
  const st = camState(c), snap = S.snapshots;
  let mid = `<span class="ph">${ico('i-cam')}</span>`;
  if(st==='offline') mid = `<span class="ph">${ico('i-camoff')}<small>Last seen hh:mm</small></span>`;
  if(st==='unavailable') mid = `<span class="ph">${ico('i-streamoff')}<small>Open to retry</small></span>`;
  if(st==='loading') mid = `<span class="ph"><span class="arc" aria-hidden="true">${'<span></span>'.repeat(7)}</span><small>Loading snapshot</small></span>`;
  const mode = (st==='offline'||st==='loading') ? '' :
    `<span class="mode">${ico(snap?'i-snap':'i-wave')}${snap?'Snapshot':'Live, low-res'}</span>`;
  return `<a class="tile" data-state="${st}" href="#camera-${c.id}" aria-label="${esc(c.name)}, ${esc(c.zone)}. ${STATES[st].label}. Open camera">
    <span class="frame"></span>${mid}${badge(st)}${mode}
    <span class="meta"><b>${esc(c.name)}</b><i>${esc(c.zone)}</i></span></a>`;
}
function renderGrid(){
  $('#grid').dataset.layout = S.layout;
  $('#grid').innerHTML = CAMS.map(c => tileHTML(c)).join('');
  $('#live-note').textContent = S.snapshots
    ? 'Video is paused. Showing snapshots.'
    : 'The grid uses low-resolution streams. Open a camera for full quality.';
}
function eventRow(e, i){
  const c = CAMS.find(x=>x.id===e.cam);
  const map = {motion:['Motion','i-motion',''], alert:['Alert','i-alert','alert'], offline:['Camera offline','i-camoff','offline']};
  const [lab, ic, cls] = map[e.type];
  return `<li><a class="ev" href="#camera-${c.id}"><span class="ic ${cls}">${ico(ic)}</span>
    <span class="t"><b>${lab}</b><span>${esc(c.name)}</span></span><time>hh:mm</time></a></li>`;
}
function renderRecent(){
  const ul = $('#recent');
  if(S.scenario==='loading'){ ul.innerHTML = '<li class="skel"></li>'.repeat(4); return; }
  if(S.scenario==='empty'){ ul.innerHTML = `<li class="empty"><h3>Nothing has happened yet</h3><p>Motion events, alerts and offline cameras show up here.</p></li>`; return; }
  ul.innerHTML = EVENTS.map(eventRow).join('');
}
function laneHTML(off, note){
  const nas = off >= NAS_FROM_DAY;
  const segs = DAY_SEGS.map(([a,b]) => `<i class="${nas?'seg-nas':'seg-main'}" style="left:${a/14.4}%;width:${(b-a)/14.4}%"></i>`).join('');
  return segs + (note||'');
}
function renderRibbon(){
  const p = $('#ribbon-panel');
  const nasDown = S.scenario==='nas';
  p.innerHTML = `<h3>Today at a glance <a class="btn" href="#archive">${ico('i-film')}Find a recording</a></h3>
    <div class="lane ${S.scenario==='empty'?'empty-lane':''}" role="img" aria-label="Where recordings exist during the last 24 hours. Placeholder layout.">${S.scenario==='empty'?'':laneHTML(0)}</div>
    <div class="hours" aria-hidden="true"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
    <div class="legend"><span><i class="sw main"></i>Main disk</span><span><i class="sw nas"></i>ArgoNAS, older footage</span><span><i class="sw none"></i>No recording</span></div>
    ${nasDown?`<p class="hint">${ico('i-diskoff')} ArgoNAS is not connected, so older footage can’t be played.</p>`:''}`;
}

/* ───────── Camera view ───────── */
const fmt = m => `${String(Math.floor(m/60)%24).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`;
const dayDate = off => { const d = new Date(); d.setDate(d.getDate()-off); return d; };
const dayText = off => off===0 ? 'Today' : off===1 ? 'Yesterday' : dayDate(off).toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short'});
const isLive = () => S.off===0 && S.min>=1440;

function renderStage(){
  const c = S.cam, st = camState(c), nasDown = S.scenario==='nas';
  const live = isLive();
  const nasAt = S.off >= NAS_FROM_DAY;
  let center = '', top = '', info = '';
  if(S.retry){
    center = `<div class="center"><span class="arc" aria-hidden="true">${'<span></span>'.repeat(7)}</span><h3>Starting live stream</h3><p>Connecting to ${esc(c.name)}.</p></div>`;
  } else if(live && st==='loading'){
    center = `<div class="center" role="status"><span class="arc" aria-hidden="true">${'<span></span>'.repeat(7)}</span><h3>Loading</h3><p>Starting the main stream.</p></div>`;
  } else if(live && st==='offline'){
    center = `<div class="center" role="status">${ico('i-camoff')}<h3>${esc(c.name)} is offline</h3><p>Last seen hh:mm. Check that the camera has power and is on the network. Earlier recordings are still available.</p>
      <div class="acts"><button class="btn primary" data-act="retry">${ico('i-refresh')}Try again</button><button class="btn" data-act="lastrec">${ico('i-play')}Play last recording</button></div></div>`;
  } else if(live && st==='unavailable'){
    center = `<div class="center" role="status">${ico('i-streamoff')}<h3>Live stream unavailable</h3><p>The camera is online but the video did not start. Try again, or show the latest snapshot.</p>
      <div class="acts"><button class="btn primary" data-act="retry">${ico('i-refresh')}Try again</button><button class="btn" data-act="snap">${ico('i-snap')}Show snapshot</button></div></div>`;
  } else if(!live && nasAt && nasDown){
    center = `<div class="center" role="status">${ico('i-diskoff')}<h3>ArgoNAS is not available</h3><p>This recording is stored on ArgoNAS. Check that the disk is connected and powered on, then try again.</p>
      <div class="acts"><button class="btn primary" data-act="retry">${ico('i-refresh')}Check again</button><button class="btn" data-act="today">Go to today</button></div></div>`;
  } else if(!live){
    center = `<div class="center">${ico('i-play')}<p>Recording playback</p></div>`;
    top = `<span class="pill">${ico('i-film')}${dayText(S.off)}, ${fmt(S.min)}</span><span class="pill">${ico(nasAt?'i-disk':'i-disk')}${nasAt?'ArgoNAS':'Main disk'}</span>`;
  } else if(S.snapshots || S.paused){
    center = `<div class="center">${ico('i-snap')}<p>${S.snapshots?'Snapshot, video is paused':'Paused'}</p>${S.snapshots?`<div class="acts"><button class="btn" data-act="refresh">${ico('i-refresh')}Refresh snapshot</button></div>`:''}</div>`;
  } else {
    center = `<div class="center">${ico('i-cam')}<p>Live stream appears here</p></div>`;
  }
  if(live && (st==='online'||st==='recording'||st==='alert')) info = S.snapshots ? 'Snapshot' : 'Main stream, full quality';
  else if(!live) info = 'Recording';
  const fsOn = !!document.fullscreenElement || $('#cammain').classList.contains('is-fs');
  $('#stage').innerHTML = `<span class="frame"></span>${center}
    <div class="tl"><a class="btn icon back" href="#live" aria-label="Back to live view">${ico('i-back')}</a>${badge(st,'inline')}${top}</div>
    <div class="ctl">
      <button class="btn icon primary" id="playpause" type="button" aria-label="${S.paused?'Play':'Pause'}">${ico(S.paused?'i-play':'i-pause')}</button>
      <button class="btn txt primary" id="golive" type="button" ${live?'hidden':''}>${ico('i-wave')}<span class="lab">Go live</span></button>
      <span class="info">${info}</span><span class="sp"></span>
      <button class="btn txt" id="snaptoggle" type="button" aria-pressed="${S.snapshots}">${ico('i-snap')}<span class="lab">${S.snapshots?'Resume video':'Snapshot only'}</span></button>
      <button class="btn icon" id="fs" type="button" aria-label="${fsOn?'Exit full screen':'Full screen'}">${ico(fsOn?'i-fsx':'i-fs')}</button>
    </div>`;
}
function renderScrub(){
  const nasAt = S.off >= NAS_FROM_DAY, nasDown = S.scenario==='nas';
  $('#dlabel').textContent = dayText(S.off);
  $('#dnext').disabled = S.off===0;
  const lane = $('#lane');
  lane.className = 'lane';
  if(S.scenario==='empty'){ lane.classList.add('empty-lane'); lane.innerHTML = `<span class="note">No recordings yet</span>`; }
  else lane.innerHTML = laneHTML(S.off, nasAt && nasDown ? `<span class="note">${ico('i-diskoff')}ArgoNAS not connected</span>` : '');
  $('#evs').innerHTML = S.scenario==='empty' ? '' : DAY_EVS.map(e => `<i class="${e.t}" style="left:${e.m/14.4}%"></i>`).join('');
  $('#ticks').innerHTML = [0,3,6,9,12,15,18,21,24].map(h => `<span style="left:${h/24*100}%"${h%6?' class="x"':''}>${String(h).padStart(2,'0')}</span>`).join('');
  placeThumb();
}
function placeThumb(){
  const t = $('#track'), live = isLive();
  $('#thumb').style.left = (S.min/1440*100)+'%';
  t.setAttribute('aria-valuenow', S.min);
  const txt = live ? 'Live' : `${dayText(S.off)}, ${fmt(S.min)}`;
  t.setAttribute('aria-valuetext', txt);
  $('#readout').textContent = live ? 'Live' : fmt(S.min);
}
function renderCamSide(){
  const c = S.cam;
  $('#cam-events').innerHTML = S.scenario==='empty'
    ? `<li class="empty"><h3>No events yet</h3><p>Events for this camera appear here.</p></li>`
    : DAY_EVS.map(e => `<li><a class="ev" href="#camera-${c.id}" data-min="${e.m}"><span class="ic ${e.t==='al'?'alert':''}">${ico(e.t==='al'?'i-alert':'i-motion')}</span><span class="t"><b>${e.t==='al'?'Alert':'Motion'}</b><span>${dayText(S.off)}</span></span><time>${fmt(e.m)}</time></a></li>`).join('');
  $('#others').innerHTML = CAMS.filter(x=>x.id!==c.id).map(x => tileHTML(x)).join('');
}
function renderCam(){
  const c = S.cam;
  $('#cam-zone').textContent = c.zone;
  $('#cam-badge').innerHTML = badge(camState(c),'inline');
  $('#title').textContent = c.name;
  renderStage(); renderScrub(); renderCamSide();
}
function setPos(min, off){
  if(off!==undefined) S.off = off;
  S.min = Math.max(0, Math.min(1440, Math.round(min)));
  S.retry = false;
  if(S.off===0 && S.min>=1440) S.min = 1440;
  placeThumb(); renderStage();
}

/* scrubber interactions */
const track = $('#track');
const posFromX = x => { const r = track.getBoundingClientRect(); return (x - r.left)/r.width*1440; };
let dragging = false;
track.addEventListener('pointerdown', e => { dragging = true; track.setPointerCapture(e.pointerId); track.focus({preventScroll:true}); setPos(posFromX(e.clientX)); });
track.addEventListener('pointermove', e => { if(dragging) setPos(posFromX(e.clientX)); });
const endDrag = () => { dragging = false; renderScrub(); };
track.addEventListener('pointerup', endDrag); track.addEventListener('pointercancel', endDrag);
track.addEventListener('keydown', e => {
  const k = e.key, step = e.shiftKey ? 10 : 1;
  let m = S.min, handled = true;
  if(k==='ArrowLeft'||k==='ArrowDown') m -= step;
  else if(k==='ArrowRight'||k==='ArrowUp') m += step;
  else if(k==='PageDown') m -= 60; else if(k==='PageUp') m += 60;
  else if(k==='Home') m = 0; else if(k==='End') m = 1440;
  else handled = false;
  if(handled){ e.preventDefault(); setPos(m); }
});
$('#evprev').addEventListener('click', () => { const t = [...DAY_EVS].reverse().find(e => e.m < Math.min(S.min,1439)); if(t) setPos(t.m); });
$('#evnext').addEventListener('click', () => { const t = DAY_EVS.find(e => e.m > S.min); if(t) setPos(t.m); });
$('#dprev').addEventListener('click', () => { S.off++; S.min = Math.min(S.min,1439); renderScrub(); renderStage(); renderCamSide(); });
$('#dnext').addEventListener('click', () => { if(S.off>0){ S.off--; if(S.off===0) S.min = 1440; renderScrub(); renderStage(); renderCamSide(); } });
$('#cam-events').addEventListener('click', e => { const a = e.target.closest('[data-min]'); if(a){ e.preventDefault(); setPos(+a.dataset.min); $('#track').focus(); } });

/* stage actions (delegated) */
function retry(){ S.retry = true; renderStage(); setTimeout(()=>{ S.retry = false; if($('#v-cam').hidden===false) renderStage(); }, 900); }
$('#stage').addEventListener('click', e => {
  const b = e.target.closest('button'); if(!b) return;
  const act = b.dataset.act;
  if(act==='retry') retry();
  else if(act==='lastrec') setPos(1100, 1 > 0 ? 1 : 0);
  else if(act==='snap') toggleSnap(true);
  else if(act==='today') setPos(1440, 0);
  else if(act==='refresh') renderStage();
  else if(b.id==='playpause'){ S.paused = !S.paused; renderStage(); $('#playpause').focus(); }
  else if(b.id==='golive'){ setPos(1440, 0); renderScrub(); $('#golive')?.focus(); }
  else if(b.id==='snaptoggle'){ toggleSnap(); $('#snaptoggle').focus(); }
  else if(b.id==='fs') toggleFs();
});
function toggleFs(){
  const box = $('#cammain');
  if(box.requestFullscreen && !document.fullscreenElement){ box.requestFullscreen().catch(()=>box.classList.add('is-fs')); }
  else if(document.fullscreenElement) document.exitFullscreen();
  else box.classList.toggle('is-fs');
  setTimeout(()=>{ renderStage(); $('#fs')?.focus(); }, 60);
}
document.addEventListener('fullscreenchange', () => { renderStage(); });
document.addEventListener('keydown', e => { if(e.key==='Escape' && $('#cammain').classList.contains('is-fs')){ $('#cammain').classList.remove('is-fs'); renderStage(); } });

/* global pause / snapshots */
function toggleSnap(force){
  S.snapshots = force===undefined ? !S.snapshots : force;
  try{ localStorage.setItem('argo-preview-snapshots', S.snapshots?'1':'0'); }catch(e){}
  paintPause(); renderGrid(); if(route().name==='cam') renderStage();
}
function paintPause(){
  const b = $('#pause');
  b.setAttribute('aria-pressed', S.snapshots);
  b.innerHTML = `${ico(S.snapshots?'i-play':'i-pause')}<span class="lab">${S.snapshots?'Resume video':'Pause video'}</span>`;
}
$('#pause').addEventListener('click', () => toggleSnap());

/* layout */
$$('input[name=layout]').forEach(i => i.addEventListener('change', () => { S.layout = i.value; renderGrid(); }));
let fitInit = false;
function fitLayout(){
  const cur = $(`input[name=layout][value="${S.layout}"]`); if(cur) cur.checked = true;
  const desktop = mq('(min-width:900px)').matches;
  if(!desktop && (S.layout==='3'||S.layout==='spot')){ S.layout='2'; $('#lay2').checked = true; }
  $('#grid').dataset.layout = S.layout;
  $$('.desk-only').forEach(x => x.hidden = !desktop);
  if(!fitInit){ $('#filters').open = desktop; fitInit = true; } else if(desktop) $('#filters').open = true;
  $('#filters>summary').style.display = desktop ? 'none' : '';
}
addEventListener('resize', fitLayout);

/* ───────── Archive ───────── */
const TYPES = {motion:['Motion','i-motion'], alert:['Alert','i-alert'], offline:['Camera offline','i-camoff']};
const WHERE = {main:'Main disk', nas:'ArgoNAS'};
function buildFilters(){
  $('#f-cams').innerHTML = CAMS.map(c => `<label class="chip"><input type="checkbox" name="cam" value="${c.id}" ${S.f.cams.has(c.id)?'checked':''}><span>${esc(c.name)}</span></label>`).join('');
  $('#f-types').innerHTML = Object.entries(TYPES).map(([k,[l,i]]) => `<label class="chip"><input type="checkbox" name="type" value="${k}" ${S.f.types.has(k)?'checked':''}><span>${ico(i)}${l}</span></label>`).join('');
  $('#f-where').innerHTML = Object.entries(WHERE).map(([k,l]) => `<label class="chip"><input type="checkbox" name="where" value="${k}" ${S.f.where.has(k)?'checked':''}><span>${ico('i-disk')}${l}</span></label>`).join('');
  $('#f-presets').innerHTML = [['1','Today'],['2','Yesterday'],['7','Last 7 days'],['30','Last 30 days']].map(([v,l]) => `<label class="chip"><input type="radio" name="preset" value="${v}" ${S.f.preset===v?'checked':''}><span>${l}</span></label>`).join('');
  applyPreset(S.f.preset);
}
const iso = d => d.toISOString().slice(0,10);
function applyPreset(v){
  const to = new Date(), from = new Date();
  if(v==='1'){} else if(v==='2'){ from.setDate(from.getDate()-1); to.setDate(to.getDate()-1); } else from.setDate(from.getDate()-(+v-1));
  $('#f-from').value = iso(from); $('#f-to').value = iso(to);
}
$('#f-presets').addEventListener('change', e => { if(e.target.name==='preset') applyPreset(e.target.value); });
$('#f-from').addEventListener('input', () => $$('input[name=preset]').forEach(r => r.checked=false));
$('#f-to').addEventListener('input', () => $$('input[name=preset]').forEach(r => r.checked=false));
function readFilters(){
  const f = S.f;
  f.cams = new Set($$('input[name=cam]:checked').map(i=>+i.value));
  f.types = new Set($$('input[name=type]:checked').map(i=>i.value));
  f.where = new Set($$('input[name=where]:checked').map(i=>i.value));
  f.preset = ($$('input[name=preset]:checked')[0]||{}).value || '';
}
$('#fform').addEventListener('submit', e => { e.preventDefault(); readFilters(); renderArchive(); if(!mq('(min-width:900px)').matches){ $('#filters').open = false; } $('#res-title').focus?.(); });
$('#fform').addEventListener('reset', () => { setTimeout(() => { S.f = {cams:new Set(CAMS.map(c=>c.id)), types:new Set(['motion','alert','offline']), where:new Set(['main','nas']), preset:'7'}; buildFilters(); renderArchive(); }, 0); });

function rowHTML(r){
  const c = CAMS.find(x=>x.id===r.cam), nasDown = S.scenario==='nas' && r.where==='nas';
  const [tl, ti] = TYPES[r.type];
  const noFootage = r.type==='offline';
  const dayOff = r.where==='nas' ? r.off : 0;
  const tags = `<span class="tag ${r.type==='alert'?'alert':''} ${noFootage?'off':''}">${ico(ti)}${tl}</span>` +
    (noFootage ? '' : `<span class="tag ${nasDown?'nasoff':r.where==='nas'?'nas':''}">${ico(nasDown?'i-diskoff':'i-disk')}${WHERE[r.where]}${nasDown?', not connected':''}</span>`);
  let go;
  if(noFootage) go = `<a class="btn" href="#camera-${c.id}">${ico('i-cam')}Open camera</a>`;
  else if(nasDown) go = `<button class="btn" type="button" aria-disabled="true" data-nasoff>${ico('i-diskoff')}Unavailable</button>`;
  else go = `<a class="btn primary" href="#camera-${c.id}" data-off="${dayOff}" data-m="${r.cam*131%1300}" aria-label="Play recording from ${esc(c.name)}">${ico('i-play')}Play</a>`;
  return `<li class="row"><div class="th ${nasDown?'nas-off':''}"><span class="frame"></span>${noFootage?'':'<span class="dur">mm:ss</span>'}</div>
    <div class="info"><b>${esc(c.name)}</b><span class="when">dd Mon, hh:mm</span><div class="tags">${tags}</div></div><div class="go">${go}</div></li>`;
}
function renderArchive(){
  const host = $('#res'), f = S.f;
  const sc = S.scenario;
  const applied = [];
  if(f.cams.size && f.cams.size<CAMS.length) applied.push(f.cams.size===1 ? CAMS.find(c=>c.id===[...f.cams][0]).name : `${f.cams.size} cameras`);
  const ft = $('#f-from').value, tt = $('#f-to').value;
  if(ft) applied.push(ft===tt ? ft : `${ft} to ${tt}`);
  $('#applied').innerHTML = applied.map(a=>`<span class="pill">${esc(a)}</span>`).join('');
  if(sc==='loading'){ host.innerHTML = `<ul class="rows" aria-busy="true">${'<li class="row" style="min-height:96px;opacity:.55"><div class="th"><span class="frame"></span></div><div class="info"><b>&nbsp;</b></div></li>'.repeat(3)}</ul><p class="sub" role="status" style="margin-top:10px">Loading recordings…</p>`; return; }
  if(sc==='empty'){ host.innerHTML = `<div class="panel empty">${ico('i-film','big')}<h3>No recordings yet</h3><p>Cameras save recordings and motion events here. Once a camera records, you can find them by date and camera.</p><a class="btn primary" href="#live">${ico('i-live')}Open live view</a></div>`; return; }
  const rows = ROWS.filter(r => f.cams.has(r.cam) && f.types.has(r.type) && f.where.has(r.where));
  let html = '';
  if(sc==='nas') html += `<div class="notice" role="alert">${ico('i-diskoff')}<b>ArgoNAS is not available</b><p>Recordings stored there can’t be played right now. Check that the disk is connected and powered on. Recordings on the main disk still work.</p><div class="acts"><button class="btn primary" type="button" id="nas-retry">${ico('i-refresh')}Check again</button><button class="btn" type="button" id="nas-main">Show main disk only</button></div></div>`;
  if(!rows.length) html += `<div class="panel empty" style="margin-top:12px">${ico('i-filter','big')}<h3>No recordings match these filters</h3><p>Try a longer date range or turn on more cameras.</p><button class="btn primary" type="button" id="f-clear">${ico('i-refresh')}Reset filters</button></div>`;
  else html += `<ul class="rows" style="margin-top:${sc==='nas'?12:0}px">${rows.map(rowHTML).join('')}</ul>`;
  host.innerHTML = html;
  $('#f-clear')?.addEventListener('click', () => $('#freset').click());
  $('#nas-retry')?.addEventListener('click', e => { e.target.closest('button').innerHTML = ico('i-load')+'Checking…'; setTimeout(renderArchive, 900); });
  $('#nas-main')?.addEventListener('click', () => { S.f.where = new Set(['main']); buildFilters(); renderArchive(); $('#res-title').scrollIntoView({block:'start'}); });
}

/* ───────── Status view ───────── */
function renderCards(){
  const nasDown = S.scenario==='nas', loading = S.scenario==='loading';
  const sts = CAMS.map(camState);
  const up = sts.filter(s=>s!=='offline'&&s!=='loading').length;
  $('#cards').innerHTML = `
  <section class="panel card"><h3>${ico('i-cam')}Cameras</h3>
    <p class="big">${loading?'Checking…':`${up} of ${CAMS.length} online`}</p>
    ${CAMS.map(c=>`<div class="camrow"><a href="#camera-${c.id}" style="color:inherit;text-decoration:none;min-height:44px;display:flex;align-items:center">${esc(c.name)}</a>${badge(camState(c),'inline')}</div>`).join('')}</section>
  <section class="panel card"><h3>${ico('i-disk')}Main disk</h3>
    <p class="big">– used of –</p><div class="bar ghost" role="img" aria-label="No usage data yet"></div>
    <p class="sub">Used and free space appear here once the server reports them.</p></section>
  <section class="panel card"><h3>${ico(nasDown?'i-diskoff':'i-disk')}ArgoNAS</h3>
    <p class="big">${nasDown?'Not connected':'– used of –'}</p><div class="bar ${nasDown?'off':'ghost'}" role="img" aria-label="${nasDown?'Not connected':'No usage data yet'}"></div>
    <p class="sub">${nasDown?'Older recordings on this disk can’t be played. Check that it is plugged in and powered on.':'Older recordings are archived here. Used and free space appear once the disk is connected.'}</p>
    ${nasDown?`<div style="margin-top:10px"><button class="btn primary" type="button">${ico('i-refresh')}Check again</button></div>`:''}</section>`;
}

/* ───────── Router ───────── */
let pending = null; // position handed over by a Play button
function route(){
  const h = location.hash.replace(/^#/, '') || 'live';
  const m = /^camera-(\d+)$/.exec(h);
  if(m) return {name:'cam', id:+m[1]};
  if(['archive','status'].includes(h)) return {name:h};
  return {name:'live'};
}
document.addEventListener('click', e => { const a = e.target.closest('a[data-m]'); if(a) pending = {off:+a.dataset.off, m:+a.dataset.m}; });
const TITLES = {live:'Live', cam:'Camera', archive:'Recordings', status:'Status'};
function show(){
  const r = route();
  ['live','cam','archive','status'].forEach(n => { $('#v-'+n).hidden = n!==r.name; });
  $$('[data-nav]').forEach(a => { if(a.dataset.nav===(r.name==='cam'?'live':r.name)) a.setAttribute('aria-current','page'); else a.removeAttribute('aria-current'); });
  document.body.classList.toggle('is-cam', r.name==='cam');
  $('#title').textContent = TITLES[r.name];
  document.title = `Argo, ${TITLES[r.name]} (design preview)`;
  renderStatus();
  if(r.name==='live'){ renderGrid(); renderRecent(); renderRibbon(); }
  if(r.name==='cam'){
    S.cam = CAMS.find(c=>c.id===r.id) || CAMS[0];
    S.retry = false; S.paused = false;
    S.off = pending ? pending.off : 0; S.min = pending ? pending.m : 1440; pending = null;
    renderCam();
  }
  if(r.name==='archive'){ buildFilters(); renderArchive(); }
  if(r.name==='status') renderCards();
  fitLayout();
  window.scrollTo(0,0);
  if(show.first){ $('#title').focus({preventScroll:true}); } show.first = true;
}
addEventListener('hashchange', show);

$('#scenario').addEventListener('change', e => { S.scenario = e.target.value; show.first = false; show(); });
paintPause();
show();
})();
