'use strict';
const BASE=window.BAUCU_CONFIG.url;
const $=id=>document.getElementById(id), PAGE=8, FETCH_PAGE=20;
let rc83CatalogAt=null;
let roomView='active',hiddenRooms=new Set(),savedRooms=new Set(),legacySaved=new Set(),retentionReady=false,collapsed=false;
const emptyDetail='<div class="empty-detail"><span class="empty-icon" aria-hidden="true">▤</span><h2>Không gian điều hành</h2><p class="muted">Chọn phòng bên trái để xem chi tiết hoặc tạo phòng mô phỏng mới.</p></div>';
const configuredKey = /^sb_publishable_[A-Za-z0-9_-]{1,180}$/.test(window.BAUCU_CONFIG.publishableKey) ? window.BAUCU_CONFIG.publishableKey : '';
$('key-label').hidden=true;$('key').required=false;$('key').disabled=true;$('config-ready').hidden=false;
if(!configuredKey){$('config-ready').textContent='Chưa cấu hình máy chủ. Liên hệ quản trị viên.';$('login-form').querySelector('button[type=submit]').disabled=true;}
const states={draft:'Bản nháp',waiting:'Chờ bỏ phiếu',open:'Đang bỏ phiếu',closed:'Đã khóa'};
let refreshToken='',expiresAt=0,refreshTask=null,lastActivity=Date.now(),resumeRoom=null;
const IDLE_MS=30*60*1000;
let key='',token='',staff=null,items=[],total=0,offset=0,chosen=null,busy=false,foregroundEpoch=0,polling=false;
const esc=x=>String(x??'—').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=x=>Number.isFinite(Number(x))&&x!==null?Number(x).toLocaleString('vi-VN'):'—';
const date=x=>x?new Date(x).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}):'—';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(x);
const metric=(label,value)=>`<div class="metric"><small>${esc(label)}</small><strong>${esc(value)}</strong></div>`;
const tag=s=>`<span class="tag ${Object.hasOwn(states,s)?s:''}">${esc(states[s]??s)}</span>`;

function rc3Dialog(message, options={}){
 const d=$('rc3-dialog'), field=$('rc3-code'), ok=$('rc3-ok');
 if(d.open)throw Error('Đang có hộp thoại xác nhận.');
 $('rc3-dialog-title').textContent=options.title||'Xác nhận thao tác';
 $('rc3-dialog-message').textContent=message;field.value='';
 const detail=$('rc31-dialog-results');detail.hidden=!options.results;detail.replaceChildren();
 if(options.results){detail.innerHTML=options.results.map(x=>`<div class="scan-row"><strong>${esc(x.r.election_id.slice(0,8))} · ${esc(x.r.title)}</strong><span class="${x.target?'scan-pass':'scan-keep'}">${esc(x.reason)}</span></div>`).join('');}
 $('rc3-cancel').hidden=!!options.closeOnly;ok.classList.toggle('danger',!options.closeOnly&&options.tone!=='normal');ok.classList.toggle('primary',!!options.closeOnly||options.tone==='normal');d.dataset.tone=options.closeOnly?'normal':options.tone||'danger';
 $('rc3-code-label').hidden=!options.code;ok.textContent=options.button||'Xác nhận';ok.disabled=!!options.code;
 return new Promise(resolve=>{
  field.oninput=()=>{ok.disabled=!!options.code&&field.value!==options.code;};
  d.onclose=()=>{const accepted=d.returnValue==='yes'&&(!options.code||field.value===options.code);field.value='';resolve(accepted);};
  $('rc3-cancel').onclick=()=>d.close('no');ok.onclick=()=>{if(!ok.disabled)d.close('yes');};d.oncancel=e=>{e.preventDefault();d.close('no');};d.returnValue='no';d.showModal();(options.code?field:options.closeOnly?ok:$('rc3-cancel')).focus();
 });
}
function rc3Notice(message){$('sync-status').textContent=message;}
function scanStatus(message){const el=$('rc31-scan-status');el.textContent=message;el.hidden=!message;}

function msg(text='',error=false){$('message').textContent=text;$('message').className=error?'error rc88-notice':'info rc88-notice';$('message').setAttribute('role',error?'alert':'status');$('message').hidden=!text;}
async function request(path,body,method='POST',auth=true){if(auth&&staff&&!path.startsWith('/auth/v1/logout'))await ensureSession();const headers={apikey:key,Accept:'application/json'};if(auth){if(!token)throw Error('Chưa đăng nhập');headers.Authorization='Bearer '+token;}if(body!==undefined)headers['Content-Type']='application/json';let r;try{r=await fetch(BASE+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(25000)});}catch{throw Error('Không kết nối được Supabase hoặc yêu cầu quá thời gian. Kiểm tra Internet và thử lại.');}let data=null;try{data=await r.json();}catch{}if(!r.ok){const code=String(data?.error_code||data?.code||'');const reason=String(data?.message||'');const known={REJOIN_INVALID:'Yêu cầu cũ không đủ điều kiện khôi phục. Kiểm tra phiên và quyền đã cấp.',VOTER_SESSION_MISSING:'Đại biểu đã đăng xuất hoặc phiên không còn hiệu lực. Làm mới danh sách.',VOTER_IDENTITY_INVALID:'Tài khoản đại biểu không còn hợp lệ.',BATCH_COUNT_CHANGED:'Số yêu cầu hợp lệ hoặc số suất đã thay đổi. Chưa duyệt nhóm.',BATCH_REQUEST_CHANGED:'Có yêu cầu không còn hợp lệ. Chưa duyệt nhóm.',INVALID_BATCH:'Danh sách duyệt đồng thời không hợp lệ.',INVALID_STATE:'Trạng thái phòng không còn phù hợp. Cập nhật phòng trước khi thao tác.',INVALID_TARGET_STATE:'Không thể chuyển sang trạng thái yêu cầu.',ELECTION_NOT_FOUND:'Không tìm thấy phòng.',ELECTION_ARCHIVED:'Phòng đã lưu trữ, không thể điều hành.',QR_INVALID:'Mã QR không còn hiệu lực.',INVALID_TRANSFER:'Yêu cầu chuyển quyền không hợp lệ.',TRANSFER_CONFLICT:'Trạng thái chuyển quyền đã thay đổi. Cập nhật phòng.',OLD_REQUEST_NOT_FOUND:'Không tìm thấy yêu cầu cũ.',NEW_REQUEST_NOT_FOUND:'Không tìm thấy yêu cầu mới.',NEW_SESSION_INVALID:'Phiên thiết bị mới không còn hợp lệ.',CREDENTIAL_INVALID:'Quyền bỏ phiếu không hợp lệ.',NO_VOTER_SLOT_AVAILABLE:'Đã đủ số đại biểu. Không còn suất bỏ phiếu.',REQUEST_ALREADY_DECIDED:'Yêu cầu đã được xử lý. Hãy cập nhật phòng.',DISPLAY_REF_MISMATCH:'Mã nhận diện không khớp.',REQUEST_NOT_FOUND:'Không tìm thấy yêu cầu.',ACCESS_DENIED:'Không có quyền thực hiện.',INVALID_ACTION:'Thao tác không hợp lệ.',ROOM_NOT_APPROVED:'Phòng chưa được phê duyệt dọn.',RETAINED_ROOM:'Hồ sơ đã lưu, không được dọn.',HAS_BALLOTS:'Phòng đã có phiếu bầu. Không được dọn.',SESSION_INVALID:'Phiên đăng nhập không còn hợp lệ. Vui lòng đăng nhập lại.',ROOM_NOT_ELIGIBLE:'Phòng không đủ điều kiện dọn.',PREVIEW_CHANGED:'Dữ liệu đã thay đổi. Hãy xem trước lại.',CONFIRMATION_REQUIRED:'Xác nhận mã phòng không đúng.'};const translated=Object.hasOwn(known,reason)?known[reason]:r.status===409?'Trạng thái đã thay đổi. Cập nhật phòng trước khi thử lại.':r.status===429?'Quá nhiều yêu cầu. Vui lòng thử lại sau.':r.status===403?'Không có quyền thực hiện.':r.status===401?'Không xác thực được tài khoản hoặc phiên đăng nhập.':r.status>=500?'Máy chủ chưa xác nhận kết quả. Kiểm tra trạng thái trước khi thao tác lại.':'Máy chủ từ chối yêu cầu. Kiểm tra thông tin và cập nhật phòng.';const e=new Error((translated?translated+' ':'')+`HTTP ${r.status}${/^[a-zA-Z0-9_]+$/.test(code)?' · '+code:''}`);e.status=reason==='SESSION_INVALID'&&auth?401:r.status;e.serverReason=reason;throw e;}return data;}
function takeAdmin(s){if(typeof s?.access_token!=='string'||!s.access_token)throw Error('Phản hồi đăng nhập không hợp lệ');token=s.access_token;refreshToken=typeof s.refresh_token==='string'?s.refresh_token:'';expiresAt=Number(s.expires_at)||Date.now()/1000+Number(s.expires_in||3600);}
function expired(){const e=Error('Phiên đã hết hạn hoặc không hợp lệ. Đăng nhập lại.');e.status=401;return e;}
async function ensureSession(){if(Date.now()-lastActivity>=IDLE_MS)throw expired();if(refreshTask)return refreshTask;if(expiresAt-Date.now()/1000>=90)return;if(!refreshToken)throw expired();const old=refreshToken;refreshTask=(async()=>{try{const next=await request('/auth/v1/token?grant_type=refresh_token',{refresh_token:old},'POST',false);if(typeof next?.refresh_token!=='string'||!next.refresh_token)throw expired();if(refreshToken!==old||!staff)throw expired();takeAdmin(next);}catch(e){if([400,401,403].includes(e.status))throw expired();throw e;}finally{refreshTask=null;}})();return refreshTask;}
function rememberRoom(){if(staff&&uuid(chosen))resumeRoom={id:chosen,user:staff.user_id};}
function expireAdmin(){rememberRoom();clear();msg('Phiên đã hết hạn hoặc không hợp lệ. Đăng nhập lại.',true);}
for(const ev of ['pointerdown','keydown','touchstart'])document.addEventListener(ev,e=>{if(e.isTrusted&&staff&&Date.now()-lastActivity<IDLE_MS)lastActivity=Date.now();},{passive:true});
const allowed=new Set(['v21_my_staff','v21_list_elections','v21_get_election','v21_get_results','v21_create_election','v21_prepare_election','v21_manage_qr','v21_list_join_requests','v21_decide_join_request','v21_approve_join_batch','v21_issue_rejoin','v21_transfer_credential','v21_set_voting_state','v21_room_retention','v21_list_retained_rooms','v21_cleanup_preview','v21_cleanup_gate','v21_discard_simulation_room']);
async function rpc(name,args={}){if(!allowed.has(name))throw Error('RPC không được hỗ trợ');return request('/rest/v1/rpc/'+name,args);}
async function logoutRemote(){if(token)await request('/auth/v1/logout?scope=local',undefined);}
function clear(){rc83CatalogAt=null;$('rc83-overview').open=true;for(const id of ['rc83-status-chart','rc83-total-progress','rc83-recent-list'])$(id).replaceChildren();setText($('rc83-catalog-time'),'Chưa tải danh sách.');scanStatus('');resetOps();$('auto-refresh').checked=false;$('sync-status').textContent='';token='';refreshToken='';expiresAt=0;key='';staff=null;items=[];total=0;offset=0;chosen=null;$('dashboard').hidden=true;$('login').hidden=false;$('staff').textContent='';$('rooms').replaceChildren();$('stats').replaceChildren();$('detail').innerHTML=emptyDetail;$('password').value='';$('key').value='';$('filter').value='';$('room-search').value='';roomView='active';hiddenRooms=new Set();savedRooms=new Set();legacySaved=new Set();retentionReady=false;setCollapsed(false);}
async function run(fn){if(busy)return;foregroundEpoch++;busy=true;msg('Đang kết nối…');document.body.setAttribute('aria-busy','true');$('dashboard').inert=true;$('login').inert=true;try{await fn();msg();}catch(e){if(e.status===401&&staff){expireAdmin();}else msg(e.message||'Có lỗi xảy ra.',true);}finally{busy=false;$('dashboard').inert=false;$('login').inert=false;document.body.removeAttribute('aria-busy');}}
$('login-form').addEventListener('submit',ev=>{ev.preventDefault();run(async()=>{key=configuredKey;if(!/^sb_publishable_[A-Za-z0-9_-]{1,180}$/.test(key)){key='';$('key').value='';throw Error('Chỉ chấp nhận Publishable Key có tiền tố sb_publishable_. Không gửi yêu cầu.');}const password=$('password').value;const email=$('email').value.trim();$('password').value='';$('key').value='';try{const session=await request('/auth/v1/token?grant_type=password',{email,password},'POST',false);takeAdmin(session);lastActivity=Date.now();const user=await request('/auth/v1/user',undefined,'GET');const profile=await rpc('v21_my_staff');if(user?.is_anonymous!==false||profile?.authorized!==true||profile?.is_active!==true||profile?.user_id!==user.id)throw Error('Tài khoản không có quyền quản trị.');staff=profile;loadHidden();loadLegacySaved();$('auto-refresh').checked=true;$('new-room').hidden=profile.system_role!=='super_admin';$('staff').textContent=`${profile.display_name||'Quản trị viên'} · ${profile.system_role}`;$('login').hidden=true;$('dashboard').hidden=false;await loadRooms();const restore=resumeRoom;resumeRoom=null;if(restore?.user===profile.user_id&&uuid(restore.id)){try{const r=items.find(x=>x.election_id===restore.id);if(r)switchView(roomGroup(r));await openRoom(restore.id);}catch(e){if(e.status===401)throw e;setText($('sync-status'),'Đăng nhập lại thành công; hãy chọn phòng cần điều hành.');}}}catch(e){try{await logoutRemote();}catch{}clear();throw e;}});});
$('logout').addEventListener('click',()=>run(async()=>{resumeRoom=null;try{await logoutRemote();}catch{clear();throw Error('Đã xóa phiên trên trang, nhưng chưa xác nhận đăng xuất máy chủ.');}clear();}));
const htmlCache=new WeakMap();
function setHTML(el,html){if(htmlCache.get(el)!==html||!el.hasChildNodes()){el.innerHTML=html;htmlCache.set(el,html);}}
function setText(el,value){if(el.textContent!==String(value))el.textContent=value;}
// Dashboard preferences are local only, not server-side archive or authorization.
function hiddenKey(){return 'baucu.dashboard.hidden.v1:'+staff?.user_id;}
function loadHidden(){try{const value=JSON.parse(localStorage.getItem(hiddenKey())||'[]');hiddenRooms=new Set(Array.isArray(value)?value.filter(uuid):[]);}catch{hiddenRooms=new Set();}}
function saveHidden(next){try{localStorage.setItem(hiddenKey(),JSON.stringify([...next]));hiddenRooms=next;return true;}catch{msg('Không lưu được tùy chọn ẩn trên trình duyệt này.',true);return false;}}
function savedKey(){return 'baucu.dashboard.saved.v1:'+staff?.user_id;}
function loadLegacySaved(){try{const value=JSON.parse(localStorage.getItem(savedKey())||'[]');legacySaved=new Set(Array.isArray(value)?value.filter(uuid):[]);}catch{legacySaved=new Set();}}
function canReview(r){return !!r&&uuid(r.election_id)&&typeof r.title==='string'&&r.title.startsWith('TEST V21 ')&&r.title.endsWith(' - '+r.election_id.slice(0,8))&&staff?.system_role==='super_admin';}
function canRetain(r){return canReview(r)&&r.status==='closed'&&!r.archived_at;}
async function syncSaved(){retentionReady=false;if(staff?.system_role!=='super_admin')return;try{const out=await rpc('v21_list_retained_rooms');if(out?.ok!==true||!Array.isArray(out.items)||!out.items.every(uuid))throw Error('Danh sách lưu không hợp lệ');savedRooms=new Set(out.items);retentionReady=true;}catch(e){if(e.status===401)throw e;}}
function legacyPending(id){return legacySaved.has(id)&&!savedRooms.has(id);}
function forgetLegacy(id){legacySaved.delete(id);try{localStorage.setItem(savedKey(),JSON.stringify([...legacySaved]));}catch{}}
async function resolveLegacy(ids){
    if(!staff||!retentionReady||staff.system_role!=='super_admin')throw Error('Chưa xác minh hồ sơ máy chủ. Hãy làm mới.');
    await syncSaved();
    renderRooms();
    if(chosen){const r=items.find(x=>x.election_id===chosen);if(r)updateRetentionPanel(r);}
    if(!retentionReady)throw Error('Không đọc được dấu lưu máy chủ. Không thay đổi dấu cũ.');
    let stored;
    try{stored=JSON.parse(localStorage.getItem(savedKey())||'[]');if(!Array.isArray(stored)||!stored.every(uuid))throw Error();}catch{throw Error('Không đọc được dấu lưu cũ trên trình duyệt.');}
    const old=new Set(stored), targets=[...new Set(ids)].filter(id=>old.has(id)&&!savedRooms.has(id)&&canRetain(items.find(r=>r.election_id===id)));
    if(!targets.length){legacySaved=old;renderRooms();if(chosen&&activeRoom)updateRetentionPanel(activeRoom);return;}
    const codes=targets.map(id=>id.slice(0,8)).join(', ');
    if(!await rc3Dialog(`Bỏ ${targets.length} dấu lưu cũ trên trình duyệt?\nMã phòng: ${codes}\nKhông xóa phòng, phiếu hoặc dấu lưu trên Supabase. Chỉ chọn nếu không cần giữ các hồ sơ này.`))return;
    try{const next=stored.filter(id=>!targets.includes(id));localStorage.setItem(savedKey(),JSON.stringify(next));legacySaved=new Set(next);}catch{throw Error('Không ghi được tùy chọn trình duyệt. Không thay đổi dữ liệu máy chủ.');}
    renderRooms();if(chosen){const r=items.find(x=>x.election_id===chosen);if(r)updateRetentionPanel(r);}
}
async function changeSaved(id){const r=items.find(x=>x.election_id===id);if(!retentionReady||!canRetain(r))throw Error('Chưa đủ điều kiện cập nhật dấu lưu. Làm mới danh sách.');const old=savedRooms.has(id),action=old?'unmark':'save';if(!await rc3Dialog(old?`Bỏ dấu lưu hồ sơ ${id.slice(0,8)}? Phòng và phiếu vẫn được giữ nguyên, nhưng dấu bảo vệ sẽ bị gỡ. Nhập ${id.slice(0,8)} để xác nhận.`:'Lưu hồ sơ trên máy chủ để bảo vệ khỏi thao tác dọn?',{button:old?'Bỏ dấu lưu':'Lưu hồ sơ',code:old?id.slice(0,8):undefined,title:old?'Xác nhận bỏ dấu lưu':'Lưu hồ sơ máy chủ'}))return;try{const out=await rpc('v21_room_retention',{p_election_id:id,p_action:action});if(out?.ok!==true||out.election_id!==id||out.saved!==!old)throw Error('Chưa xác nhận kết quả lưu.');forgetLegacy(id);await syncSaved();if(!retentionReady)throw Error('Chưa xác nhận danh sách mới. Hãy làm mới.');renderRooms();if(chosen===id)updateRetentionPanel(r);rc3Notice(old?'Đã bỏ dấu lưu; không xóa dữ liệu.':'Đã lưu hồ sơ trên máy chủ.');}catch(e){retentionReady=false;renderRooms();if(chosen===id)updateRetentionPanel(r);throw e;}}
function canHide(r){return !r.archived_at&&r.status!=='open'&&!savedRooms.has(r.election_id)&&!legacyPending(r.election_id)&&(r.status==='closed'||!ownRoom(r));}
function isHiddenRoom(r){return !!r.archived_at||(canHide(r)&&hiddenRooms.has(r.election_id));}
function roomGroup(r){return isHiddenRoom(r)?'hidden':r.status==='closed'?(savedRooms.has(r.election_id)?'saved':'history'):'active';}
const cleanupLabels={elections:'Phòng',candidates:'Ứng viên',members:'Phân quyền phòng',requests:'Yêu cầu tham gia',qr_links:'Smart QR',credentials:'Quyền bỏ phiếu',slots:'Suất bỏ phiếu',ballots:'Phiếu mô phỏng',audit_events:'Nhật ký'};
const cleanupReasons={RETAINED:'Hồ sơ đã lưu – được bảo vệ.',ARCHIVED:'Phòng đã lưu trữ – chỉ đọc.',ROOM_NOT_CLOSED:'Phòng chưa khóa – không đủ điều kiện.',HAS_BALLOTS:'Phòng đã phát sinh phiếu bầu – được bảo vệ, không được dọn.',REVIEW_ONLY:'Phòng đã khóa, chưa lưu.'};
// RC2: the server approval gate is separate from the SQL25 read-only preview.
function cleanupCounts(out,id){
 const keys=Object.keys(cleanupLabels),c=out?.counts;
 if(out?.ok!==true||out.election_id!==id||out.can_delete!==false||typeof out.saved_on_server!=='boolean'||!Object.hasOwn(cleanupReasons,out.reason)||!c||Object.keys(c).length!==keys.length||!keys.every(k=>Number.isSafeInteger(c[k])&&c[k]>=0)||c.elections!==1||keys.reduce((n,k)=>n+c[k],0)!==out.total_room_records)throw Error('Phản hồi xem trước không hợp lệ. Không thực hiện dọn.');
 return c;
}
function sameCounts(a,b){return Object.keys(cleanupLabels).every(k=>a?.[k]===b?.[k]);}
function localCleanupAllowed(r,requireChosen=true){
 // Fail closed if browser marks are unreadable; reload them on every decision.
 let stored;try{stored=JSON.parse(localStorage.getItem(savedKey())||'[]');if(!Array.isArray(stored)||!stored.every(uuid))return false;}catch{return false;}
 return retentionReady&&canRetain(r)&&(!requireChosen||chosen===r.election_id)&&!savedRooms.has(r.election_id)&&!stored.some(id=>!savedRooms.has(id));
}
async function readCleanupGate(id){const g=await rpc('v21_cleanup_gate',{p_election_id:id});if(g?.ok!==true||g.election_id!==id||typeof g.approved!=='boolean')throw Error('Không xác minh được phê duyệt máy chủ.');return g.approved;}
async function discardRoom(r,preview){
 const id=r.election_id,button=$('discard-room');if(button)button.disabled=true;
 // Refresh independently before confirmation. Never retry a deletion automatically.
 await syncSaved();renderRooms();if(!localCleanupAllowed(r)){updateRetentionPanel(r);throw Error('Hồ sơ đã lưu, còn dấu lưu cũ hoặc chưa đồng bộ. Không dọn.');}
 const fresh=await rpc('v21_cleanup_preview',{p_election_id:id});const counts=cleanupCounts(fresh,id);
 if(counts.ballots!==0||fresh.reason==='HAS_BALLOTS'){updateRetentionPanel(r);throw Error('Phòng đã có phiếu bầu. Không được dọn.');}
 if(fresh.reason!=='REVIEW_ONLY'||fresh.saved_on_server||fresh.total_room_records!==preview.total_room_records||!sameCounts(counts,preview.counts)||!await readCleanupGate(id)){updateRetentionPanel(r);throw Error('Điều kiện hoặc dữ liệu đã đổi. Xem trước lại.');}
 const code=id.slice(0,8);
 if(!await rc3Dialog(`Phòng MÔ PHỎNG: ${r.title}\nMã: ${code} · ${fresh.total_room_records} bản ghi · ${counts.ballots} phiếu.\nNếu cần giữ báo cáo, chọn Hủy và xuất tệp trước. Không thể hoàn tác.\nNhập chính xác ${code} để xác nhận.`,{title:'Kết thúc không lưu',code,button:'Dọn vĩnh viễn'})){updateRetentionPanel(r);rc3Notice('Đã hủy. Không xóa dữ liệu.');return;}
 // Revalidate after user interaction, in addition to the atomic server guard.
 await syncSaved();if(!localCleanupAllowed(r)){updateRetentionPanel(r);throw Error('Hồ sơ hoặc dấu lưu đã thay đổi. Không dọn.');}
 const after=await rpc('v21_cleanup_preview',{p_election_id:id});if(after.reason!=='REVIEW_ONLY'||after.saved_on_server||cleanupCounts(after,id).ballots!==0||!sameCounts(cleanupCounts(after,id),counts)||!await readCleanupGate(id)){updateRetentionPanel(r);throw Error('Dữ liệu hoặc phê duyệt đã thay đổi. Xem trước lại.');}
 if(!localCleanupAllowed(r)){updateRetentionPanel(r);throw Error('Dấu lưu trên trình duyệt đã thay đổi. Không dọn.');}
 try{
  const out=await rpc('v21_discard_simulation_room',{p_election_id:id,p_confirmation:'DISCARD SIMULATION '+id,p_expected_counts:counts});
  if(out?.ok!==true||out.election_id!==id||out.deleted_room_records!==fresh.total_room_records||!sameCounts(out.deleted_counts,counts))throw Error('Phản hồi dọn chưa xác định.');
 }catch(e){updateRetentionPanel(r);if(e.status===401)throw e;throw Error('Chưa xác nhận dọn thành công. '+e.message+' Hãy nhấn Làm mới và kiểm tra danh sách trước khi thao tác tiếp.');}
 try{await loadRooms();if(items.some(x=>x.election_id===id))throw Error('Phòng vẫn xuất hiện trong danh sách.');switchView('history');$('sync-status').textContent='Đã dọn phòng mô phỏng '+code+' · '+fmt(fresh.total_room_records)+' bản ghi. Không dọn phòng khác.';}
 catch(e){if(e.status===401)throw e;chosen=null;resetOps();$('detail').innerHTML=emptyDetail;retentionReady=false;renderRooms();throw Error('Máy chủ đã xác nhận dọn phòng '+code+'; chưa làm mới được danh sách. Nhấn Làm mới, không gửi lại yêu cầu.');}
}
function updateRetentionPanel(r){
 const el=$('retention-panel');if(!el)return;const id=r.election_id;
 el.innerHTML=`<h3>Quản lý hồ sơ máy chủ</h3><p class="muted">${!retentionReady?'Chưa xác minh dấu lưu. Hãy làm mới danh sách.':savedRooms.has(id)?'Đã lưu trên Supabase.':legacyPending(id)?'Dấu lưu cũ chưa có trên máy chủ. Chọn Lưu hồ sơ để chuyển dấu hoặc Bỏ dấu lưu cũ nếu không cần giữ.':'Chưa đánh dấu lưu trên máy chủ.'}</p><div class="actions">${canRetain(r)?`<button id="retention-mark" class="secondary" ${retentionReady?'':'disabled'}>${savedRooms.has(id)?'Bỏ dấu lưu máy chủ':'Lưu hồ sơ máy chủ'}</button>`:''}${canRetain(r)&&legacyPending(id)?`<button id="resolve-legacy" class="secondary" ${retentionReady?'':'disabled'}>Bỏ dấu lưu cũ (không xóa phòng)</button>`:''}<button id="cleanup-preview" class="secondary" ${retentionReady?'':'disabled'}>Xem trước dữ liệu cần dọn</button><button id="discard-room" class="danger" disabled>Kết thúc không lưu</button></div><p class="muted">Chỉ dọn phòng mô phỏng đã khóa, không có phiếu và được phê duyệt riêng trên máy chủ. Phòng có phiếu luôn được bảo vệ. Nếu cần giữ báo cáo, chọn Xem kết quả kiểm phiếu và xuất tệp trước.</p><div id="cleanup-preview-result" role="status"></div>`;
 if($('retention-mark'))$('retention-mark').onclick=()=>run(()=>changeSaved(id));if($('resolve-legacy'))$('resolve-legacy').onclick=()=>run(()=>resolveLegacy([id]));
 $('cleanup-preview').onclick=()=>run(async()=>{
  $('discard-room').disabled=true;$('discard-room').onclick=null;$('cleanup-preview-result').textContent='';
  await syncSaved();renderRooms();if(!retentionReady)throw Error('Không đọc được dấu lưu máy chủ. Không dọn.');
  const out=await rpc('v21_cleanup_preview',{p_election_id:id});if(chosen!==id)return;const counts=cleanupCounts(out,id),keys=Object.keys(cleanupLabels);
  let allowed=false,reason='Chưa được phép dọn.';
  if(out.reason==='REVIEW_ONLY'&&counts.ballots===0&&!out.saved_on_server&&localCleanupAllowed(r)){try{allowed=await readCleanupGate(id);reason=allowed?'Máy chủ đã phê duyệt riêng. Kiểm tra báo cáo trước khi dọn.':'Phòng chưa được phê duyệt dọn.';}catch(e){if(e.status===401)throw e;reason='Không xác minh được phê duyệt. Không dọn.';}}
  else if(counts.ballots>0)reason='Có '+fmt(counts.ballots)+' phiếu. Không dọn.';
  else if(out.reason==='REVIEW_ONLY')reason='Chưa đồng bộ hoặc còn dấu lưu cũ. Không dọn.';
  $('cleanup-preview-result').innerHTML=`<div class="notice">${esc(cleanupReasons[out.reason])} ${esc(reason)}</div><div class="table-wrap"><table><thead><tr><th>Loại bản ghi</th><th>Số lượng</th></tr></thead><tbody>${keys.map(k=>`<tr><td>${esc(cleanupLabels[k])}</td><td>${fmt(counts[k])}</td></tr>`).join('')}</tbody></table></div><p><strong>Tổng: ${fmt(out.total_room_records)} bản ghi</strong></p>`;
  if(allowed&&counts.ballots===0&&localCleanupAllowed(r)){$('discard-room').disabled=false;$('discard-room').onclick=()=>run(()=>discardRoom(r,out));}
 });
}
function normalize(s){return String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d').replace(/Đ/g,'D').toLowerCase().trim();}
function filteredRooms(){const q=normalize($('room-search').value),f=$('filter').value;return items.filter(r=>roomGroup(r)===roomView&&(!f||r.status===f)&&(!q||normalize(r.title+' '+r.election_id).includes(q)));}
function setCollapsed(value){collapsed=value;$('room-sidebar').hidden=value;$('dashboard').querySelector('.workspace').classList.toggle('sidebar-collapsed',value);$('toggle-sidebar').setAttribute('aria-expanded',String(!value));$('toggle-sidebar').textContent=value?'› Hiện danh sách':'‹ Thu gọn danh sách';}
$('toggle-sidebar').addEventListener('click',()=>setCollapsed(!collapsed));
$('hide-unsaved').addEventListener('click',()=>run(async()=>{if(!staff||!retentionReady||roomView!=='history')return;const rows=items.filter(r=>roomGroup(r)==='history'&&canHide(r));if(!rows.length)return;if(!await rc3Dialog('Ẩn '+rows.length+' phòng đã khóa chưa được đánh dấu lưu trên máy chủ? Dữ liệu máy chủ không bị xóa. Có thể hiện lại từng phòng.'))return;const next=new Set(hiddenRooms);rows.forEach(r=>next.add(r.election_id));if(saveHidden(next)){renderRooms();rc3Notice('Đã ẩn trên trình duyệt; không xóa dữ liệu máy chủ.');}}));
$('resolve-legacy-all').addEventListener('click',()=>run(()=>resolveLegacy(items.filter(r=>canRetain(r)&&legacyPending(r.election_id)).map(r=>r.election_id))));

async function rc31Review(r){
 const id=r.election_id;
 if(!localCleanupAllowed(r,false))return {r,reason:'Giữ lại: không đủ điều kiện cục bộ, dấu lưu hoặc chưa đồng bộ.'};
 const out=await rpc('v21_cleanup_preview',{p_election_id:id}),counts=cleanupCounts(out,id);
 if(out.saved_on_server||out.reason==='RETAINED')return {r,reason:'Giữ lại: hồ sơ đã lưu.'};
 if(counts.ballots!==0||out.reason==='HAS_BALLOTS')return {r,reason:`Giữ lại: có ${fmt(counts.ballots)} phiếu. Không được dọn.`};
 if(out.reason!=='REVIEW_ONLY')return {r,reason:'Giữ lại: '+cleanupReasons[out.reason]};
 if(!await readCleanupGate(id))return {r,reason:'Giữ lại: không phiếu nhưng chưa được máy chủ phê duyệt dọn.'};
 return {r,reason:`Đủ điều kiện: 0 phiếu · ${fmt(out.total_room_records)} bản ghi · đã được phê duyệt.`,target:{r,counts,total:out.total_room_records}};
}
async function rc3Check(r){return (await rc31Review(r)).target||null;}
async function rc3Bulk(){
 if(staff?.system_role!=='super_admin'||roomView!=='history')return;
 scanStatus('Đang xác minh hồ sơ đã lưu…');
 const reviews=[];let rows=[],targets=[];
 try{
  await syncSaved();if(!retentionReady)throw Error('Chưa xác minh hồ sơ lưu.');
  renderRooms();
  rows=filteredRooms();
  for(const r of rows){scanStatus(`Đang rà soát ${reviews.length+1}/${rows.length} · ${r.election_id.slice(0,8)}…`);reviews.push(await rc31Review(r));}
  targets=reviews.filter(x=>x.target).map(x=>x.target);
 }catch(e){
  scanStatus(`Rà soát bị dừng sau ${reviews.length}/${rows.length} phòng. Không dọn dữ liệu. ${e.message}`);
  if(e.status===401)throw e;
  await rc3Dialog(`Rà soát chưa hoàn tất. Không phòng nào được phép dọn trong lượt này. ${e.message}`,{title:'Rà soát bị gián đoạn',results:reviews,closeOnly:true,button:'Đóng'});return;
 }
 const summary=`Đã rà soát ${rows.length}/${rows.length} phòng trong bộ lọc Chưa lưu · Đủ điều kiện: ${targets.length} · Giữ lại: ${rows.length-targets.length}.`;
 scanStatus(summary);rc3Notice(summary);
 if(!targets.length){await rc3Dialog(summary+'\nKhông có phòng đủ điều kiện dọn hàng loạt. Không xóa dữ liệu.',{title:'Kết quả rà soát dữ liệu',results:reviews,closeOnly:true,button:'Đóng'});return;}
 const phrase='DON '+targets.length;
 if(!await rc3Dialog(summary+`\nChỉ dọn phòng đã được phê duyệt riêng, không có phiếu. Nhập ${phrase} để xác nhận. Không thể hoàn tác.`,{title:'Kết quả rà soát – xác nhận dọn nhóm',results:reviews,code:phrase,button:'Dọn nhóm đã liệt kê'})){scanStatus(summary+' Đã hủy. Không xóa dữ liệu.');rc3Notice('Đã hủy thao tác. Không xóa dữ liệu.');return;}
 let done=0;
 try{
  for(const t of targets){
   scanStatus(`Đang xác minh và dọn ${done+1}/${targets.length} · ${t.r.election_id.slice(0,8)}…`);
   await syncSaved();const fresh=await rc3Check(t.r);
   if(!fresh||fresh.counts.ballots!==0||!sameCounts(fresh.counts,t.counts)||fresh.total!==t.total||!localCleanupAllowed(t.r,false))throw Error('Điều kiện phòng '+t.r.election_id.slice(0,8)+' đã đổi.');
   const id=t.r.election_id,out=await rpc('v21_discard_simulation_room',{p_election_id:id,p_confirmation:'DISCARD SIMULATION '+id,p_expected_counts:t.counts});
   if(out?.ok!==true||out.election_id!==id||out.deleted_room_records!==t.total||!sameCounts(out.deleted_counts,t.counts))throw Error('Phản hồi chưa xác định cho '+id.slice(0,8));
   done++;
  }
 }catch(e){retentionReady=false;renderRooms();const m=`Đã xác nhận dọn ${done}/${targets.length} phòng; dừng nhóm. Nhấn Làm mới, không tự gửi lại.`;scanStatus(m);rc3Notice(m);if(e.status===401)throw e;await rc3Dialog(m+' '+e.message,{title:'Dọn nhóm bị gián đoạn',closeOnly:true,button:'Đóng'});throw Error('Dừng dọn nhóm: '+e.message+' Kiểm tra danh sách trước khi tiếp tục.');}
 try{await loadRooms();if(targets.some(t=>items.some(r=>r.election_id===t.r.election_id)))throw Error('Phòng vẫn xuất hiện trong danh sách.');switchView('history');const m=`Đã xác nhận dọn ${done} phòng mô phỏng không phiếu; phòng khác không được gửi lệnh dọn.`;scanStatus(m);rc3Notice(m);}catch(e){if(e.status===401)throw e;retentionReady=false;renderRooms();const m=`Đã xác nhận dọn ${done} phòng, nhưng chưa xác minh lại danh sách. Nhấn Làm mới; không gửi lại.`;scanStatus(m);throw Error(m);}
}
$('rc3-bulk').addEventListener('click',()=>run(rc3Bulk));

function renderRooms(){rc83RenderOverview();const counts={active:0,history:0,saved:0,hidden:0};items.forEach(r=>counts[roomGroup(r)]++);for(const v of Object.keys(counts)){$('count-'+v).textContent=fmt(counts[v]);document.querySelector('[data-view="'+v+'"]').setAttribute('aria-pressed',String(roomView===v));}setHTML($('stats'),metric('Tổng phòng đọc được',fmt(total))+metric('Phòng đang mở / chờ / nháp',fmt(items.filter(r=>!r.archived_at&&r.status!=='closed').length))+metric('Đại biểu đã duyệt · tất cả',fmt(items.reduce((s,r)=>s+Number(r.approved_count||0),0)))+metric('Phiếu đã nhận · tất cả',fmt(items.reduce((s,r)=>s+Number(r.submitted_count||0),0))));$('resolve-legacy-all').hidden=roomView!=='history'||!items.some(r=>canRetain(r)&&legacyPending(r.election_id));$('resolve-legacy-all').disabled=!retentionReady;$('hide-unsaved').hidden=roomView!=='history'||!counts.history;$('hide-unsaved').disabled=!retentionReady||!items.some(r=>roomGroup(r)==='history'&&canHide(r));$('rc3-bulk').hidden=roomView!=='history'||staff?.system_role!=='super_admin';$('rc3-bulk').disabled=!retentionReady;setText($('rc3-summary'),`Đã lưu: ${items.filter(r=>savedRooms.has(r.election_id)).length} · Đã khóa chưa lưu: ${items.filter(r=>r.status==='closed'&&!r.archived_at&&!savedRooms.has(r.election_id)).length} · Phòng chờ: ${items.filter(r=>r.status==='waiting'&&!r.archived_at).length}`);const filtered=filteredRooms();offset=Math.min(offset,Math.max(0,Math.floor((filtered.length-1)/PAGE)*PAGE));const visible=filtered.slice(offset,offset+PAGE);setText($('pagination'),visible.length?`${offset+1}–${offset+visible.length} / ${filtered.length} phòng`:'0 phòng phù hợp');setText($('retention-status'),staff?.system_role!=='super_admin'?'Chế độ chỉ đọc hồ sơ.':!retentionReady?'Chưa xác minh danh sách lưu từ máy chủ. Nhấn Làm mới.':`Dấu lưu máy chủ: ${fmt(savedRooms.size)} · Chưa đồng bộ từ Beta 1.1: ${fmt([...legacySaved].filter(id=>!savedRooms.has(id)).length)}`);setText($('view-note'),roomView==='hidden'?'Ẩn trên trình duyệt này; phòng lưu trữ máy chủ chỉ đọc.':roomView==='history'?'Phòng đã khóa chưa được đánh dấu lưu. Dữ liệu vẫn nằm trên máy chủ.':roomView==='saved'?'Hồ sơ đã đánh dấu lưu trên Supabase; xuất tệp để lưu độc lập.':'Chỉ hiện phòng chưa khóa; phòng cũ vẫn chỉ đọc.');$('selection-note').hidden=!chosen||filtered.some(r=>r.election_id===chosen);$('prev').disabled=offset===0;$('next').disabled=offset+visible.length>=filtered.length;setHTML($('rooms'),visible.length?visible.map(r=>`<div class="room-entry"><button class="room ${chosen===r.election_id?'active':''}" data-room="${esc(r.election_id)}" ${chosen===r.election_id?'aria-current="true"':''}><strong>${esc(r.title)}</strong><span class="room-meta">${tag(r.status)}<span>${esc(r.election_id.slice(0,8))}</span></span><small>Đã duyệt ${fmt(r.approved_count)}/${fmt(r.voter_limit)} · Phiếu ${fmt(r.submitted_count)}</small></button>${canHide(r)?`<button class="room-visibility secondary" data-hide-room="${esc(r.election_id)}">${isHiddenRoom(r)?'Hiện lại':'Ẩn phòng'}</button>`:''}${canRetain(r)&&!isHiddenRoom(r)?`<button class="room-visibility secondary" data-save-room="${esc(r.election_id)}" ${retentionReady?'':'disabled'}>${savedRooms.has(r.election_id)?'Bỏ dấu lưu máy chủ':legacyPending(r.election_id)?'Đồng bộ dấu lưu':'Lưu hồ sơ máy chủ'}</button>`:''}${r.archived_at?'<small class="server-archive">Đã lưu trữ trên máy chủ</small>':''}</div>`).join(''):'<div class="empty-list">Không có phòng phù hợp.<br><small>Thử đổi nhóm phòng hoặc từ khóa.</small></div>');}
async function readRoomCatalog(){const rows=[],seen=new Set();let expected=null;for(let pos=0;;pos+=FETCH_PAGE){const r=await rpc('v21_list_elections',{p_status:null,p_include_archived:true,p_limit:FETCH_PAGE,p_offset:pos});if(r?.ok!==true||!Array.isArray(r.items)||!Number.isInteger(r.total)||r.total<0||r.total>1000||r.items.length!==Math.min(FETCH_PAGE,Math.max(0,r.total-pos))||(expected!==null&&expected!==r.total))throw Error('Danh sách phòng thay đổi hoặc vượt 1.000 phòng; hãy làm mới.');expected=r.total;for(const item of r.items){if(!uuid(item.election_id)||seen.has(item.election_id))throw Error('Danh sách phòng chưa nhất quán; hãy làm mới.');seen.add(item.election_id);rows.push(item);}if(rows.length===expected)return {ok:true,items:rows,total:expected};}}
async function loadRooms(){const res=await readRoomCatalog();await syncSaved();items=res.items;total=res.total;rc83CatalogAt=new Date().toISOString();chosen=null;resetOps();$('detail').innerHTML=emptyDetail;renderRooms();}
function switchView(view){roomView=view;$('filter').value='';$('room-search').value='';offset=0;renderRooms();}
document.querySelectorAll('[data-view]').forEach(b=>b.addEventListener('click',()=>switchView(b.dataset.view)));
for(const [id,event] of [['filter','change'],['room-search','input']])$(id).addEventListener(event,()=>{offset=0;renderRooms();});
$('refresh').addEventListener('click',()=>run(async()=>{const res=await readRoomCatalog();await syncSaved();items=res.items;total=res.total;rc83CatalogAt=new Date().toISOString();if(chosen&&!items.some(x=>x.election_id===chosen)){chosen=null;resetOps();$('detail').innerHTML=emptyDetail;}renderRooms();if(chosen&&activeRoom)await openRoom(chosen);}));$('prev').addEventListener('click',()=>{offset=Math.max(0,offset-PAGE);renderRooms();});$('next').addEventListener('click',()=>{offset+=PAGE;renderRooms();});
$('rooms').addEventListener('click',ev=>{if(busy||!staff)return;const mark=ev.target.closest('button[data-save-room]')?.dataset.saveRoom;if(mark){run(()=>changeSaved(mark));return;}const h=ev.target.closest('button[data-hide-room]')?.dataset.hideRoom;if(h){const r=items.find(x=>x.election_id===h);if(!r||!canHide(r))return;const next=new Set(hiddenRooms);if(next.has(h))next.delete(h);else next.add(h);if(saveHidden(next))renderRooms();return;}const id=ev.target.closest('button[data-room]')?.dataset.room;if(uuid(id)&&items.some(r=>r.election_id===id))run(()=>openRoom(id));});
async function openRoom(id,provided=null,providedJoins=null){const r=provided??await rpc('v21_get_election',{p_election_id:id});if(r?.ok!==true||r.election_id!==id||!Array.isArray(r.candidates))throw Error('Phản hồi chi tiết không hợp lệ');if(chosen!==id)resetOps();chosen=id;$('rc83-overview').open=false;renderRooms();$('detail').innerHTML=`<span class="eyebrow">CHI TIẾT PHÒNG</span><h2>${esc(r.title)}</h2>${tag(r.status)}<p class="muted">Tạo: ${esc(date(r.created_at))} · Mở: ${esc(date(r.opened_at))} · Khóa: ${esc(date(r.closed_at))}</p><div class="detail-metrics">${metric('Đại biểu đã duyệt',`${fmt(r.approved_count)}/${fmt(r.voter_limit)}`)}${metric('Phiếu đã nhận',`${fmt(r.submitted_count)}/${fmt(r.voter_limit)}`)}${metric('Chờ xét duyệt',fmt(r.pending_count))}</div><div id="rc83-room-progress" class="rc83-room-progress">${rc83RoomProgress(r)}</div><p>Quy tắc: <strong>${r.selection_rule==='exact'?'Chọn đúng':r.selection_rule==='at_most'?'Chọn tối đa':'Không xác định'} ${fmt(r.selection_limit)}</strong> · ${fmt(r.candidate_count)} ứng viên</p><div class="table-wrap"><table><thead><tr><th>STT</th><th>Họ và tên</th></tr></thead><tbody>${r.candidates.map(c=>`<tr><td>${esc(c.candidate_no)}</td><td>${esc(c.full_name)}</td></tr>`).join('')}</tbody></table></div><div class="subsection">${r.status==='closed'?'<button id="report-button" class="primary">Xem kết quả kiểm phiếu</button>':'<p class="muted">Chưa khóa phòng: không cung cấp kết quả kiểm phiếu.</p>'}</div><div id="report"></div>`;if(r.status==='closed')$('report-button').addEventListener('click',()=>run(()=>showReport(id)));await renderOps(r,providedJoins);if(canReview(r)){const p=document.createElement('section');p.id='retention-panel';p.className='subsection';$('detail').append(p);updateRetentionPanel(r);}}
const auditLabels={ELECTION_CREATED:'Tạo phòng',ELECTION_PREPARED:'Chuẩn bị phòng',JOIN_APPROVED:'Duyệt đại biểu',JOIN_REJECTED:'Từ chối đại biểu',SMART_QR_ISSUED:'Phát hành Smart QR',SMART_QR_REVOKED:'Thu hồi Smart QR',VOTING_OPENED:'Mở bỏ phiếu',VOTING_CLOSED:'Khóa bỏ phiếu',CREDENTIAL_TRANSFERRED:'Chuyển quyền thiết bị'};
async function showReport(id){const r=await rpc('v21_get_results',{p_election_id:id});if(r?.ok!==true||r.election_id!==id||r.status!=='closed'||r.count_consistency_ok!==true||!Array.isArray(r.results)||!Array.isArray(r.tie_groups)||r.winner_declared!==false)throw Error('Báo cáo không hợp lệ hoặc không nhất quán');if(chosen!==id)return;const el=$('report');el.className='report';el.innerHTML=`<span class="eyebrow">BÁO CÁO TỔNG HỢP · BẢN MÔ PHỎNG</span><h2>Kết quả kiểm phiếu</h2><div class="detail-metrics">${metric('Phiếu đã nhận',fmt(r.received))}${metric('Tỷ lệ tham gia',fmt(r.turnout_percentage)+'%')}${metric('Tổng lượt chọn',fmt(r.total_choices))}${metric('Phiếu trắng',fmt(r.blank_ballots))}${metric('Chưa nộp',fmt(r.not_submitted))}${metric('Quyền đã dùng',fmt(r.used_credentials))}</div><div class="table-wrap"><table><thead><tr><th>Hạng</th><th>STT</th><th>Ứng viên</th><th class="num">Phiếu</th><th class="num">Tỷ lệ</th></tr></thead><tbody>${r.results.map(c=>`<tr><td>${esc(c.rank)}</td><td>${esc(c.candidate_no)}</td><td>${esc(c.full_name)}</td><td class="num">${fmt(c.votes)}</td><td class="num">${fmt(c.percentage)}%</td></tr>`).join('')}</tbody></table></div>${r.has_ties?`<div class="notice">Đồng hạng: ${r.tie_groups.map(t=>`hạng ${esc(t.rank)} (STT ${esc(t.candidate_numbers.join(', '))})`).join('; ')}.</div>`:''}${BauCuReporting.boundaryTie(r)?`<div class="notice" role="status">${esc(BauCuReporting.boundaryTie(r))}</div>`:''}<p class="muted">Không tuyên bố người trúng cử. Tỷ lệ ứng viên tính trên số phiếu đã nhận.</p><h3>Nhật ký tổng hợp</h3><div class="table-wrap"><table><thead><tr><th>Sự kiện</th><th>Số lần</th></tr></thead><tbody>${(r.audit_summary||[]).map(a=>`<tr><td>${esc(auditLabels[a.event]||a.event)}</td><td>${fmt(a.count)}</td></tr>`).join('')}</tbody></table></div>`;BauCuReporting.mount(el,r,auditLabels,()=>!!staff&&chosen===id&&Date.now()-lastActivity<IDLE_MS,staff?.user_id||'');}

// Alpha 3: UI guard only; all authorization remains on the server.
const PREFIX='TEST V21 ALPHA3 - ';
let activeRoom=null, qrPreview=null, joinOffset=0, joinFilter='', joinRows=[];
const JPAGE=50;
let rc85Search='',rc85Ttl=30;
function rc85Clear(){rc85Search='';rc85Ttl=30;}
function resetOps(){activeRoom=null;qrPreview=null;joinOffset=0;joinFilter='pending';joinRows=[];rc85Clear();}
function ownRoom(r){return !!r&&uuid(r.election_id)&&typeof r.title==='string'&&r.title.startsWith(PREFIX)&&r.title.endsWith(' - '+r.election_id.slice(0,8))&&!r.archived_at&&staff?.system_role==='super_admin';}
function guard(id){if(chosen!==id||!ownRoom(activeRoom))throw Error('Chỉ điều hành phòng được hỗ trợ.');}
async function mutate(name,args){try{const out=await rpc(name,args);if(out?.ok!==true||out.election_id!==args.p_election_id)throw Error('Phản hồi không xác định.');return out;}catch(e){if(!e.status||e.status>=500)throw Error('Chưa xác định kết quả thao tác. Hãy làm mới, kiểm tra phòng trước khi thực hiện lại.');throw e;}}
async function refreshRoom(id){const saved=qrPreview;const oldOffset=joinOffset,oldFilter=joinFilter,oldSearch=rc85Search,oldTtl=rc85Ttl;await loadRooms();const r=items.find(x=>x.election_id===id);if(r&&roomGroup(r)!==roomView)switchView(roomGroup(r));qrPreview=saved;joinOffset=oldOffset;joinFilter=oldFilter;rc85Search=oldSearch;rc85Ttl=oldTtl;chosen=id;await openRoom(id);$('sync-status').textContent='Cập nhật: '+date(new Date().toISOString());}
$('new-room').addEventListener('click',()=>{if(busy||staff?.system_role!=='super_admin')return;$('rc83-overview').open=false;chosen=null;resetOps();renderRooms();$('detail').innerHTML=`<span class="eyebrow">PHÒNG MÔ PHỎNG MỚI</span><h2>Tạo phòng bầu cử</h2><form id="create-form" class="create-form"><label>Tên phòng thử nghiệm<input id="new-title" required maxlength="250" placeholder="Ví dụ: Hội nghị mô phỏng"></label><div class="form-grid"><label>Số đại biểu (tối đa 100)<input id="new-limit" required type="number" min="1" max="100" value="3"></label><label>Số ứng viên được chọn<input id="new-select" required type="number" min="1" max="500" value="2"></label><label>Quy tắc<select id="new-rule"><option value="exact">Chọn đúng</option><option value="at_most">Chọn tối đa</option></select></label></div><section class="rc84-import" aria-labelledby="rc84-title"><div class="rc84-heading"><div><span class="eyebrow">NHẬP DỮ LIỆU · EXCEL</span><h3 id="rc84-title">Nhập danh sách ứng viên</h3><p class="muted">Tối đa 500 ứng viên · .xlsx · 5 MB. Chỉ dùng dữ liệu giả định.</p></div><a class="rc84-download" href="RC8_4_MAU_UNG_VIEN.xlsx" download>Tải Excel mẫu</a></div><label>Chọn tệp Excel<input id="rc84-file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></label><small class="muted">Trang Danh sach hoặc trang đầu tiên; dòng 1: STT, Họ và tên. STT liên tục từ 1. Có thể dùng một cột Họ và tên.</small><p id="rc84-status" role="status" aria-live="polite">Chưa chọn tệp. Danh sách nhập tay vẫn dùng được.</p><div id="rc84-preview" hidden><h4>Xem trước danh sách</h4><div class="rc84-scroll" tabindex="0" aria-label="Danh sách xem trước"><table><thead><tr><th scope="col">STT</th><th scope="col">Họ và tên</th></tr></thead><tbody id="rc84-rows"></tbody></table></div><p id="rc84-warning" class="rc84-warning" role="status"></p><label class="check" id="rc84-ack-label" hidden><input id="rc84-ack" type="checkbox"> Đã kiểm tra các trường hợp trùng họ tên</label><div class="actions"><button id="rc84-apply" class="primary" type="button" disabled>Thay danh sách bằng Excel</button><button id="rc84-cancel" class="secondary" type="button">Hủy nhập</button></div><small class="muted">Chỉ điền vào biểu mẫu sau khi xác nhận; chưa tạo phòng.</small></div></section><label>Danh sách ứng viên giả định (mỗi dòng một tên)<textarea id="new-candidates" rows="6" required>Ứng viên giả định A\nỨng viên giả định B\nỨng viên giả định C\nỨng viên giả định D\nỨng viên giả định E</textarea></label><p class="muted" id="candidate-count"></p><div class="notice">Mã định danh phòng được tạo tự động. Chỉ nhập dữ liệu giả định. Không thể sửa danh sách sau khi tạo trong bản này.</div><div class="actions"><button type="submit" class="primary">Tạo phòng mô phỏng</button><button type="button" class="secondary" id="cancel-create">Hủy</button></div></form>`;const count=()=>{$('candidate-count').textContent='Số ứng viên: '+candidateNames().length;};count();$('new-candidates').addEventListener('input',count);window.RC84Excel.mount($('create-form'));$('cancel-create').addEventListener('click',()=>run(loadRooms));$('create-form').addEventListener('submit',ev=>{ev.preventDefault();run(createRoom);});});
function candidateNames(){return $('new-candidates').value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);}
async function createRoom(){if(staff?.system_role!=='super_admin')throw Error('Cần Super Admin');const title=$('new-title').value.trim(),names=candidateNames(),limit=Number($('new-limit').value),n=Number($('new-select').value),rule=$('new-rule').value;if(!title||title.length>250||!Number.isInteger(limit)||limit<1||limit>100||!Number.isInteger(n)||n<1||n>names.length||names.length>500||names.some(x=>x.length>200)||!['exact','at_most'].includes(rule))throw Error('Kiểm tra tên phòng, số đại biểu (1–100) và danh sách ứng viên (1–500).');if(!await rc3Dialog(`Tên phòng: ${title}\nSố đại biểu: ${limit}\nSố ứng viên: ${names.length}\nQuy tắc: ${rule==='exact'?'Chọn đúng':'Chọn tối đa'} ${n} ứng viên.\nKiểm tra cấu hình trước khi tạo phòng mô phỏng.`,{title:'Xác nhận tạo phòng',button:'Tạo phòng',tone:'normal'}))return;const id=crypto.randomUUID();await mutate('v21_create_election',{p_election_id:id,p_title:PREFIX+title+' - '+id.slice(0,8),p_voter_limit:limit,p_selection_limit:n,p_selection_rule:rule,p_candidates:names});switchView('active');await refreshRoom(id);}
async function renderOps(r,providedJoins=null){activeRoom=r;if(r.status!=='waiting'){qrPreview=null;if(joinFilter==='pending'){joinFilter='';joinOffset=0;providedJoins=null;}}const host=document.createElement('section');host.className='ops';$('detail').append(host);if(!ownRoom(r)){host.innerHTML='<p class="muted">Phòng cũ hoặc ngoài phạm vi điều hành: chỉ đọc.</p>';return;}const id=r.election_id;const controls=r.status==='draft'?'<button id="prepare-room" class="primary">Chuẩn bị phòng</button>':r.status==='waiting'?`<button id="issue-qr" class="primary">Tạo / thay QR</button><button id="revoke-qr" class="secondary">Thu hồi QR</button><button id="open-voting" class="primary" ${r.ready_to_open===true?'':'disabled'}>Mở bỏ phiếu</button>`:r.status==='open'?'<button id="close-voting" class="danger">Khóa bỏ phiếu</button>':'';host.innerHTML=`<div class="rc85-heading"><div><span class="eyebrow">ĐẠI BIỂU · SMART QR</span><h3>Điều hành phòng mô phỏng</h3></div>${tag(r.status)}</div><div id="rc85-readiness">${rc85Readiness(r)}</div><div class="actions rc85-controls">${controls}<button id="refresh-room" class="secondary">Cập nhật phòng</button></div>${r.status==='waiting'?'<label class="ttl">Thời hạn QR (phút)<input id="qr-ttl" type="number" min="5" max="120" value="30"></label><div id="qr-area"></div>':''}${r.status==='waiting'||r.status==='open'?'<div id="join-area"></div>':''}`;
 const bind=(el,fn)=>{if($(el))$(el).addEventListener('click',()=>run(async()=>{guard(id);await fn();}));};
 bind('refresh-room',()=>refreshRoom(id));
 bind('prepare-room',async()=>{if(!await rc3Dialog('Chuẩn bị phòng để tiếp nhận yêu cầu tham gia. Cấu hình phòng sẽ được máy chủ kiểm tra.',{title:'Chuẩn bị phòng',button:'Chuẩn bị',tone:'normal'}))return;await mutate('v21_prepare_election',{p_election_id:id});await refreshRoom(id);});
 bind('issue-qr',async()=>{const ttl=Number($('qr-ttl').value);if(!Number.isInteger(ttl)||ttl<5||ttl>120)throw Error('Thời hạn QR từ 5 đến 120 phút.');if(!await rc3Dialog(`Phát hành QR có hiệu lực ${ttl} phút. QR cũ (nếu có) sẽ mất hiệu lực; các quyền đã duyệt không bị thu hồi bởi thao tác này.`,{title:'Phát hành Smart QR',button:'Tạo QR mới',tone:'normal'}))return;rc85Ttl=ttl;qrPreview=null;renderQR();const out=await mutate('v21_manage_qr',{p_election_id:id,p_action:'issue',p_ttl_minutes:ttl});if(!/^[a-f0-9]{64}$/.test(out.qr_token)||!Number.isFinite(Date.parse(out.expires_at)))throw Error('QR đã được yêu cầu nhưng phản hồi không hợp lệ. Hãy thu hồi trước khi tạo lại.');qrPreview={id,token:out.qr_token,expires:out.expires_at};await renderQR();});
 bind('revoke-qr',async()=>{if(!await rc3Dialog('Đường dẫn QR hiện tại sẽ không còn dùng để tham gia. Các quyền đã duyệt vẫn được giữ.',{title:'Thu hồi Smart QR',button:'Thu hồi QR'}))return;qrPreview=null;renderQR();await mutate('v21_manage_qr',{p_election_id:id,p_action:'revoke'});await refreshRoom(id);});
 bind('open-voting',async()=>{if(!await rc3Dialog('QR sẽ bị thu hồi. Không tiếp nhận hoặc chuyển quyền thiết bị sau khi mở. Máy chủ sẽ kiểm tra lại điều kiện mở phòng.',{title:'Mở bỏ phiếu',button:'Mở bỏ phiếu',tone:'normal'}))return;qrPreview=null;renderQR();await mutate('v21_set_voting_state',{p_election_id:id,p_new_state:'open'});await refreshRoom(id);});
 bind('close-voting',async()=>{if(!await rc3Dialog(`Đã nhận ${activeRoom.submitted_count}/${activeRoom.voter_limit} phiếu theo lần cập nhật gần nhất.\nSau khi khóa, không nhận thêm phiếu và không thể mở lại phòng.`,{title:'Khóa bỏ phiếu',button:'Khóa bỏ phiếu'}))return;await mutate('v21_set_voting_state',{p_election_id:id,p_new_state:'closed'});await refreshRoom(id);});
 if(r.status==='waiting'){$('qr-ttl').value=rc85Ttl;$('qr-ttl').addEventListener('change',()=>{const n=Number($('qr-ttl').value);if(Number.isInteger(n)&&n>=5&&n<=120)rc85Ttl=n;});await renderQR();}if(['waiting','open'].includes(r.status))await renderJoins(id,providedJoins);}
async function renderQR(){
 const el=$('qr-area');if(!el)return;el.replaceChildren();
 if(!qrPreview||qrPreview.id!==chosen||Date.parse(qrPreview.expires)<=Date.now()){
  qrPreview=null;el.className='';el.innerHTML='<div class="rc85-qr-empty"><strong>Chưa có QR để hiển thị</strong><p>Tạo QR mới khi cần. QR cũ có thể đã hết hạn hoặc được thu hồi.</p></div>';return;
 }
 const p=qrPreview;el.className='qr-preview';
 el.innerHTML=`<div class="rc85-heading"><div><span class="eyebrow">SMART QR · ONLINE</span><h3>Mã tham gia phòng</h3></div><span class="rc85-qr-badge">Theo phiên hiện tại</span></div><div class="rc85-qr-grid"><div class="rc85-qr-image"><canvas id="qr-canvas" aria-label="Mã QR tham gia"></canvas></div><div class="rc85-qr-meta"><small>Thời gian còn lại (ước tính)</small><strong id="rc85-countdown" class="rc85-countdown">--:--</strong><p>Hết hạn: ${esc(date(p.expires))}</p><p class="muted">Chỉ chia sẻ cho đại biểu đủ điều kiện. Ban tổ chức đối chiếu mã nhận diện trước khi duyệt. Máy chủ quyết định hiệu lực QR.</p></div></div>`;
 rc85Tick();if(qrPreview!==p||!$('qr-canvas'))return;
 try{
  const link=window.BauCuOnlineQR.url(p.id,p.token);
  const details=document.createElement('details'),summary=document.createElement('summary'),field=document.createElement('input'),copy=document.createElement('button');
  summary.textContent='Đường dẫn tham gia dự phòng';field.type='text';field.readOnly=true;field.value=link;field.setAttribute('aria-label','Đường dẫn tham gia đầy đủ');copy.type='button';copy.textContent='Sao chép đường dẫn';copy.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(link);copy.textContent='Đã sao chép';}catch{field.focus();field.select();copy.textContent='Đã chọn – nhấn Ctrl+C';}});details.append(summary,field,copy);el.querySelector('.rc85-qr-meta').append(details);
  window.BauCuOnlineQR.draw($('qr-canvas'),link);
 }catch{if(qrPreview===p&&$('qr-canvas'))$('qr-canvas').replaceWith(document.createTextNode('Không vẽ được QR. Dùng đường dẫn dự phòng hoặc thu hồi mã.'));}
}
async function updateDecisionRoom(id){const [list,r,out]=await Promise.all([readRoomCatalog(),rpc('v21_get_election',{p_election_id:id}),rpc('v21_list_join_requests',{p_election_id:id,p_status:joinFilter||null,p_limit:JPAGE,p_offset:joinOffset})]);if(list?.ok!==true||!Array.isArray(list.items)||!Number.isInteger(list.total)||r?.ok!==true||r.election_id!==id||!Array.isArray(r.candidates))throw Error('Không đọc được trạng thái mới. Hãy cập nhật phòng.');items=list.items;total=list.total;rc83CatalogAt=new Date().toISOString();renderRooms();if(r.status!==activeRoom.status){await openRoom(id,r,out);return;}activeRoom=r;const values=[`${fmt(r.approved_count)}/${fmt(r.voter_limit)}`,`${fmt(r.submitted_count)}/${fmt(r.voter_limit)}`,fmt(r.pending_count)];$('detail').querySelectorAll('.detail-metrics strong').forEach((el,i)=>setText(el,values[i]));rc83UpdateRoomProgress(r);rc85UpdateReadiness(r);if($('open-voting'))$('open-voting').disabled=r.ready_to_open!==true;await renderJoins(id,out,true);setText($('sync-status'),'Cập nhật: '+date(new Date().toISOString()));}
function decisionMessage(value='',error=false){const el=$('decision-message');if(el){el.textContent=value;el.className=error?'decision-status decision-error':'decision-status';}}
async function runDecision(id,requestId,action){if(busy)return;const j=joinRows.find(x=>x.request_id===requestId);if(!j||j.status!=='pending'||activeRoom?.status!=='waiting')return;foregroundEpoch++;busy=true;const y=window.scrollY;decisionMessage('Đang xử lý…');const control=[...$('join-area').querySelectorAll('button[data-decision]')].find(b=>b.dataset.request===requestId&&b.dataset.decision===action);if(control)control.disabled=true;try{guard(id);if(action==='reject'&&!await rc3Dialog(`Từ chối yêu cầu ${j.display_ref}? Đại biểu này sẽ không được cấp quyền bỏ phiếu từ yêu cầu hiện tại.`,{title:'Từ chối yêu cầu',button:'Từ chối'})){decisionMessage('Đã hủy thao tác.');return;}guard(id);await mutate('v21_decide_join_request',{p_election_id:id,p_request_id:j.request_id,p_action:action,p_display_ref:j.display_ref});await updateDecisionRoom(id);decisionMessage(action==='approve'?'Đã duyệt.':'Đã từ chối.');}catch(e){if(e.status===401){expireAdmin();return;}try{await updateDecisionRoom(id);}catch(recheck){if(recheck.status===401){expireAdmin();return;}}decisionMessage(e.message||'Chưa xác định kết quả. Cập nhật phòng trước khi thử lại.',true);}finally{busy=false;if(control?.isConnected)control.disabled=action==='approve'&&Number(activeRoom?.approved_count)>=Number(activeRoom?.voter_limit);if(chosen===id)window.scrollTo(0,y);}}
const joinStates={pending:'Chờ duyệt',approved:'Đã duyệt',rejected:'Từ chối',revoked:'Đã thu hồi',inactive:'Phiên không còn hiệu lực'};
async function renderJoins(id,provided=null,quiet=false){guard(id);const out=provided??await rpc('v21_list_join_requests',{p_election_id:id,p_status:joinFilter||null,p_limit:JPAGE,p_offset:joinOffset});if(out?.ok!==true||out.election_id!==id||!Array.isArray(out.items)||!Number.isInteger(out.total))throw Error('Phản hồi danh sách xét duyệt không hợp lệ.');joinRows=out.items.filter(x=>uuid(x.request_id)&&/^[A-F0-9]{12}$/.test(x.display_ref)&&Object.hasOwn(joinStates,x.status));const waiting=activeRoom.status==='waiting',full=Number(activeRoom.approved_count)>=Number(activeRoom.voter_limit)||Number(out.approved_count)>=Number(activeRoom.voter_limit);const el=$('join-area');const markup=`<div class="rc85-heading"><div><span class="eyebrow">QUẢN LÝ YÊU CẦU</span><h3>Xét duyệt đại biểu</h3></div><button type="button" id="rc85-refresh-joins" class="secondary">Làm mới yêu cầu</button></div><div id="rc85-join-metrics" class="rc85-metrics">${rc85JoinMetrics(out)}</div><div class="actions gd05-batch"><button type="button" class="primary" id="gd05-approve-batch" disabled>Duyệt đồng thời</button><small id="gd05-batch-note" class="muted"></small></div><div id="decision-message" class="decision-status" role="status" aria-live="polite"></div><p class="muted">Số yêu cầu theo trạng thái; số suất còn lại căn cứ quyền bỏ phiếu hiện tại của phòng.</p><p class="muted">Đối chiếu mã trên từng thiết bị trước khi duyệt. Phiên không còn hiệu lực nằm riêng, không tính vào chờ duyệt. Tạm rời trang không làm mất yêu cầu.</p><div class="rc85-filters"><label>Lọc yêu cầu<select id="join-filter"><option value="">Tất cả</option>${Object.entries(joinStates).map(([v,l])=>`<option value="${v}">${l}</option>`).join('')}</select></label><label>Tìm mã trên trang này<input id="rc85-search" type="search" maxlength="12" placeholder="Ví dụ: AB12" autocomplete="off" spellcheck="false"></label></div><p id="rc85-search-note" class="muted" role="status"></p><div class="table-wrap rc85-join-table"><table><thead><tr><th>Mã nhận diện</th><th>Trạng thái</th><th>Thao tác</th></tr></thead><tbody>${joinRows.map((j,i)=>`<tr data-request="${esc(j.request_id)}"><td><strong>${esc(j.display_ref)}</strong><br><small>${esc(date(j.requested_at))}</small></td><td><span class="rc85-join-tag ${esc(j.status)}">${esc(joinStates[j.status])}</span></td><td>${waiting&&j.status==='pending'?`<div class="actions"><button class="secondary" data-decision="approve" data-request="${esc(j.request_id)}" ${full?'disabled title="Đã đủ số đại biểu"':''}>Duyệt</button><button class="secondary" data-decision="reject" data-request="${esc(j.request_id)}">Từ chối</button></div>`:'—'}${waiting&&j.status==='inactive'?`<button type="button" class="secondary" data-rejoin-issue="${esc(j.request_id)}">Cấp mã khôi phục</button>`:''}${waiting&&['pending','approved'].includes(j.status)?`<button class="rc85-fill secondary" type="button" data-rc85-fill="${esc(j.request_id)}">${j.status==='approved'?'Dùng làm mã cũ':'Dùng làm mã mới'}</button>`:''}</td></tr>`).join('')}</tbody></table></div><div class="pager"><button id="join-prev" class="secondary" ${joinOffset===0?'disabled':''}>← Trước</button><small>${out.total?`${fmt(Math.min(joinOffset+1,out.total))}–${fmt(Math.min(joinOffset+JPAGE,out.total))} / ${fmt(out.total)}`:'0'} yêu cầu</small><button id="join-next" class="secondary" ${joinOffset+JPAGE>=out.total?'disabled':''}>Sau →</button></div>${waiting?'<div class="subsection"><h3>Chuyển quyền sang thiết bị mới</h3><p class="muted">Chỉ dùng khi ban tổ chức trực tiếp xác minh cùng một đại biểu. Nhập mã nhận diện cũ đã duyệt và mã mới đang chờ.</p><div class="form-grid"><label>Mã cũ<input id="old-ref" maxlength="12" autocomplete="off"></label><label>Mã mới<input id="new-ref" maxlength="12" autocomplete="off"></label></div><button id="transfer" class="secondary">Chuyển quyền</button></div>':''}`;if(quiet&&$('join-filter')){const t=document.createElement('template');t.innerHTML=markup;const newBody=t.content.querySelector('tbody'),body=el.querySelector('tbody');const oldRows=[...body.rows],newRows=[...newBody.rows];if(oldRows.length!==newRows.length||oldRows.some((row,i)=>row.dataset.request!==newRows[i].dataset.request)){body.replaceChildren(...newRows);}else oldRows.forEach((row,i)=>{if(row.innerHTML!==newRows[i].innerHTML)row.replaceWith(newRows[i]);});setHTML($('rc85-join-metrics'),t.content.querySelector('#rc85-join-metrics').innerHTML);setText(el.querySelector('.pager small'),t.content.querySelector('.pager small').textContent);$('join-prev').disabled=t.content.querySelector('#join-prev').disabled;$('join-next').disabled=t.content.querySelector('#join-next').disabled;}else{el.innerHTML=markup;$('join-filter').value=joinFilter;$('rc85-search').value=rc85Search;}gd05UpdateBatch(id,out);el.querySelectorAll('[data-rejoin-issue]').forEach(b=>b.onclick=()=>issueRejoin(id,b.dataset.rejoinIssue));rc85ApplySearch();$('rc85-search').oninput=()=>{rc85Search=$('rc85-search').value;rc85ApplySearch();};$('rc85-refresh-joins').onclick=()=>run(()=>updateDecisionRoom(id));el.querySelectorAll('[data-rc85-fill]').forEach(b=>b.onclick=()=>{if(busy||chosen!==id||!ownRoom(activeRoom)||activeRoom.status!=='waiting')return;const j=joinRows.find(x=>x.request_id===b.dataset.rc85Fill);const field=j?.status==='approved'?$('old-ref'):j?.status==='pending'?$('new-ref'):null;if(field){field.value=j.display_ref;field.focus();field.scrollIntoView({block:'nearest'});}});$('join-filter').onchange=()=>run(async()=>{joinFilter=$('join-filter').value;joinOffset=0;rc85Search='';await renderJoins(id);});$('join-prev').onclick=()=>run(async()=>{joinOffset=Math.max(0,joinOffset-JPAGE);await renderJoins(id);});$('join-next').onclick=()=>run(async()=>{joinOffset+=JPAGE;await renderJoins(id);});el.querySelectorAll('[data-decision]').forEach(b=>b.onclick=()=>runDecision(id,b.dataset.request,b.dataset.decision));if($('transfer'))$('transfer').onclick=()=>run(async()=>{guard(id);const a=$('old-ref').value.trim().toUpperCase(),b=$('new-ref').value.trim().toUpperCase();if(!/^[A-F0-9]{12}$/.test(a)||!/^[A-F0-9]{12}$/.test(b)||a===b)throw Error('Hai mã phải khác nhau và gồm 12 ký tự hex.');const lookup=async(ref,status)=>{for(let pos=0;pos<10000;pos+=100){const page=await rpc('v21_list_join_requests',{p_election_id:id,p_status:status,p_limit:100,p_offset:pos});if(page?.ok!==true||!Array.isArray(page.items))throw Error('Không đọc được yêu cầu.');const j=page.items.find(x=>x.display_ref===ref&&x.status===status&&uuid(x.request_id));if(j)return j;if(pos+100>=page.total)return null;}return null;};const old=await lookup(a,'approved'),next=await lookup(b,'pending');if(!old||!next)throw Error('Không tìm thấy đúng trạng thái hai yêu cầu.');if(!await rc3Dialog(`Chỉ tiếp tục nếu đã trực tiếp xác minh cùng một đại biểu.\nMã cũ: ${a} (thu hồi quyền)\nMã mới: ${b} (cấp quyền thay thế).`,{title:'Xác nhận chuyển quyền',button:'Chuyển quyền'}))return;await mutate('v21_transfer_credential',{p_election_id:id,p_old_request_id:old.request_id,p_new_request_id:next.request_id,p_new_display_ref:b});await refreshRoom(id);});}
// Alpha 3: silent, read-only polling. No global busy overlay, no empty detail.
function editing(){const e=document.activeElement;return !!e&&e.id!=='auto-refresh'&&['INPUT','SELECT','TEXTAREA'].includes(e.tagName);}
function pollAllowed(){return staff&&!busy&&$('auto-refresh').checked&&activeRoom&&chosen===activeRoom.election_id&&['waiting','open'].includes(activeRoom.status)&&(activeRoom.status==='open'||!editing());}
async function pollRoom(){
 if(polling||!pollAllowed())return;
 const id=chosen,epoch=foregroundEpoch,session=token,filter=$('filter').value,pageOffset=offset,jf=joinFilter,jo=joinOffset;
 const same=()=>foregroundEpoch===epoch&&token===session&&chosen===id&&offset===pageOffset&&$('filter').value===filter&&joinFilter===jf&&joinOffset===jo;
 polling=true;
 try{
  const [list,r]=await Promise.all([readRoomCatalog(),rpc('v21_get_election',{p_election_id:id})]);
  if(!same()||!pollAllowed())return;
  if(list?.ok!==true||!Array.isArray(list.items)||!Number.isInteger(list.total)||r?.ok!==true||r.election_id!==id||!Array.isArray(r.candidates))throw Error('Phản hồi cập nhật không hợp lệ');
  let joins=null;
  if(ownRoom(r)&&['waiting','open'].includes(r.status)){
   joins=await rpc('v21_list_join_requests',{p_election_id:id,p_status:jf||null,p_limit:JPAGE,p_offset:jo});
   if(joins?.ok!==true||joins.election_id!==id||!Array.isArray(joins.items)||!Number.isInteger(joins.total))throw Error('Phản hồi xét duyệt không hợp lệ');
  }
  if(!same()||!pollAllowed())return;
  const prev=activeRoom;
  items=list.items;total=list.total;rc83CatalogAt=new Date().toISOString();renderRooms();
  if(prev.status!==r.status||ownRoom(prev)!==ownRoom(r)||prev.title!==r.title||prev.selection_rule!==r.selection_rule||prev.selection_limit!==r.selection_limit||JSON.stringify(prev.candidates)!==JSON.stringify(r.candidates)||prev.created_at!==r.created_at||prev.opened_at!==r.opened_at||prev.closed_at!==r.closed_at){
   // Only rebuild the detail on a real structural change (e.g. another admin closes it).
   await openRoom(id,r,joins);
  }else{
   activeRoom=r;
   const metrics=$('detail').querySelector('.detail-metrics');
   const values=[`${fmt(r.approved_count)}/${fmt(r.voter_limit)}`,`${fmt(r.submitted_count)}/${fmt(r.voter_limit)}`,fmt(r.pending_count)];
   metrics?.querySelectorAll('strong').forEach((el,i)=>setText(el,values[i]));
   rc83UpdateRoomProgress(r);rc85UpdateReadiness(r);if($('open-voting'))$('open-voting').disabled=r.ready_to_open!==true;
   if(joins&&$('join-area'))await renderJoins(id,joins,true);
  }
  if(same())setText($('sync-status'),'Cập nhật: '+date(new Date().toISOString()));
 }catch(e){
  if(same()&&!busy){if(e.status===401){expireAdmin();}else setText($('sync-status'),'Tạm thời chưa cập nhật được. Dữ liệu đang hiển thị là lần đọc trước.');}
 }finally{polling=false;}
}
$('auto-refresh').addEventListener('change',()=>{if($('auto-refresh').checked)void pollRoom();else setText($('sync-status'),'Đã tắt tự cập nhật.');});
setInterval(()=>{if(staff&&!busy&&!polling&&Date.now()-lastActivity>=IDLE_MS){expireAdmin();return;}if(!busy&&qrPreview&&Date.parse(qrPreview.expires)<=Date.now()){qrPreview=null;renderQR();}void pollRoom();},10000);

// RC8.2: presentation-only navigation; uses existing controls and guards.
(() => {
 const shell=document.querySelector('.rc8-shell');
 const menu=$('rc8-nav-body'), toggle=$('rc8-nav-toggle');
 const compact=window.matchMedia('(max-width:980px)');
 function fold(value){
  shell.classList.toggle('rc8-nav-collapsed',value);menu.hidden=value;
  toggle.setAttribute('aria-expanded',String(!value));
  toggle.setAttribute('aria-label',value?'Mở menu điều hướng':'Thu gọn menu');
  toggle.textContent=value?'☰':'‹';
 }
 toggle.addEventListener('click',()=>fold(!menu.hidden));
 fold(compact.matches);
 function sync(){
  $('rc8-create').hidden=$('new-room').hidden;
  for(const b of menu.querySelectorAll('[data-rc8-group]')){
   const tab=document.querySelector('[data-view="'+b.dataset.rc8Group+'"]');
   b.setAttribute('aria-pressed',tab.getAttribute('aria-pressed'));
  }
 }
 const observer=new MutationObserver(sync);
 for(const tab of document.querySelectorAll('[data-view]'))observer.observe(tab,{attributes:true,attributeFilter:['aria-pressed']});
 observer.observe($('new-room'),{attributes:true,attributeFilter:['hidden']});
 observer.observe($('dashboard'),{attributes:true,attributeFilter:['hidden']});sync();
 function go(el){
  if(compact.matches)fold(true);
  el.scrollIntoView({block:'start',behavior:'auto'});
  if(el.matches('button,input,[tabindex]'))el.focus({preventScroll:true});
  else {el.setAttribute('tabindex','-1');el.focus({preventScroll:true});}
 }
 menu.addEventListener('click',e=>{
  const b=e.target.closest('button[data-rc8-group],button[data-rc8-target]');
  if(!b||!staff||busy||$('dashboard').hidden||$('dashboard').inert)return;
  if(b.dataset.rc8Group){
   if(collapsed)setCollapsed(false);
   const tab=document.querySelector('[data-view="'+b.dataset.rc8Group+'"]');
   tab.click();go($('room-sidebar'));return;
  }
  switch(b.dataset.rc8Target){
   case 'help':$('online-guide').open=true;go($('online-guide'));break;
   case 'overview':$('rc83-overview').open=true;go($('rc8-overview'));break;
   case 'create':if(!$('new-room').hidden&&!$('new-room').disabled){$('new-room').click();if($('new-title'))go($('new-title'));}break;
   case 'detail':go($('detail'));break;
   case 'ops':{
    const target=$('detail').querySelector('.ops');
    if(target){go(target);}else{if(collapsed)setCollapsed(false);msg('Chọn phòng cần điều hành trong danh sách.');go($('room-sidebar'));}break;
   }
   case 'report':{
    const target=$('report-button');
    if(target){go($('report')?.hasChildNodes()?$('report'):target);}else{if(collapsed)setCollapsed(false);msg('Chọn phòng đã khóa để xem kết quả kiểm phiếu.');go($('room-sidebar'));}break;
   }
  }
 });
})();

// RC8.3: presentation-only dashboard. No new RPC, no extra polling or storage.
function rc83Number(x){return Number.isSafeInteger(x)&&x>=0?x:null;}
function rc83Progress(label,value,limit,kind){
 const valid=rc83Number(value)!==null&&rc83Number(limit)!==null&&value<=limit;
 const pct=valid&&limit>0?Math.round(value*1000/limit)/10:null;
 const summary=valid?`${fmt(value)} / ${fmt(limit)}`:'Chưa xác minh';
 return `<div class="rc83-progress-row"><div class="rc83-progress-label"><span>${esc(label)}</span><strong>${esc(summary)}${pct!==null?' · '+fmt(pct)+'%':''}</strong></div>${pct!==null?`<progress class="rc83-progress ${kind}" value="${value}" max="${limit}" aria-label="${esc(label)}"></progress>`:`<span class="rc83-no-progress">${valid?'Chưa có suất đại biểu':'Dữ liệu không hợp lệ'}</span>`}</div>`;
}
function rc83RoomProgress(r){return rc83Progress('Tiến độ duyệt đại biểu',r.approved_count,r.voter_limit,'approved')+rc83Progress('Tiến độ nhận phiếu',r.submitted_count,r.voter_limit,'received');}
function rc83UpdateRoomProgress(r){const el=$('rc83-room-progress');if(el)setHTML(el,rc83RoomProgress(r));}
function rc83RenderOverview(){
 const counts={draft:0,waiting:0,open:0,closed:0};
 let limits=0,approved=0,received=0,valid=true;
 for(const r of items){
  if(Object.hasOwn(counts,r.status))counts[r.status]++;
  if([r.voter_limit,r.approved_count,r.submitted_count].some(x=>rc83Number(x)===null)||r.approved_count>r.voter_limit||r.submitted_count>r.voter_limit){valid=false;continue;}
  limits+=r.voter_limit;approved+=r.approved_count;received+=r.submitted_count;
 }
 const chart=Object.keys(counts).map(s=>`<div class="rc83-status-row"><span>${esc(states[s])}</span><progress class="rc83-progress ${s}" value="${counts[s]}" max="${Math.max(1,items.length)}" aria-label="${esc(states[s])}"></progress><strong>${fmt(counts[s])}</strong></div>`).join('');
 setHTML($('rc83-status-chart'),chart+(Object.values(counts).reduce((a,b)=>a+b,0)!==items.length?'<p class="muted">Có trạng thái chưa xác định.</p>':''));
 setHTML($('rc83-total-progress'),rc83Progress('Đã duyệt',valid?approved:null,valid?limits:null,'approved')+rc83Progress('Đã nhận phiếu',valid?received:null,valid?limits:null,'received'));
 const recent=items.filter(r=>!isHiddenRoom(r)).slice().sort((a,b)=>(Date.parse(b.created_at)||0)-(Date.parse(a.created_at)||0)||b.election_id.localeCompare(a.election_id)).slice(0,4);
 setHTML($('rc83-recent-list'),recent.length?recent.map(r=>`<button type="button" class="rc83-recent-room" data-rc83-room="${esc(r.election_id)}"><span class="rc83-recent-info"><strong>${esc(r.title)}</strong><small>${esc(r.election_id.slice(0,8))} · ${esc(date(r.created_at))}</small></span><span class="rc83-recent-count">${tag(r.status)}<small>${fmt(r.submitted_count)} / ${fmt(r.voter_limit)} phiếu</small></span><span aria-hidden="true">›</span></button>`).join(''):'<p class="muted">Chưa có phòng gần đây.</p>');
 setText($('rc83-catalog-time'),rc83CatalogAt?'Danh sách đọc lúc: '+date(rc83CatalogAt):'Chưa tải danh sách.');
}
$('rc83-recent-list').addEventListener('click',e=>{
 const id=e.target.closest('button[data-rc83-room]')?.dataset.rc83Room;
 if(!staff||busy||!uuid(id))return;
 const r=items.find(x=>x.election_id===id);if(!r||isHiddenRoom(r))return;
 run(async()=>{if(collapsed)setCollapsed(false);switchView(roomGroup(r));const index=filteredRooms().findIndex(x=>x.election_id===id);if(index>=0){offset=Math.floor(index/PAGE)*PAGE;renderRooms();}await openRoom(id);$('detail').scrollIntoView({block:'start'});$('detail').focus({preventScroll:true});});
});

// RC8.5: presentation of existing server responses. No new RPC or privileges.
function rc85Readiness(r){
 if(r.status==='draft')return '<div class="rc85-ready">Chuẩn bị phòng trước khi phát hành QR.</div>';
 if(r.status==='closed')return '<div class="rc85-ready">Phòng đã khóa. Không cấp QR, duyệt hoặc chuyển quyền.</div>';
 if(r.status==='open')return '<div class="rc85-ready good">Đang bỏ phiếu · Không tiếp nhận hoặc chuyển quyền thiết bị.</div>';
 if(r.status!=='waiting')return '';
 const remaining=Math.max(0,Number(r.voter_limit)-Number(r.approved_count));
 const ready=r.ready_to_open===true;const title=ready?'Đã đủ điều kiện mở bỏ phiếu':remaining>0?'Đang chờ đủ đại biểu':'Đang chờ xác minh điều kiện mở';const hint=ready?'Sẵn sàng mở bỏ phiếu. Máy chủ kiểm tra lại khi xác nhận.':remaining>0?`Vui lòng duyệt thêm ${fmt(remaining)} đại biểu.`:'Đã đủ số lượng theo thống kê, nhưng máy chủ chưa xác nhận điều kiện. Cập nhật phòng và kiểm tra phiên đại biểu.';return `<div class="rc85-ready ${ready?'good':'wait'}" role="status"><strong>${title}</strong><span> · Đã duyệt ${fmt(r.approved_count)}/${fmt(r.voter_limit)}. ${hint}</span></div>`;
}
function rc85UpdateReadiness(r){const el=$('rc85-readiness');if(el)setHTML(el,rc85Readiness(r));}
function rc85JoinMetrics(out){return [['Chờ duyệt',out.pending_count,'pending'],['Đã duyệt (yêu cầu)',out.approved_count,'approved'],['Từ chối',out.rejected_count,'rejected'],['Thu hồi',out.revoked_count,'revoked'],['Phiên hết hiệu lực',out.inactive_count??null,'inactive'],['Suất còn lại',Math.max(0,Number(activeRoom.voter_limit)-Number(activeRoom.approved_count)),'remaining']].map(([label,n,kind])=>`<div class="rc85-metric ${kind}"><small>${esc(label)}</small><strong>${fmt(n)}</strong></div>`).join('');}
function rc85ApplySearch(){const host=$('join-area'),note=$('rc85-search-note');if(!host||!note)return;const q=rc85Search.trim().toUpperCase();let visible=0;for(const row of host.querySelectorAll('tr[data-request]')){const j=joinRows.find(x=>x.request_id===row.dataset.request);row.hidden=!j||!j.display_ref.includes(q);if(!row.hidden)visible++;}setText(note,`${fmt(visible)} / ${fmt(joinRows.length)} yêu cầu trên trang hiện tại${q?' · Đổi trang hoặc xóa từ khóa để xem thêm.':''}`);}
function rc85Tick(){const p=qrPreview;if(!p)return;const seconds=Math.ceil((Date.parse(p.expires)-Date.now())/1000);if(!Number.isFinite(seconds)||seconds<=0){qrPreview=null;void renderQR();return;}const el=$('rc85-countdown');if(el){const m=Math.floor(seconds/60),s=seconds%60;setText(el,String(m).padStart(2,'0')+':'+String(s).padStart(2,'0'));el.classList.toggle('near-expiry',seconds<=60);}}
setInterval(rc85Tick,1000);

function gd05UpdateBatch(id,out){
 const b=$('gd05-approve-batch'),note=$('gd05-batch-note');if(!b||!note)return;
 const left=Number(activeRoom?.voter_limit)-Number(activeRoom?.approved_count),n=Number(out.pending_count);
 const ready=Number.isInteger(out.inactive_count)&&activeRoom?.status==='waiting'&&Number.isInteger(left)&&left>0&&left<=100&&n===left;
 b.disabled=!ready;
 b.textContent=ready?`Duyệt đồng thời ${left} đại biểu`:'Duyệt đồng thời';
 note.textContent=!Number.isInteger(out.inactive_count)?'Máy chủ chưa cập nhật chức năng này.':ready?'Đã đủ số yêu cầu hợp lệ. Cần xác minh từng đại biểu trước khi xác nhận.':n>left&&left>0?'Có nhiều yêu cầu hơn số suất. Xác minh và xử lý từng yêu cầu dư trước.':'Chỉ bật khi số yêu cầu hợp lệ bằng số suất còn lại.';
 b.onclick=()=>gd05ApproveBatch(id);
}
async function gd05ApproveBatch(id){
 if(busy)return;foregroundEpoch++;busy=true;const b=$('gd05-approve-batch');if(b)b.disabled=true;
 try{
  guard(id);
  const [room,out]=await Promise.all([rpc('v21_get_election',{p_election_id:id}),rpc('v21_list_join_requests',{p_election_id:id,p_status:'pending',p_limit:100,p_offset:0})]);
  const left=Number(room.voter_limit)-Number(room.approved_count);
  if(room.ok!==true||room.election_id!==id||room.status!=='waiting'||!Number.isInteger(left)||left<1||left>100||out.ok!==true||out.election_id!==id||!Number.isInteger(out.inactive_count)||out.total!==left||out.pending_count!==left||!Array.isArray(out.items)||out.items.length!==left)throw Error('Số yêu cầu hợp lệ không bằng số suất còn lại. Làm mới phòng.');
  const reqs=out.items.map(j=>{if(!uuid(j.request_id)||!/^[A-F0-9]{12}$/.test(j.display_ref)||j.status!=='pending')throw Error('Yêu cầu không hợp lệ.');return {request_id:j.request_id,display_ref:j.display_ref};});
  if(new Set(reqs.map(j=>j.request_id)).size!==left||new Set(reqs.map(j=>j.display_ref)).size!==left)throw Error('Danh sách có mã trùng.');
  const text=`Chỉ xác nhận sau khi đã trực tiếp đối chiếu từng mã với ${left} đại biểu khác nhau, đủ điều kiện bỏ phiếu. Không duyệt chỉ dựa vào số lượng. Nhập DUYET để xác nhận.\n\n${reqs.map((j,i)=>`${i+1}. ${j.display_ref}`).join('\n')}`;
  if(!await rc3Dialog(text,{title:`Duyệt đồng thời ${left} đại biểu`,button:'Xác nhận duyệt',tone:'normal',code:'DUYET'})){gd05UpdateBatch(id,out);decisionMessage('Đã hủy thao tác.');return;}
  guard(id);
  const result=await mutate('v21_approve_join_batch',{p_election_id:id,p_requests:reqs});
  if(result.approved_count!==left)throw Error('Chưa xác định kết quả. Làm mới phòng, không gửi lại.');
  await updateDecisionRoom(id);decisionMessage(`Đã duyệt đồng thời ${left} đại biểu.`);
 }catch(e){if(e.status===401){expireAdmin();return;}try{await updateDecisionRoom(id);}catch{}decisionMessage(e.message||'Chưa xác định kết quả. Làm mới phòng.',true);}
 finally{busy=false;}
}

async function issueRejoin(id,requestId){
 if(busy)return;foregroundEpoch++;busy=true;
 try{guard(id);const j=joinRows.find(x=>x.request_id===requestId&&x.status==='inactive');if(!j||activeRoom.status!=='waiting')throw Error('Yêu cầu không còn phù hợp.');
 if(!await rc3Dialog(`Chỉ cấp mã sau khi đã đối chiếu trực tiếp đại biểu của yêu cầu cũ ${j.display_ref}, xác nhận chưa từng được cấp quyền bỏ phiếu. Mã dùng một lần, có hiệu lực 10 phút.`,{title:'Cấp mã khôi phục',button:'Cấp mã',tone:'normal'}))return;
 guard(id);const r=await mutate('v21_issue_rejoin',{p_election_id:id,p_request_id:requestId,p_display_ref:j.display_ref});
 if(!/^[a-f0-9]{32}$/.test(r.rejoin_code||''))throw Error('Chưa nhận được mã khôi phục.');
 try{await rc3Dialog('Mã khôi phục dùng một lần (10 phút):\n'+r.rejoin_code+'\nChỉ gửi riêng cho đại biểu đã xác minh. Đại biểu quét QR còn hiệu lực, nhập mã và gửi yêu cầu tham gia lại.',{title:'Mã khôi phục',button:'Đóng',closeOnly:true});}finally{$('rc3-dialog-message').textContent='';}
 decisionMessage('Đã cấp mã khôi phục. Chưa cấp quyền bỏ phiếu.');
 }catch(e){if(e.status===401){expireAdmin();return;}decisionMessage(e.message||'Chưa xác nhận thao tác.',true);}finally{busy=false;}
}
