"use strict";
const $=(id)=>document.getElementById(id),message=$("message"),box=$("status"),install=$("install"),start=$("start"),dbbox=$("dbbox"),info=$("platform-info");
function setBusy(busy){install.disabled=busy;start.disabled=busy}
function say(text,kind){message.textContent=text;box.className="status"+(kind?" "+kind:"")}
function showError(error){say(error?.message||String(error),"bad")}
async function refresh(){try{const s=await window.rawaq.status();info.textContent=`Desktop · ${s.platform} · ${s.arch}`;
install.classList.add("hidden");start.classList.add("hidden");dbbox.classList.add("hidden");
if(s.web&&s.api){say("Your local platform is running.","ok");start.textContent="Open workspace";start.classList.remove("hidden")}
else if(s.cli){say("The platform is installed but not running.");start.textContent="Start platform";start.classList.remove("hidden")}
else if(s.bootstrapAvailable){say("The platform is not installed yet. Enter your PostgreSQL address to install it.");dbbox.classList.remove("hidden");install.classList.remove("hidden");install.disabled=false}
else{say("Install Node.js 22 or newer (npm included), then reopen this app.","bad")}
}catch(error){showError(error)}}
install.addEventListener("click",async()=>{setBusy(true);say("Installing, verifying and starting the platform…");try{await window.rawaq.installAndStart({databaseUrl:$("dburl").value,admin:$("dbadmin").checked});$("dburl").value="";await window.rawaq.openWeb()}catch(error){showError(error)}finally{setBusy(false);await refresh()}});
start.addEventListener("click",async()=>{if(start.textContent==="Open workspace")return window.rawaq.openWeb().catch(showError);setBusy(true);say("Starting the platform…");try{await window.rawaq.start();await window.rawaq.openWeb()}catch(error){showError(error)}finally{setBusy(false);await refresh()}});
refresh();
