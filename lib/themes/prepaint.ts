// THE THEME BEFORE THE FIRST FRAME (28/11, Jesús: «hay flickeo cuando cambio de page, se pone su color original por unos
// milisegundos»). A full page load paints the server's HTML before React mounts the theme layer
// (`components/workspace-v2/theme/theme-backdrop.tsx`), and the home waits for the session too: for that stretch the
// person saw the workspace's own colours, or the home's orange light. This is the twin of the dark-mode script beside it
// in `app/[locale]/layout.tsx`: run inline at the top of <body>, before anything is painted, it reads the layer's own
// last answer for this page (`openlen:workspace-theme:<project>`, written by `use-workspace-theme.ts`) and marks <html>
// so `tokens.css` paints that scene as the workspace root's background, with the glass, until the layer's own <img> has
// loaded and releases it (`releaseThemePrepaint`).
//
// Only on the two pages that mount the layer — the home and /new — so no other page that wears `.workspace-v2` can be
// left with a scene nobody releases. The window: on /new the theme's twin for the person's mode is chosen as the layer
// chooses it, and the class is switched only when the theme forces it; the home is always dark (`data-fixed-window`), so
// its dark twin, and the class is never touched there. ES5, no dependencies, every failure is «no prepaint».

/** The marks on <html> while the prepaint stands. */
export const PREPAINT_ATTR = "data-theme-prepaint";
export const PREPAINT_GLASS_ATTR = "data-theme-prepaint-glass";
/** Set when the prepaint switched <html>'s `dark` class: its release gives it back if the layer did not take it over. */
export const PREPAINT_WINDOW_ATTR = "data-theme-prepaint-window";
/** The custom properties it sets on <html>. */
export const PREPAINT_PROPS = ["--theme-prepaint-scene", "--glass-tint", "--glass-opacity", "--glass-blur"] as const;

/** Mirrors `CACHE_PREFIX` of `use-workspace-theme.ts` (pinned by `prepaint.test.ts`). */
const CACHE_PREFIX = "openlen:workspace-theme:";

export const THEME_PREPAINT_SCRIPT = `(function(){try{
var m=/^\\/[a-z]{2}(\\/new)?\\/?$/.exec(location.pathname);if(!m)return;
var home=!m[1];
var read=function(k){var r=localStorage.getItem('${CACHE_PREFIX}'+k);return r?JSON.parse(r):null;};
var proj=home?null:new URLSearchParams(location.search).get('project');
var a=(proj&&read(proj))||read('');
if(!a||!a.resolved)return;
var html=document.documentElement;
var want=home||html.classList.contains('dark')?'dark':'light';
var c=a.resolved;if(c.window!==want&&a.twin&&a.twin.window===want)c=a.twin;
if(!c.sceneUrl||typeof c.sceneUrl!=='string'||c.sceneUrl.charAt(0)!=='/')return;
var reduce=false;try{reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;}catch(e){}
var src=reduce&&typeof c.stillUrl==='string'&&c.stillUrl.charAt(0)==='/'?c.stillUrl:c.sceneUrl;
var st=html.style;
st.setProperty('--theme-prepaint-scene','url("'+src.replace(/["\\\\\\n]/g,'')+'")');
html.setAttribute('${PREPAINT_ATTR}','');
var g=c.glass;
if(g&&typeof g==='object'&&typeof g.opacity==='number'&&typeof g.blur==='number'){
if(typeof g.tint==='string'&&g.tint.length<64&&!/url|[;{}<>\\\\]/i.test(g.tint))st.setProperty('--glass-tint',g.tint);
st.setProperty('--glass-opacity',String(g.opacity));st.setProperty('--glass-blur',g.blur+'px');
html.setAttribute('${PREPAINT_GLASS_ATTR}','');}
if(!home&&c.window!==want){html.classList.toggle('dark',c.window==='dark');html.setAttribute('${PREPAINT_WINDOW_ATTR}','');}
}catch(e){}})();`;
