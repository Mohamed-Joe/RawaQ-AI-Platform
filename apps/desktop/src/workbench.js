"use strict";
// Around the chat: agents and skills, message tools, the right side panel, the menu and back/forward.
const short=(t)=>{const d=new Date(t);return d.toDateString()===new Date().toDateString()?d.toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"}):d.toLocaleDateString([],{day:"numeric",month:"short"})};
const when=(t)=>new Date(t).toLocaleString([],{dateStyle:"medium",timeStyle:"short"});

// ---- message tools
function metaRow(m){const r=el("div","meta"),copy=()=>navigator.clipboard.writeText(m.content).catch(()=>note("Could not copy."));
r.append(ib("copy","Copy",copy));
if(m.role==="assistant"){r.append(ib("speak","Read aloud",()=>speak(m.content,true)));
const marks=[["like","Good answer","up"],["dislike","Bad answer","down"]].map(([name,title,value])=>{const b=ib(name,title,()=>{m.rating=m.rating===value?"":value;marks.forEach(([x,v])=>{x.classList.toggle("on",m.rating===v);x.setAttribute("aria-pressed",m.rating===v)});persist(true)});b.classList.toggle("on",m.rating===value);b.setAttribute("aria-pressed",m.rating===value);return[b,value]});r.append(...marks.map(([b])=>b))}
r.append(ib("retry",m.role==="user"?"Send this again":"Retry: ask the same again",()=>retry(m)));
if(m.at){const t=el("time","",short(m.at));t.title=when(m.at);t.dateTime=new Date(m.at).toISOString();r.append(t)}
if(m.role==="assistant"&&(m.model||m.agent))r.append(el("span","",[m.agent,m.model].filter(Boolean).join(" · ")));
return r}
function retry(m){if(busy)return;const c=active();if(!c)return;const at=c.messages.indexOf(m),mine=m.role==="user"?m:c.messages.slice(0,at).reverse().find((x)=>x.role==="user");if(!mine)return;view("chat");ask(mine.content,mine.attachments||[])}
function retryLast(){const c=active(),mine=c&&[...c.messages].reverse().find((x)=>x.role==="user");if(mine)retry(mine);else note("There is no message to send again yet.")}

// ---- agents and skills. A project keeps its own choice, so its chats all work the same way.
let library={agents:[],skills:[],error:""},loading=null;
const loadLibrary=(again)=>{if(again||!loading)loading=window.rawaq.library().then((l)=>{library=l;return l}).catch((e)=>{loading=null;library={agents:[],skills:[],error:clean(e)};return library});return loading};
const holder=(c)=>(c&&project(c.projectId))||c;
const choiceOf=(c)=>({agent:holder(c)?.agent??store.settings.agent??"auto",skills:holder(c)?.skills??[]});
function suggest(text){let best=null,score=0;for(const a of library.agents){if(!a.words)continue;const hits=String(text).match(new RegExp(a.words,"gi"))?.length??0;if(hits>score){best=a;score=hits}}return best}
async function working(c,text){const pick=choiceOf(c);if(pick.agent!=="off"||pick.skills.length)await loadLibrary();
const a=pick.agent==="off"?null:pick.agent==="auto"?suggest(text):library.agents.find((x)=>x.key===pick.agent);
if(a===undefined)note(`The agent '${pick.agent}' is not available now. This message goes without it.`);
const skills=pick.skills.map((k)=>library.skills.find((s)=>s.key===k)).filter(Boolean);
return{agent:a?.name||"",model:c.model==="auto"&&a?.mode==="quality"?"auto:quality":c.model,system:[a?`You are working as the agent "${a.name}".\n${a.instructions}`:"",...skills.map((s)=>`Skill "${s.name}":\n${s.instructions}`)].filter(Boolean).join("\n\n").slice(0,16000)}}
function drawAgentChip(){const pick=choiceOf(active()),a=library.agents.find((x)=>x.key===pick.agent),name=pick.agent==="auto"?"Auto agent":pick.agent==="off"?"No agent":a?.name||pick.agent;$("agent-chip").textContent=`${name}${pick.skills.length?` +${pick.skills.length}`:""} ▾`}
function saveChoice(patch){const c=active()||newChat(),h=holder(c);Object.assign(h,patch);if(patch.agent!==undefined&&h===c)store.settings.agent=patch.agent;persist(true);drawAgentChip();if(panelName==="agent")drawPanel()}
async function newAgent(name){if(!name)return note("Use: /agent new <name>");try{const made=await window.rawaq.createAgent(name);await loadLibrary(true);const a=library.agents.find((x)=>x.name===made);if(a)saveChoice({agent:a.key});note(`Agent "${made}" is created and chosen.`)}catch(e){note(clean(e))}}
async function makeMedia(kind,prompt){if(!prompt)return note(`Use: /${kind} <what to make>`);if(!await confirmBox({title:`Make this ${kind}?`,text:"It is a paid run on your provider account and counts against your monthly limit.",ok:"Make it"}))return;if(!ready&&!(await boot()))return;note("Working…");try{const made=await window.rawaq.media(kind,prompt);note(`Done with ${made.model} · $${made.cost}\n${made.outputs.join("\n")}`)}catch(e){note(clean(e))}}
async function chooseAgent(arg){if(arg==="new"||arg?.startsWith("new "))return newAgent(arg.slice(3).trim());if(!arg)return openPanel("agent");await loadLibrary();const q=arg.toLowerCase(),a=["auto","off"].includes(q)?{key:q,name:q}:(library.agents.find((x)=>x.key===q||x.name.toLowerCase()===q)??library.agents.find((x)=>x.name.toLowerCase().includes(q)));if(!a)return note(`No agent called '${arg}'.`);saveChoice({agent:a.key});note(`Agent: ${a.name}.`)}
async function chooseSkill(arg){if(!arg)return openPanel("agent");await loadLibrary();const q=arg.toLowerCase(),s=(library.skills.find((x)=>x.key===q||x.name.toLowerCase()===q)??library.skills.find((x)=>x.name.toLowerCase().includes(q)));if(!s)return note(`No skill called '${arg}'. ${library.error}`);const on=choiceOf(active()).skills;saveChoice({skills:on.includes(s.key)?on.filter((k)=>k!==s.key):[...on,s.key].slice(-6)});note(`Skill ${s.name} is ${on.includes(s.key)?"off":"on"}.`)}

// ---- right side panel
let panelName="";
const PANELS={share:"Share",agent:"Agent and skills",files:"Files",info:"Details"};
const markRail=()=>["share","agent","files","info"].forEach((n)=>$("rail-"+n).classList.toggle("on",panelName===n));
function closePanel(){panelName="";$("panel").classList.add("hidden");markRail()}
function openPanel(name){if(paneOpen())showBrowser(false);panelName=name;$("panel").classList.remove("hidden");$("panel-title").textContent=PANELS[name];markRail();drawPanel()}
const markdown=(c)=>`# ${c.title}\n\n${c.messages.filter((m)=>m.role!=="event").map((m)=>`## ${m.role==="user"?"You":"RawaQ AI"}${m.at?` (${when(m.at)})`:""}\n\n${m.content}${(m.attachments||[]).map((a)=>`\n\n_Attached: ${a.name}_`).join("")}`).join("\n\n")}\n`;
const choice=(title,sub,on,tag,fn)=>{const b=el("button","choice"+(on?" on":"")),d=el("span");b.type="button";b.setAttribute("aria-pressed",on);d.append(el("b","",title),el("small","",sub));b.append(d);if(tag)b.append(el("em","",tag));b.addEventListener("click",fn);return b};
function drawPanel(){const box=$("panel-body"),c=active(),name=panelName;if(!name)return;box.textContent="";
if(name==="share"){const has=c&&real(c);box.append(el("p","hint",has?`"${c.title}" stays on this computer. Nothing is published.`:"Send a message first, then share the chat."));
if(has){const done=(b,t)=>{const was=b.textContent;b.textContent=t;setTimeout(()=>{b.textContent=was},1500)};const all=button("Copy the whole chat",()=>navigator.clipboard.writeText(markdown(c)).then(()=>done(all,"Copied")).catch(()=>note("Could not copy.")),"primary");const last=[...c.messages].reverse().find((m)=>m.role==="assistant");const one=button("Copy the last answer",()=>navigator.clipboard.writeText(last.content).then(()=>done(one,"Copied")).catch(()=>note("Could not copy.")));one.disabled=!last;box.append(all,one,button("Save as a Markdown file",()=>window.rawaq.saveFile(c.title,markdown(c)).then((ok)=>{if(ok)tell("Chat saved")}).catch((e)=>tell("Could not save",clean(e)))))}}
if(name==="agent"){const pick=choiceOf(c),p=c&&project(c.projectId),q=el("input");q.type="search";q.placeholder="Find an agent or a skill";q.dir="auto";const list=el("div");list.id="agent-list";list.style.display="contents";
const n=el("input");n.placeholder="New agent: type its name, then press Enter";n.dir="auto";n.maxLength=60;n.addEventListener("keydown",(e)=>{if(e.key==="Enter"&&n.value.trim()){e.preventDefault();newAgent(n.value.trim())}});
box.append(el("p","hint",p?`This choice applies to every chat of the project "${p.name}".`:"This choice applies to this chat."),n,q,list);
const draw=()=>{const f=q.value.toLowerCase(),has=(x)=>`${x.name} ${x.description} ${x.key}`.toLowerCase().includes(f);list.textContent="";list.append(el("h3","","Agent"));
[["auto","Auto","Picks a built-in agent from what you ask"],["off","No agent","Answer without extra instructions"]].forEach(([k,t,d])=>list.append(choice(t,d,pick.agent===k,"",()=>saveChoice({agent:k}))));
library.agents.filter(has).forEach((a)=>list.append(choice(a.name,a.description,pick.agent===a.key,a.source,()=>saveChoice({agent:a.key}))));
list.append(el("h3","",`Skills (${library.skills.length})`));library.skills.filter(has).forEach((s)=>list.append(choice(s.name,s.description||s.key,pick.skills.includes(s.key),s.source.toLowerCase(),()=>chooseSkill(s.key))));
if(library.error)list.append(el("p","hint",library.error));list.append(button("Reload",()=>loadLibrary(true).then(()=>drawPanel())),button("Create or edit in the web console",()=>consoleOpen("/agents")))};
q.addEventListener("input",draw);draw();if(!loading)loadLibrary().then(()=>{drawAgentChip();if(panelName==="agent")drawPanel()})}
if(name==="files"){const files=(c?.messages||[]).flatMap((m)=>(m.attachments||[]).map((a)=>({a,at:m.at})));
box.append(el("p","hint","PDF, Word, Excel, PowerPoint, text, code, pictures, audio and video. Each file is checked before it is read."),button("Add files",()=>$("f-doc").click(),"primary"),button("Add pictures or videos",()=>$("f-media").click()),button("Add a folder",addFolder),el("h3","",`In this chat (${files.length})`));
files.forEach(({a,at})=>box.append(row(a.name,`${a.kind}${at?` · ${when(at)}`:""}`)));if(!files.length)box.append(el("p","hint","No files yet."))}
if(name==="info"){const msgs=(c?.messages||[]).filter((m)=>m.role!=="event"),p=c&&project(c.projectId),rated=(v)=>msgs.filter((m)=>m.rating===v).length;
[["Title",c?.title||""],["Project",p?.name||"None"],["Model",label(c?.model||"auto")],["Messages",String(msgs.length)],["Started",msgs[0]?.at?when(msgs[0].at):"Not yet"],["Last activity",msgs.length?when(c.updated):"Not yet"],["Ratings",`${rated("up")} good, ${rated("down")} bad`]].forEach(([k,v])=>box.append(row(k,v)))}}
["share","agent","files","info"].forEach((n)=>$("rail-"+n).addEventListener("click",()=>panelName===n?closePanel():openPanel(n)));
$("panel-close").addEventListener("click",closePanel);$("agent-chip").addEventListener("click",()=>openPanel("agent"));

// ---- back and forward
const trail=[];let at=-1,walking=false;
const arrows=()=>{$("go-back").disabled=at<=0;$("go-forward").disabled=at>=trail.length-1};
const showView=view;
view=function(name){showView(name);if(!walking){const here={view:name,chat:store.activeId,project:projectId,section};const last=trail[at];if(!last||last.view!==name||(name==="chat"&&last.chat!==here.chat)||(name==="project"&&last.project!==here.project)){trail.splice(at+1);trail.push(here);if(trail.length>50)trail.shift();at=trail.length-1}}arrows();drawAgentChip();if(panelName)drawPanel()};
function travel(step){if(busy)return;let next=at+step;
while(trail[next]&&((trail[next].view==="chat"&&!store.chats.some((c)=>c.id===trail[next].chat))||(trail[next].view==="project"&&!project(trail[next].project))))next+=step;
const t=trail[next];if(!t)return;at=next;walking=true;
if(t.view==="chat"){store.activeId=t.chat;pending=[];drawChips();drawChat();view("chat")}else if(t.view==="project")openProject(t.project);else if(t.view==="projects"){drawProjects();view("projects")}else if(t.view==="settings"){section=t.section;openSettings()}else{view("search");drawResults()}
walking=false;arrows()}
$("go-back").addEventListener("click",()=>travel(-1));$("go-forward").addEventListener("click",()=>travel(1));

// ---- menu
const toggleSide=()=>side($("side").classList.contains("hidden"),true);
const win=(a)=>()=>window.rawaq.windowAction(a);
const ACTIONS={new:()=>startChat(),project:askProject,attach:()=>{view("chat");$("f-doc").click()},media:()=>{view("chat");$("f-media").click()},folder:()=>{view("chat");addFolder()},save:()=>openPanel("share"),export:()=>openSettings("Data"),quit:win("quit"),
undo:win("undo"),redo:win("redo"),cut:win("cut"),copy:win("copy"),paste:win("paste"),selectAll:win("selectAll"),find:()=>$("nav-search").click(),retry:retryLast,
sidebar:toggleSide,browser:()=>$("nav-browser").click(),agent:()=>openPanel("agent"),files:()=>openPanel("files"),details:()=>openPanel("info"),theme:()=>$("theme-toggle").click(),zoomin:win("zoomin"),zoomout:win("zoomout"),zoomreset:win("zoomreset"),fullscreen:win("fullscreen"),
back:()=>travel(-1),forward:()=>travel(1),chat:()=>view("chat"),projects:()=>$("nav-projects").click(),settings:()=>openSettings(),console:()=>consoleOpen(),
minimize:win("minimize"),maximize:win("maximize"),close:win("close"),help:()=>openSettings("Commands"),about:()=>openSettings("About")};
const MENUS=[["File",[["new","New chat","Ctrl+N"],["project","New project"],null,["attach","Attach documents","Ctrl+O"],["media","Attach pictures or videos"],["folder","Attach a folder"],null,["save","Share or save chat","Ctrl+S"],["export","Export data"],null,["quit","Quit","Ctrl+Q"]]],
["Edit",[["undo","Undo","Ctrl+Z"],["redo","Redo","Ctrl+Shift+Z"],null,["cut","Cut","Ctrl+X"],["copy","Copy","Ctrl+C"],["paste","Paste","Ctrl+V"],["selectAll","Select all","Ctrl+A"],null,["find","Search chats","Ctrl+K"],["retry","Retry last message"]]],
["View",[["sidebar","Show or hide sidebar","Ctrl+B"],["browser","Browser","Ctrl+Shift+B"],["agent","Agent and skills"],["files","Files"],["details","Chat details"],null,["theme","Light or dark"],["zoomin","Zoom in"],["zoomout","Zoom out"],["zoomreset","Actual size"],["fullscreen","Full screen","F11"]]],
["Go",[["back","Back","Alt+Left"],["forward","Forward","Alt+Right"],null,["chat","Chat"],["projects","Projects","Ctrl+P"],["settings","Settings","Ctrl+,"],["console","Web console"]]],
["Window",[["minimize","Minimize"],["maximize","Maximize or restore"],["close","Close window","Ctrl+W"]]],
["Help",[["help","Commands","F1"],["about","About"]]]];
const closeBar=()=>{document.querySelectorAll(".mb-pop").forEach((p)=>p.classList.add("hidden"));document.querySelectorAll(".mb>button").forEach((b)=>b.setAttribute("aria-expanded","false"));placeBrowser()};
MENUS.forEach(([title,items])=>{const wrap=el("div","mb"),top=el("button","",title),pop=el("div","mb-pop hidden");top.type="button";top.setAttribute("aria-haspopup","menu");top.setAttribute("aria-expanded","false");pop.setAttribute("role","menu");
const openThis=()=>{closeBar();pop.classList.remove("hidden");top.setAttribute("aria-expanded","true");pop.querySelectorAll("button").forEach((b)=>{if(b.dataset.id==="back")b.disabled=at<=0;if(b.dataset.id==="forward")b.disabled=at>=trail.length-1});placeBrowser()};
// mousedown is cancelled so the text field keeps the focus and Cut, Copy and Paste act on it.
wrap.addEventListener("mousedown",(e)=>e.preventDefault());
top.addEventListener("click",(e)=>{e.stopPropagation();if(pop.classList.contains("hidden"))openThis();else closeBar()});
top.addEventListener("mouseenter",()=>{if(document.querySelector(".mb-pop:not(.hidden)")&&pop.classList.contains("hidden"))openThis()});
items.forEach((x)=>{if(!x)return pop.append(el("hr"));const b=el("button");b.type="button";b.dataset.id=x[0];b.setAttribute("role","menuitem");b.append(el("span","",x[1]),el("kbd","",x[2]||""));b.addEventListener("click",(e)=>{e.stopPropagation();closeBar();ACTIONS[x[0]]()});pop.append(b)});
wrap.append(top,pop);$("menubar").append(wrap)});
document.addEventListener("click",closeBar);
document.addEventListener("keydown",(e)=>{if(e.key==="Escape")closeBar()});
window.rawaq.onMenu?.((id)=>{if(!document.querySelector("dialog[open]"))ACTIONS[id]?.()});

drawAgentChip();loadLibrary().then(()=>{drawAgentChip();if(panelName==="agent")drawPanel()});
