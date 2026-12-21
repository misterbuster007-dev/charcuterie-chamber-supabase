const { once } = require('node:events');
const os = require('node:os');
const { setTimeout: delay } = require('node:timers/promises');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const { createServer } = require('node:http');
const releaseChecks = require('./release-phone.cjs');
const source=fs.readFileSync('www/mobileApp.js','utf8');
const wiring=source.slice(source.indexOf("  const openLessonsBtn"),source.indexOf("  const welcomeToggle"));
const drag = fs.readFileSync('www/core/chamberDrag.js', 'utf8')
  .replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
const css = fs.readFileSync('www/mobile.css', 'utf8');
const markup = fs.readFileSync('www/index.html', 'utf8')
  .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
  .replace(/<link rel="stylesheet"[^>]*>/, () => '<style>' + css + '</style>');
const math = fs.readFileSync('www/core/curingMath.js', 'utf8').replace(/^export /gm, '');
const lessons = fs.readFileSync('www/core/onboarding.js', 'utf8')
  .replace(/^import .*;\r?\n/, '')
  .replace(/^export /gm, '');
const fixture=markup.replace('</body>', () => `<script>
${math}
${lessons}
${drag}
const $=id=>document.getElementById(id);
const onboarding=createOnboarding({state:{}});
window.onboarding=onboarding;
const accountMenu=$('account-menu'); const bindDialogBackdrop=()=>{};
${wiring}
const add=$('add-cut-modal'), sheet=$('inspector-sheet');
$('new-cut-zone').insertAdjacentHTML('afterend', '<button type="button" class="input-field" id="new-cut-zone-trigger">EQ Fridge</button>');
const click=(id,fn)=>$(id).addEventListener('click',fn);
const event=name=>onboarding.lessonEvent(name);
const button=key=>document.querySelector('[data-lesson="'+key+'"]');
const title=()=>document.querySelector('.lesson-panel .tour-title')?.textContent;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
$('app-shell').classList.remove('hidden');
$('cuts-grid').innerHTML='<button class="cut-card" data-cut-id="fixture" id="fixture-cut">Fixture cut</button>';
sheet.classList.add('hidden');
$('sheet-next-weigh-in').hidden=false;
const state={activeTab:'fridge',cuts:[{id:'fixture',zone:'fridge'}]};
const viewStack=[];
const gridHighlightSelected=()=>{};
const openInspectorSheet=()=>sheet.classList.remove('hidden');
const CHAMBERS_ORDER=['fridge','fermentation','curing'];
const drops=[];
const {bindCardPressGestures,bindGlobalDrag,clearHoldTimer}=createChamberDrag({
 state,viewStack,CHAMBERS_ORDER,gridHighlightSelected,openInspectorSheet,
 getChamberMeta:tab=>({title:tab}),
 getChamberView:()=>({get:()=>({view:'visual'})}),
 switchToTabWithDirection:tab=>{state.activeTab=tab;},
 openPrepHangModalForCut:(cut,tab)=>drops.push(['hang',cut.id,tab]),
 getBatchView:()=>({
   confirmAdd:(cut,batch,tab)=>drops.push(['add',cut.id,batch,tab]),
   move:(batch,source,dest)=>drops.push(['move',batch,source,dest]),
 }),
});
bindCardPressGestures($('fixture-cut'),'fixture');
bindGlobalDrag();
const pointer=(target,type,x,y)=>target.dispatchEvent(new PointerEvent(type,{
 button:0,pointerId:1,pointerType:'touch',bubbles:true,cancelable:true,clientX:x,clientY:y,
}));
const center=el=>{const r=el.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];};
const holdCut=()=>pointer($('fixture-cut'),'pointerdown',...center($('fixture-cut')));
click('btn-open-add-cut',()=>{add.classList.remove('hidden');event('addCutOpened');event('addCutOpened')});
click('new-cut-recipe',()=>{$('recipes-dialog').showModal();event('recipeBrowse')});
$('recipe-list').innerHTML='<button id="fixture-recipe">Fixture recipe</button>';
click('fixture-recipe',()=>{$('recipe-detail').showModal();event('recipeDetail');event('recipeClosed')});
click('recipe-detail-apply',()=>{$('recipe-detail').close();$('recipes-dialog').close();$('new-recipe-preview').hidden=false;event('recipeApplied');event('recipeDetailClosed')});
click('btn-create-cut',e=>{e.preventDefault();event('cutCreated');add.classList.add('hidden');event('addCutClosed')});
click('new-cut-tools',()=>$('tools-menu').showModal());
click('sheet-next-weigh-in',()=>$('sheet-weigh-dialog').showModal());
const seen=[];
async function check(expected,action,ms=0){
 if(title()!==expected)throw Error('Expected '+expected+'; got '+title());
 const targetId = { 'Start from a recipe': 'new-cut-recipe', 'Starting chamber': 'new-cut-zone-trigger' }[expected];
 if (targetId) {
   const target = $(targetId);
   const { outlineWidth, outlineOffset } = getComputedStyle(target);
   if (!target.classList.contains('lesson-highlight') || parseFloat(outlineWidth) + parseFloat(outlineOffset) > 0) {
     throw Error('Lesson outline can clip: ' + expected);
   }
 }
 const r=document.querySelector('.lesson-panel').getBoundingClientRect();
 if(r.left<0||r.right>innerWidth+1||r.top<0||r.bottom>innerHeight+1||!r.height)throw Error('Panel outside phone: '+expected+JSON.stringify(r));
 seen.push(expected);
 if(action)await action();
 if(ms)await wait(ms);
}
const next=()=>button('next').click();
const releaseCut=()=>{
 pointer(document,'pointercancel',0,0);
 clearHoldTimer();
 state.holdState=null;
 document.body.classList.remove('is-wiggling-armed','is-dragging-cut');
};
const reset=()=>{releaseCut();for(const d of document.querySelectorAll('dialog[open]'))d.close();add.classList.add('hidden');sheet.classList.add('hidden');};
const start=async key=>{
 reset();await wait(300);accountMenu.showModal();$('btn-open-lessons').click();
 $('lessons-dialog').querySelector('[data-close-dialog]').click();await wait(0);
 if(!accountMenu.open||$('lessons-dialog').open)throw Error('How To close did not return to Account');
 $('btn-open-lessons').click();document.querySelector('[data-lesson-key="'+key+'"]').click();await wait(30);
};
window.run=async()=>{
 seen.length=0;
 const plans={
 createCut:[['Create your first cut',next,550],['Start from a recipe',next,350],['Pick a recipe',()=>$('fixture-recipe').click(),350],['Use the recipe',next,350],['Your ingredients',next],['Cut name',next],['Starting chamber',next],['Weight and dates',next],['Create the cut',()=>{$('btn-create-cut').click()},350]],
 batchMode:[['Batch mode',next,550],['Turn on Batch mode',next,400],['Piece weights',next],['Create the batch',()=>{$('btn-create-cut').click()},350]],
 calculators:[['Calculators',next,550],['Open Calculators',next,400],['Choose a calculator',next]],
 moveCut:[['Move a cut',holdCut,420],['Switch chambers',async()=>{
   const guides=[$('edge-guide-left'),$('edge-guide-right')];
   if(guides.some(guide=>!guide.textContent||getComputedStyle(guide).display==='none'))throw Error('Both labeled edge guides must show during the hold');
   const y=$('chamber-scroll-area').getBoundingClientRect().top+35;
   pointer(document,'pointermove',innerWidth-1,y);
   if(!state.drag)throw Error('Dragging did not start after the hold');
   if(guides.some(guide=>getComputedStyle(guide).display==='none'))throw Error('Both edge guides must stay visible during the lesson drag');
   releaseCut();
   if(guides.some(guide=>getComputedStyle(guide).display!=='none'))throw Error('Edge guides remained visible after release');
   await wait(550);
   next();
 }]],
 completeCut:[['Complete a cut',()=>$('fixture-cut').click(),300],['Complete the cut',next]],
 weighIn:[['Log a weigh-in',()=>$('fixture-cut').click(),300],['Log weight',()=>$('sheet-next-weigh-in').click(),300],['Enter the weight',next]],
 };
 for(const [key,steps] of Object.entries(plans)){
  await start(key);for(const [heading,action,ms] of steps){await check(heading,action,ms);await wait(460);}
  await check('Lesson complete',next); if(title())throw Error('Done did not close '+key);
  await start(key);await check(steps[0][0],()=>button('skip').click());if(title())throw Error('Close did not work '+key);
 }
 await start('createCut');$('btn-open-add-cut').click();$('new-cut-recipe').click();$('fixture-recipe').click();$('recipe-detail-apply').click();
 if(title()!=='Your ingredients')throw Error('Rapid recipe actions lost a step');
 button('skip').click();
 await start('weighIn');$('fixture-cut').click();await wait(300);$('sheet-next-weigh-in').click();await wait(300);
 if(title()!=='Enter the weight')throw Error('Weigh-in did not reach its weight step: '+title());
 $('sheet-weigh-dialog').close();
 for(let attempt=0;attempt<25&&title()!=='Log weight';attempt++)await wait(40);
 if(title()!=='Log weight')throw Error('Closing weigh-in did not restore its previous step: '+title());
 button('skip').click();
 await start('createCut');next();button('skip').click();onboarding.startLesson('batchMode');await wait(550);
 if(title()!=='Batch mode')throw Error('stale callback advanced replay');
 button('skip').click();reset();
 document.documentElement.dataset.theme='light';
 document.body.classList.add('is-dragging-cut');
 if(getComputedStyle($('drag-complete-zone')).backgroundColor!=='rgb(228, 246, 237)')throw Error('Complete target lacks its light background');
 document.body.classList.remove('is-dragging-cut');
 const grid=$('cuts-grid');
 grid.insertAdjacentHTML('beforeend','<button class="cut-card" data-cut-id="batch-piece" data-batch-id="batch" id="fixture-batch">Fixture batch</button>');
 const batch=$('fixture-batch');
 bindCardPressGestures(batch,'batch-piece');
 const edgeY=$('chamber-scroll-area').getBoundingClientRect().top+35;
 holdCut();await wait(420);
 pointer(document,'pointermove',innerWidth-1,edgeY);
 for(let i=0;i<30&&state.activeTab==='fridge';i++)await wait(40);
 if(state.activeTab!=='fermentation')throw Error('Right edge did not switch to fermentation');
 pointer(document,'pointermove',innerWidth/2,edgeY);
 pointer(document,'pointerup',innerWidth/2,edgeY);
 if(JSON.stringify(drops.pop())!==JSON.stringify(['hang','fixture','fermentation']))throw Error('Cut did not drop into fermentation');
 state.activeTab='fridge';
 holdCut();await wait(420);
 pointer(document,'pointermove',...center(batch));
 if(!batch.classList.contains('is-drop-target'))throw Error('Batch drop target was not highlighted');
 pointer(document,'pointerup',...center(batch));
 if(JSON.stringify(drops.pop())!==JSON.stringify(['add','fixture','batch','fridge']))throw Error('Cut drop did not request batch confirmation');
 pointer(batch,'pointerdown',...center(batch));await wait(420);
 pointer(document,'pointermove',1,edgeY);
 for(let i=0;i<30&&state.activeTab==='fridge';i++)await wait(40);
 if(state.activeTab!=='curing')throw Error('Left edge did not switch to curing');
 pointer(document,'pointermove',innerWidth/2,edgeY);
 pointer(document,'pointerup',innerWidth/2,edgeY);
 if(JSON.stringify(drops.pop())!==JSON.stringify(['move','batch','fridge','curing']))throw Error('Batch drop did not request a move to curing');
 batch.remove();
 state.activeTab='fridge';
 state.suppressClickUntil=0;
 return {lessons:Object.keys(plans),steps:seen.length};
};
window.ready=true;
</script></body>`);
async function run() {
  const tempRoot = fs.realpathSync(os.tmpdir());
  const profile = fs.mkdtempSync(path.join(tempRoot, 'charcuterie-lessons-'));
  const executable = process.env.CHARCUTERIE_TEST_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
  const browser = spawn(executable, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank',
  ], { stdio: 'ignore', windowsHide: true });
  let socket;
  const server = createServer(releaseChecks.serve);
  try {
    await once(browser, 'spawn');
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const portFile = path.join(profile, 'DevToolsActivePort');
    let tab;
    for (let attempt = 0; attempt < 50 && !tab; attempt++) {
      try {
        const [port] = fs.readFileSync(portFile, 'utf8').split(/\r?\n/);
        const response = await fetch('http://127.0.0.1:' + port + '/json/list', { signal: AbortSignal.timeout(1000) });
        tab = (await response.json()).find(entry => entry.type === 'page' && entry.url === 'about:blank');
      } catch {
        // The browser may still be starting.
      }
      if (!tab) await delay(200);
    }
    assert.ok(tab, 'Browser debug tab');
    socket = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    let requestId = 0;
    const pending = new Map();
    socket.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.method === 'Runtime.exceptionThrown') {
        console.error(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
      }
      pending.get(message.id)?.(message);
    });
    async function send(method, params = {}) {
      const id = ++requestId;
      const response = new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          pending.delete(id);
          reject(new Error('Browser timed out: ' + method));
        }, 60000);
        pending.set(id, message => {
          clearTimeout(timeout);
          pending.delete(id);
          resolve(message);
        });
      });
      socket.send(JSON.stringify({ id, method, params }));
      const message = await response;
      if (message.error) throw new Error(JSON.stringify(message.error));
      return message.result;
    }
    async function evaluate(expression) {
      const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    }
    await send('Runtime.enable');
    await evaluate('document.open(); document.write(' + JSON.stringify(fixture) + '); document.close();');
    for (const width of [320, 390]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height: 760, deviceScaleFactor: 1, mobile: true });
      for (let attempt = 0; attempt < 150 && !await evaluate('window.ready'); attempt++) await delay(100);
      assert.equal(await evaluate('window.ready'), true, 'Phone lesson fixture did not load');
      const result = await evaluate('window.run()');
      assert.equal(result.lessons.length, 6);
      console.log(JSON.stringify({ width, ...result }));
    }
    await releaseChecks.run({ send, evaluate, base: 'http://127.0.0.1:' + server.address().port });
  } finally {
    server.close();
    socket?.close();
    if (browser.pid && browser.exitCode === null && browser.signalCode === null) {
      const closed = once(browser, 'exit');
      browser.kill();
      await Promise.race([closed, delay(1500)]);
    }
    assert.equal(path.dirname(fs.realpathSync(profile)), tempRoot);
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 });
  }
}
run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
