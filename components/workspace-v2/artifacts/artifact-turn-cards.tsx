"use client";

import {useTranslations} from "next-intl";
import {Check,ImageIcon,LayoutDashboard,Loader2,Presentation,Video,Volume2} from "lucide-react";
import {artifactIdsOfTurn} from "@/lib/workspace-v2/center-content";
import {activeStatus} from "./client";
import {useWorkspaceArtifacts} from "./workspace-artifacts";

const icons={dashboard:LayoutDashboard,slides:Presentation,image:ImageIcon,motion:Video,audio:Volume2};

/**
 * The pieces a turn made, as Claude shows an artifact in the conversation: one card each, with its live status
 * (the bell's list), and «Abrir» once it has a ready version. A piece not listed yet (the list polls) waits.
 */
export function ArtifactTurnCards({actions}:{actions:readonly {tool:string;status:string;summary?:string;valores?:string}[]|undefined}){
  const t=useTranslations("topbar.artifacts");
  const workspace=useWorkspaceArtifacts();
  if(!workspace)return null;
  const pieces=artifactIdsOfTurn(actions).map(id=>workspace.items.find(a=>a.id===id)).filter(a=>a!==undefined);
  if(!pieces.length)return null;
  return <div className="nc-list">{pieces.map(item=>{
    const Icon=icons[item.kind],working=activeStatus(item.status)||item.status==="draft",failed=["failed","needs_attention"].includes(item.status);
    return <div key={item.id} data-turn-artifact={item.id} className="nc-item nc-up">
      <span aria-hidden="true" className="nc-tile"><Icon size={17}/></span>
      <span className="nc-item-body">
        <span className="block truncate fg">{item.title}</span>
        <span className={`mt-0.5 flex items-center gap-1.5 text-[12.5px] ${failed?"nc-warn":"fg-faint"}`}>
          {working?<Loader2 size={11} className="motion-safe:animate-spin"/>:item.status==="ready"?<Check size={12}/>:null}
          {t(`kind.${item.kind}`)} · {t(`status.${item.status}`)}
        </span>
      </span>
      {item.lastReadyRevision!==null&&<button type="button" onClick={()=>workspace.open(item)} className="nc-btn nc-btn-sm shrink-0 max-md:!min-h-[34px]">{t("open")}</button>}
    </div>;
  })}</div>;
}
