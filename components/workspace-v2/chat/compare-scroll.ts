// BEFORE AND AFTER, SCROLLED TOGETHER. Each page runs in an opaque origin, under the bar that compares them: the dialog
// can neither read it nor leave it the wheel. So each carries this script, which says how far it scrolls and what it is
// made of, and goes where the dialog tells it.

const TYPE = "openlen-compare";
/** Elements described per page, and the length of each description. */
const MAX_PARTS = 4000;

export interface CompareReport {
  readonly max: number;
  readonly height: number;
  /** Each element of the page: what it is, and how far down. */
  readonly parts: readonly (readonly [string, number])[];
}

const SCRIPT = `<script>(function(){
var root=function(){return document.scrollingElement||document.documentElement};
function tell(){
  var r=root(),y=r.scrollTop,parts=[],all=document.body?document.body.querySelectorAll("*"):[];
  for(var i=0;i<all.length&&parts.length<${MAX_PARTS};i++){
    var e=all[i];if(/^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT)$/.test(e.tagName))continue;
    var own="";for(var n=e.firstChild;n;n=n.nextSibling)if(n.nodeType===3)own+=n.nodeValue.trim();
    var sig=[e.tagName,e.getAttribute("class")||"",e.getAttribute("style")||"",e.getAttribute("src")||"",e.getAttribute("href")||"",own].join("|");
    parts.push([sig.slice(0,400),Math.round(e.getBoundingClientRect().top+y)]);
  }
  parent.postMessage({type:"${TYPE}",max:r.scrollHeight-r.clientHeight,height:r.clientHeight,parts:parts},"*");
}
addEventListener("message",function(e){
  if(e.source!==parent||!e.data||e.data.type!=="${TYPE}")return;
  root().scrollTo({top:Number(e.data.y)||0,behavior:"instant"});
});
addEventListener("load",function(){tell();setTimeout(tell,900)});
addEventListener("resize",tell);
})()</script>`;

export const withCompareScroll = (html: string): string => html + SCRIPT;

export const scrollMessage = (y: number) => ({ type: TYPE, y });

/** What a page said; null if it is not that (the page's own code can post anything). */
export function reportFrom(data: unknown): CompareReport | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  if (d.type !== TYPE || !Number.isFinite(d.max) || !Number.isFinite(d.height) || !Array.isArray(d.parts)) return null;
  const parts = d.parts
    .slice(0, MAX_PARTS)
    .filter((p): p is [string, number] => Array.isArray(p) && typeof p[0] === "string" && Number.isFinite(p[1]));
  return { max: Math.max(0, d.max as number), height: d.height as number, parts };
}

/** Where the first change is, left a third of the way down; 0 if both are the same. */
export function firstChange(before: CompareReport, after: CompareReport): number {
  const n = Math.max(before.parts.length, after.parts.length);
  for (let i = 0; i < n; i++) {
    if (before.parts[i]?.[0] === after.parts[i]?.[0]) continue;
    const top = (after.parts[i] ?? before.parts[i])[1];
    // What already shows without moving stays.
    return top < after.height * 0.8 ? 0 : Math.max(0, top - after.height / 3);
  }
  return 0;
}
