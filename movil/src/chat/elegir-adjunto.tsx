import { useEffect, useRef, useState } from "react";
import { useTranslations } from "use-intl";
import { useAtras } from "../atras";
import { Icono } from "../iconos";
import { ACEPTAR_ARCHIVOS, validarArchivos } from "./archivos";
import { camaraNativa, tomarFoto } from "./camara";
import { MAX_FOTOS } from "./foto";
import "./adjuntos.css";

/** `cantidad`: files already above the field; `fotosPuestas`: photos already above it (up to MAX_FOTOS). */
export function ElegirAdjunto({disabled,cantidad,fotosPuestas=0,onFotos,onArchivos,onError}:{disabled:boolean;cantidad:number;fotosPuestas?:number;onFotos:(fs:Blob[])=>void;onArchivos:(fs:File[])=>void;onError:(error:string|null)=>void}) {
  const t=useTranslations("movil.adjuntos");
  const [menu,setMenu]=useState(false);
  const camara=useRef<HTMLInputElement>(null),fotos=useRef<HTMLInputElement>(null),archivos=useRef<HTMLInputElement>(null);
  const boton=useRef<HTMLButtonElement>(null),dialogo=useRef<HTMLDivElement>(null);
  useAtras(menu,()=>setMenu(false));
  useEffect(()=>{if(disabled)setMenu(false)},[disabled]);
  useEffect(()=>{
    if(!menu)return;
    const origen=boton.current;
    dialogo.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({preventScroll:true});
    return ()=>{if(origen?.isConnected)origen.focus({preventScroll:true})};
  },[menu]);
  const elegir=(input:HTMLInputElement|null)=>{setMenu(false);input?.click()};
  const fotos_=(el:HTMLInputElement)=>{
    const fs=Array.from(el.files??[]);el.value="";if(!fs.length)return;
    const caben=Math.max(0,MAX_FOTOS-fotosPuestas);
    onError(fs.length>caben?"fotosCantidad":null);
    if(caben)onFotos(fs.slice(0,caben));
  };
  // On the phone the camera is Capacitor's (camara.ts): it survives Android closing the app and shrinks the photo itself.
  // If it can't open, the WebView's own picker, as before.
  const camaraDelTelefono=()=>{
    setMenu(false);
    if(fotosPuestas>=MAX_FOTOS){onError("fotosCantidad");return}
    void tomarFoto().then(b=>{if(b){onError(null);onFotos([b])}},()=>camara.current?.click());
  };
  const llenas=fotosPuestas>=MAX_FOTOS;
  return <span className="app-elegir-adjunto" data-no-deslizar>
    <input ref={camara} hidden type="file" accept="image/*" capture="environment" data-origen="camara" onChange={e=>fotos_(e.currentTarget)}/>
    <input ref={fotos} hidden type="file" accept="image/*" multiple data-origen="fotos" onChange={e=>fotos_(e.currentTarget)}/>
    <input ref={archivos} hidden type="file" accept={ACEPTAR_ARCHIVOS} multiple data-origen="archivos" onChange={e=>{
      const fs=Array.from(e.currentTarget.files??[]);e.currentTarget.value="";if(!fs.length)return;
      const error=validarArchivos(fs,cantidad);onError(error);if(!error)onArchivos(fs);
    }}/>
    <button ref={boton} className="ch-plus" type="button" aria-label={t("adjuntar")} aria-haspopup="dialog" aria-expanded={menu} disabled={disabled} onClick={()=>setMenu(m=>!m)}><Icono nombre="plus"/></button>
    {menu&&<>
      <div className="app-adjunto-fondo" aria-hidden="true" onPointerDown={()=>setMenu(false)}/>
      <div ref={dialogo} role="dialog" aria-modal="true" aria-label={t("adjuntar")} className="app-adjunto-menu" onKeyDown={e=>{
        if(e.key==="Escape"){e.preventDefault();e.stopPropagation();setMenu(false)}
        if(e.key==="Tab"){
          const bs=[...(dialogo.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')??[])],i=bs.indexOf(document.activeElement as HTMLButtonElement);
          if(e.shiftKey&&i===0){e.preventDefault();bs.at(-1)?.focus()}else if(!e.shiftKey&&i===bs.length-1){e.preventDefault();bs[0]?.focus()}
        }
      }}>
        <button type="button" disabled={llenas} onClick={()=>camaraNativa()?camaraDelTelefono():elegir(camara.current)}>{t("camara")}</button>
        <button type="button" disabled={llenas} onClick={()=>elegir(fotos.current)}>{t("fotos")}</button>
        <button type="button" onClick={()=>elegir(archivos.current)}>{t("archivos")}</button>
        <p>{t("limite")}</p><button type="button" className="app-adjunto-cancelar" onClick={()=>setMenu(false)}>{t("cancelar")}</button>
      </div>
    </>}
  </span>;
}
