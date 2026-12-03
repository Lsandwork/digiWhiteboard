import {
  DISPLAY_SYNC_OWNED_FLAG,
  TV_HARD_REFRESH_ENDPOINT,
  TV_HARD_REFRESH_OWNED_POLL_MS,
  TV_HARD_REFRESH_POLL_MS,
  TV_HARD_REFRESH_QUERY
} from "@/lib/tv-hard-refresh";

/**
 * Inline, React-independent beacon for TV internet-browser apps.
 * Polls the Hard Refresh nonce and performs a fresh same-page visit.
 * Does not mark the nonce handled until the page actually navigates (retries).
 * CAST-TV ignores older fallback values because its refresh nonce only increases.
 * Each poll aborts after 3s so a hung nonce endpoint cannot stick `busy` forever.
 *
 * While the page poller is mounted it sets DISPLAY_SYNC_OWNED_FLAG and this
 * script drops to a slow backup. Hidden documents do not poll.
 */
export const TV_HARD_REFRESH_BOOT_SCRIPT = `(function(){try{var path=location.pathname||"/";if(path.indexOf("/admin")===0||path.indexOf("/blog")===0||path.indexOf("/api")===0||path.indexOf("/ruffly")===0)return;var board=path==="/"||path.indexOf("/lobby")===0||path.indexOf("/cast")===0||path.indexOf("/staff-cast")===0||path.indexOf("/lobby-cast")===0||path.indexOf("/display")===0||path.indexOf("/boards")===0;if(!board)return;var castTv=location.hostname==="casttv.ruffops.com"||path==="/cast-tv"||path.indexOf("/cast-tv/")===0;var q=${JSON.stringify(TV_HARD_REFRESH_QUERY)};var fast=${TV_HARD_REFRESH_POLL_MS};var slow=${TV_HARD_REFRESH_OWNED_POLL_MS};var flag=${JSON.stringify(DISPLAY_SYNC_OWNED_FLAG)};try{var clean=new URL(location.href);if(clean.searchParams.has(q)){clean.searchParams.delete(q);history.replaceState(null,"",clean.pathname+clean.search+clean.hash);}}catch(e0){}var seen=null;var busy=false;function hidden(){try{return document.visibilityState==="hidden";}catch(eH){return false;}}function delay(){try{if(window[flag]===true)return slow;}catch(eD){}return fast;}function visit(){try{var url=new URL(location.href);url.searchParams.delete(q);url.searchParams.set(q,String(Date.now()));location.replace(url.toString());return;}catch(e1){}try{location.assign(location.pathname+location.search+location.hash);return;}catch(e2){}try{location.reload();}catch(e3){}}function poll(){if(hidden()||busy)return;busy=true;var ctrl=null;var timer=null;try{if(typeof AbortController!=="undefined"){ctrl=new AbortController();timer=setTimeout(function(){try{ctrl.abort()}catch(e4){}},3000);}}catch(e5){}fetch(${JSON.stringify(TV_HARD_REFRESH_ENDPOINT)},{cache:"no-store",credentials:"same-origin",signal:ctrl?ctrl.signal:undefined}).then(function(res){return res.ok?res.json():null;}).then(function(body){if(!body)return;var nonce=Number(body.nonce);if(!isFinite(nonce))return;if(seen===null){seen=nonce;return;}if(castTv?nonce>seen:nonce!==seen)visit();}).catch(function(){}).then(function(){if(timer)clearTimeout(timer);busy=false;});}function schedule(){setTimeout(function(){poll();schedule();},delay());}poll();schedule();document.addEventListener("visibilitychange",function(){if(document.visibilityState==="visible")poll();});}catch(e){}})();`;
