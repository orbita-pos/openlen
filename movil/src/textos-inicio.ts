// THE PHONE AS GEMINI (spec local 2026-11-28-movil-como-gemini): the home's top bar, the side menu, the page's own
// screen and the empty chat's suggestions, in the 10 languages (namespace `movil.inicio`).
import type { Idioma } from "./config";

const es = {
  abrirMenu: "Abrir el menú",
  cerrarMenu: "Cerrar el menú",
  cuenta: "Tu cuenta",
  conQuien: "Con quién hablas",
  lenEn: "Len · {page}",
  tusPaginas: "Tus páginas",
  agentes: "Agentes",
  volverAlChat: "Volver al chat",
  saludo: "¿Qué hacemos hoy, {name}?",
  saludoSinNombre: "¿Qué hacemos hoy?",
  sugCambiarPagina: "Cambia algo de mi página",
  sugCambiarPaginaTexto: "Quiero cambiar algo de mi página: ",
  sugClientes: "¿Qué me escribieron mis clientes?",
  sugCrearAgente: "Crear un agente",
};
type Texts = Record<keyof typeof es, string>;

export const textosInicio: Record<Idioma, Texts> = {
  es,
  en: { abrirMenu: "Open the menu", cerrarMenu: "Close the menu", cuenta: "Your account", conQuien: "Who you're talking to", lenEn: "Len · {page}", tusPaginas: "Your pages", agentes: "Agents", volverAlChat: "Back to the chat", saludo: "What are we doing today, {name}?", saludoSinNombre: "What are we doing today?", sugCambiarPagina: "Change something on my page", sugCambiarPaginaTexto: "I want to change something on my page: ", sugClientes: "What did my customers write to me?", sugCrearAgente: "Create an agent" },
  pt: { abrirMenu: "Abrir o menu", cerrarMenu: "Fechar o menu", cuenta: "Sua conta", conQuien: "Com quem você fala", lenEn: "Len · {page}", tusPaginas: "Suas páginas", agentes: "Agentes", volverAlChat: "Voltar ao chat", saludo: "O que vamos fazer hoje, {name}?", saludoSinNombre: "O que vamos fazer hoje?", sugCambiarPagina: "Mude algo na minha página", sugCambiarPaginaTexto: "Quero mudar algo na minha página: ", sugClientes: "O que meus clientes me escreveram?", sugCrearAgente: "Criar um agente" },
  fr: { abrirMenu: "Ouvrir le menu", cerrarMenu: "Fermer le menu", cuenta: "Votre compte", conQuien: "À qui vous parlez", lenEn: "Len · {page}", tusPaginas: "Vos pages", agentes: "Agents", volverAlChat: "Retour au chat", saludo: "On fait quoi aujourd’hui, {name} ?", saludoSinNombre: "On fait quoi aujourd’hui ?", sugCambiarPagina: "Change quelque chose sur ma page", sugCambiarPaginaTexto: "Je veux changer quelque chose sur ma page : ", sugClientes: "Qu’est-ce que mes clients m’ont écrit ?", sugCrearAgente: "Créer un agent" },
  de: { abrirMenu: "Menü öffnen", cerrarMenu: "Menü schließen", cuenta: "Dein Konto", conQuien: "Mit wem du sprichst", lenEn: "Len · {page}", tusPaginas: "Deine Seiten", agentes: "Agenten", volverAlChat: "Zurück zum Chat", saludo: "Was machen wir heute, {name}?", saludoSinNombre: "Was machen wir heute?", sugCambiarPagina: "Ändere etwas an meiner Seite", sugCambiarPaginaTexto: "Ich möchte etwas an meiner Seite ändern: ", sugClientes: "Was haben mir meine Kunden geschrieben?", sugCrearAgente: "Einen Agenten erstellen" },
  it: { abrirMenu: "Apri il menu", cerrarMenu: "Chiudi il menu", cuenta: "Il tuo account", conQuien: "Con chi parli", lenEn: "Len · {page}", tusPaginas: "Le tue pagine", agentes: "Agenti", volverAlChat: "Torna alla chat", saludo: "Cosa facciamo oggi, {name}?", saludoSinNombre: "Cosa facciamo oggi?", sugCambiarPagina: "Cambia qualcosa nella mia pagina", sugCambiarPaginaTexto: "Voglio cambiare qualcosa nella mia pagina: ", sugClientes: "Cosa mi hanno scritto i miei clienti?", sugCrearAgente: "Crea un agente" },
  ja: { abrirMenu: "メニューを開く", cerrarMenu: "メニューを閉じる", cuenta: "アカウント", conQuien: "話す相手", lenEn: "Len · {page}", tusPaginas: "あなたのページ", agentes: "エージェント", volverAlChat: "チャットに戻る", saludo: "{name}さん、今日は何をしましょう？", saludoSinNombre: "今日は何をしましょう？", sugCambiarPagina: "ページの一部を変える", sugCambiarPaginaTexto: "ページのここを変えたい：", sugClientes: "お客さんから何が届いた？", sugCrearAgente: "エージェントを作る" },
  ko: { abrirMenu: "메뉴 열기", cerrarMenu: "메뉴 닫기", cuenta: "내 계정", conQuien: "대화 상대", lenEn: "Len · {page}", tusPaginas: "내 페이지", agentes: "에이전트", volverAlChat: "채팅으로 돌아가기", saludo: "{name}님, 오늘은 뭘 할까요?", saludoSinNombre: "오늘은 뭘 할까요?", sugCambiarPagina: "내 페이지의 뭔가를 바꿔 줘", sugCambiarPaginaTexto: "내 페이지에서 바꾸고 싶은 게 있어요: ", sugClientes: "고객들이 뭐라고 보냈어?", sugCrearAgente: "에이전트 만들기" },
  zh: { abrirMenu: "打开菜单", cerrarMenu: "关闭菜单", cuenta: "你的账户", conQuien: "和谁聊", lenEn: "Len · {page}", tusPaginas: "你的页面", agentes: "智能体", volverAlChat: "回到聊天", saludo: "{name}，今天做什么？", saludoSinNombre: "今天做什么？", sugCambiarPagina: "改一下我的页面", sugCambiarPaginaTexto: "我想改一下我的页面：", sugClientes: "客户给我写了什么？", sugCrearAgente: "创建一个智能体" },
  nl: { abrirMenu: "Menu openen", cerrarMenu: "Menu sluiten", cuenta: "Je account", conQuien: "Met wie je praat", lenEn: "Len · {page}", tusPaginas: "Je pagina's", agentes: "Agents", volverAlChat: "Terug naar de chat", saludo: "Wat gaan we vandaag doen, {name}?", saludoSinNombre: "Wat gaan we vandaag doen?", sugCambiarPagina: "Verander iets op mijn pagina", sugCambiarPaginaTexto: "Ik wil iets op mijn pagina veranderen: ", sugClientes: "Wat hebben mijn klanten me geschreven?", sugCrearAgente: "Een agent maken" },
};
