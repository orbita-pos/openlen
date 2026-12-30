//! The browser's engine: WebView2, inside the window and beside its own page. Made with `wry` and not through Tauri, so a page
//! never gets Tauri's way in to this app. Everything of WebView2's lives in the window's thread.

use crate::{
    browser::{Browser, Drive, Engine, Page, Spot, TabRef, TOLD},
    family::ChatRef,
};
use serde_json::Value;
use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    path::PathBuf,
    rc::Rc,
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc::{channel, Sender},
        Arc, Mutex, OnceLock, Weak,
    },
    time::Duration,
};
use tauri::{AppHandle, Manager, Url};
use webview2_com::{
    AcceleratorKeyPressedEventHandler, CallDevToolsProtocolMethodCompletedHandler,
    ClearBrowsingDataCompletedHandler, DevToolsProtocolEventReceivedEventHandler,
    DocumentTitleChangedEventHandler, HistoryChangedEventHandler,
    IsDocumentPlayingAudioChangedEventHandler, LaunchingExternalUriSchemeEventHandler,
    Microsoft::Web::WebView2::Win32::*, NavigationCompletedEventHandler,
    NavigationStartingEventHandler, ScriptDialogOpeningEventHandler, SourceChangedEventHandler,
};
use windows::core::{Interface, BOOL, HSTRING, PWSTR};
use wry::{
    dpi::{PhysicalPosition, PhysicalSize},
    NewWindowResponse, PermissionResponse, Rect, WebContext, WebView, WebViewBuilder,
    WebViewBuilderExtWindows, WebViewExtWindows,
};

/// Out of sight, a page goes on; hidden, it would stop painting and nothing could look at it.
const AWAY: i32 = -30_000;
const OPENS: Duration = Duration::from_secs(20);
/// As `wry` starts it, but with Windows' own guard against bad sites, and painting also when nobody sees it.
const ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,CalculateNativeWinOcclusion --disable-backgrounding-occluded-windows --disable-renderer-backgrounding";

type Dialog = (
    ICoreWebView2ScriptDialogOpeningEventArgs,
    ICoreWebView2Deferral,
);
thread_local! {
    static VIEWS: RefCell<HashMap<TabRef, WebView>> = RefCell::default();
    static CONTEXT: RefCell<Option<WebContext>> = const { RefCell::new(None) };
    static DIALOGS: RefCell<HashMap<u64, Dialog>> = RefCell::default();
}

#[derive(Clone)]
struct Ears {
    app: AppHandle,
    browser: Arc<OnceLock<Weak<Browser>>>,
    tab: TabRef,
}
impl Ears {
    fn browser(&self) -> Option<Arc<Browser>> {
        self.browser.get()?.upgrade()
    }
    fn may_go(&self, url: &str) -> bool {
        self.browser().is_some_and(|b| b.may_go(&self.tab, url))
    }
}

pub struct WebViews {
    app: AppHandle,
    /// Its own: never that of the person's browser, nor this window's.
    data: PathBuf,
    browser: Arc<OnceLock<Weak<Browser>>>,
    /// How big those out of sight are.
    size: Arc<Mutex<Option<(u32, u32)>>>,
}

fn text(read: impl FnOnce(*mut PWSTR) -> windows::core::Result<()>) -> String {
    let mut said = PWSTR::null();
    match read(&mut said) {
        Ok(()) => webview2_com::take_pwstr(said),
        Err(_) => String::new(),
    }
}
fn is(read: impl FnOnce(*mut BOOL) -> windows::core::Result<()>) -> bool {
    let mut said = BOOL::default();
    read(&mut said).is_ok() && said.as_bool()
}
fn web_of(tab: &TabRef) -> Option<ICoreWebView2> {
    VIEWS.with(|v| v.try_borrow().ok()?.get(tab).map(|v| v.webview()))
}

impl WebViews {
    pub fn new(app: AppHandle, data: PathBuf) -> WebViews {
        WebViews {
            app,
            data,
            browser: Arc::default(),
            size: Arc::default(),
        }
    }
    /// Where to leave the browser once it is made with this engine.
    pub fn hears(&self) -> Arc<OnceLock<Weak<Browser>>> {
        self.browser.clone()
    }

    fn on_main<T: Send + 'static>(
        &self,
        wait: Duration,
        does: impl FnOnce(Sender<Result<T, String>>) + Send + 'static,
    ) -> Result<T, String> {
        let (tells, hears) = channel();
        self.app
            .run_on_main_thread(move || does(tells))
            .map_err(|_| "The window is closing.")?;
        hears
            .recv_timeout(wait)
            .map_err(|_| "The page doesn't answer.")?
    }

    /// In the window's thread, when the app ends.
    pub fn shut() {
        let all = VIEWS.with(|v| std::mem::take(&mut *v.borrow_mut()));
        drop(all);
        CONTEXT.with(|c| c.borrow_mut().take());
    }
}

/// In the window's thread. Waiting for WebView2 lets other work of this thread in: nothing is held meanwhile.
fn build(ears: &Ears, data: PathBuf, size: (u32, u32)) -> Result<WebView, String> {
    let window = ears
        .app
        .get_webview_window("main")
        .ok_or("There is no window.")?;
    let mut context = CONTEXT
        .with(|c| c.borrow_mut().take())
        .unwrap_or_else(|| WebContext::new(Some(data)));
    let (goes, pops) = (ears.clone(), ears.clone());
    let made = WebViewBuilder::new_with_web_context(&mut context)
        .with_additional_browser_args(ARGS)
        .with_devtools(false)
        .with_general_autofill_enabled(false)
        .with_focused(false)
        .with_bounds(Rect {
            position: PhysicalPosition::new(AWAY, 0).into(),
            size: PhysicalSize::new(size.0, size.1).into(),
        })
        .with_navigation_handler(move |url| goes.may_go(&url))
        .with_new_window_req_handler(move |url, _| {
            // It goes in a tab of its own.
            let new = pops
                .browser()
                .and_then(|b| Some((b.pops(&pops.tab, &url)?, b)));
            if let Some((new, browser)) = new {
                std::thread::spawn(move || browser.wake(&new));
            }
            NewWindowResponse::Deny
        })
        .with_download_started_handler(|_, _| false)
        .with_permission_handler(|_| PermissionResponse::Deny)
        .build_as_child(&window);
    CONTEXT.with(|c| {
        c.borrow_mut().get_or_insert(context);
    });
    let view = made.map_err(|e| e.to_string())?;
    listen(ears, &view).map_err(|e| e.to_string())?;
    Ok(view)
}

fn listen(ears: &Ears, view: &WebView) -> windows::core::Result<()> {
    let web = view.webview();
    let loading = Rc::new(Cell::new(false));
    let tell = {
        let (ears, loading) = (ears.clone(), loading.clone());
        move |web: Option<ICoreWebView2>| {
            let (Some(web), Some(browser)) = (web, ears.browser()) else {
                return;
            };
            // SAFETY: WebView2 calls in the thread that made it, with places of ours to write in.
            let page = unsafe {
                Page {
                    url: text(|t| web.Source(t)),
                    title: text(|t| web.DocumentTitle(t)),
                    loading: loading.get(),
                    back: is(|t| web.CanGoBack(t)),
                    forward: is(|t| web.CanGoForward(t)),
                    sound: web
                        .cast::<ICoreWebView2_8>()
                        .is_ok_and(|w| is(|t| w.IsDocumentPlayingAudio(t))),
                    ..Page::default()
                }
            };
            browser.moved(&ears.tab, page);
        }
    };
    let mut token = 0;
    // SAFETY: all of it is called and calls back in this thread, and each handler owns what it uses.
    unsafe {
        let (t, l) = (tell.clone(), loading.clone());
        let on = NavigationStartingEventHandler::create(Box::new(move |web, _| {
            l.set(true);
            t(web);
            Ok(())
        }));
        web.add_NavigationStarting(&on, &mut token)?;
        let t = tell.clone();
        let on = NavigationCompletedEventHandler::create(Box::new(move |web, _| {
            loading.set(false);
            t(web);
            Ok(())
        }));
        web.add_NavigationCompleted(&on, &mut token)?;
        let t = tell.clone();
        let on = SourceChangedEventHandler::create(Box::new(move |web, _| {
            t(web);
            Ok(())
        }));
        web.add_SourceChanged(&on, &mut token)?;
        let t = tell.clone();
        let on = HistoryChangedEventHandler::create(Box::new(move |web, _| {
            t(web);
            Ok(())
        }));
        web.add_HistoryChanged(&on, &mut token)?;
        let t = tell.clone();
        let on = IsDocumentPlayingAudioChangedEventHandler::create(Box::new(move |web, _| {
            t(web);
            Ok(())
        }));
        web.cast::<ICoreWebView2_8>()?
            .add_IsDocumentPlayingAudioChanged(&on, &mut token)?;
        let on = DocumentTitleChangedEventHandler::create(Box::new(move |web, _| {
            tell(web);
            Ok(())
        }));
        web.add_DocumentTitleChanged(&on, &mut token)?;

        for name in TOLD {
            let ears = ears.clone();
            let on = DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, args| {
                let said = args.map(|a| text(|t| a.ParameterObjectAsJson(t)));
                let said = said.and_then(|s| serde_json::from_str::<Value>(&s).ok());
                if let (Some(said), Some(browser)) = (said, ears.browser()) {
                    browser.heard(&ears.tab, name, &said);
                }
                Ok(())
            }));
            let receiver = web.GetDevToolsProtocolEventReceiver(&HSTRING::from(name))?;
            receiver.add_DevToolsProtocolEventReceived(&on, &mut token)?;
        }

        web.Settings()?.SetAreDefaultScriptDialogsEnabled(false)?;
        let its = ears.clone();
        let on = ScriptDialogOpeningEventHandler::create(Box::new(move |_, args| {
            args.map_or(Ok(()), |args| dialog(&its, args))
        }));
        web.add_ScriptDialogOpening(&on, &mut token)?;
        // With the keyboard in the page, the window doesn't hear its own keys.
        let its = ears.clone();
        let on = AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let (mut kind, mut key) = (COREWEBVIEW2_KEY_EVENT_KIND::default(), 0);
            args.KeyEventKind(&mut kind)?;
            args.VirtualKey(&mut key)?;
            if kind != COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN {
                return Ok(());
            }
            let Some(browser) = its.browser() else {
                return Ok(());
            };
            if key == u32::from(b'S') && control(true) {
                args.SetHandled(true)?;
                browser.wants_to_point(&its.tab.chat);
            }
            // The bar is the window's: the keyboard goes back to it.
            let window = || {
                if let Some(window) = its.app.get_webview_window("main") {
                    let own: &tauri::Webview = window.as_ref();
                    let _ = own.set_focus();
                }
            };
            if key == u32::from(b'L') && control(false) {
                args.SetHandled(true)?;
                window();
                browser.wants_to_write(&its.tab.chat);
            }
            let tabs = match key as u8 {
                b'T' if control(false) => Drive::New,
                b'T' if control(true) => Drive::Reopen,
                b'W' if control(false) => Drive::Shut { tab: None },
                b'\t' if control(false) => Drive::Turn { back: false },
                b'\t' if control(true) => Drive::Turn { back: true },
                _ => return Ok(()),
            };
            args.SetHandled(true)?;
            if matches!(tabs, Drive::New) {
                window();
            }
            let chat = its.tab.chat.clone();
            std::thread::spawn(move || browser.pressed(&chat, tabs));
            Ok(())
        }));
        view.controller()
            .add_AcceleratorKeyPressed(&on, &mut token)?;
        // A page doesn't start programs.
        let on = LaunchingExternalUriSchemeEventHandler::create(Box::new(|_, args| {
            args.map_or(Ok(()), |a| a.SetCancel(true))
        }));
        web.cast::<ICoreWebView2_18>()?
            .add_LaunchingExternalUriScheme(&on, &mut token)?;
    }
    Ok(())
}

/// Control is down, with Shift or without it, and Alt isn't.
fn control(shift: bool) -> bool {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        GetKeyState, VK_CONTROL, VK_MENU, VK_SHIFT,
    };
    // SAFETY: it only asks.
    let down = |key: u16| unsafe { GetKeyState(i32::from(key)) } < 0;
    down(VK_CONTROL) && down(VK_SHIFT) == shift && !down(VK_MENU)
}

/// What a page says or asks in a window of its own: the person answers it, or nobody if an agent is at it.
unsafe fn dialog(
    ears: &Ears,
    args: ICoreWebView2ScriptDialogOpeningEventArgs,
) -> windows::core::Result<()> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let mut kind = COREWEBVIEW2_SCRIPT_DIALOG_KIND::default();
    args.Kind(&mut kind)?;
    let (says, from) = (text(|t| args.Message(t)), text(|t| args.Uri(t)));
    let name = match kind {
        COREWEBVIEW2_SCRIPT_DIALOG_KIND_ALERT => "alert",
        COREWEBVIEW2_SCRIPT_DIALOG_KIND_CONFIRM => "confirm",
        COREWEBVIEW2_SCRIPT_DIALOG_KIND_PROMPT => "prompt",
        // Whoever leaves a page wants to leave it.
        _ => return args.Accept(),
    };
    if name == "prompt" {
        let first = text(|t| args.DefaultText(t));
        args.SetResultText(&HSTRING::from(first))?;
    }
    let answered = ears
        .browser()
        .is_none_or(|b| b.dialog(&ears.tab, name, &says));
    if answered {
        return args.Accept();
    }
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    let later = args.GetDeferral()?;
    DIALOGS.with(|d| d.borrow_mut().insert(id, (args, later)));
    let app = ears.app.clone();
    std::thread::spawn(move || {
        let host = Url::parse(&from).ok();
        let host = host.and_then(|u| Some(u.host_str()?.to_owned()));
        let buttons = if name == "alert" {
            rfd::MessageButtons::Ok
        } else {
            rfd::MessageButtons::OkCancel
        };
        let mut asks = rfd::MessageDialog::new()
            .set_title(host.unwrap_or_else(|| "Len Desktop".into()))
            .set_description(says)
            .set_buttons(buttons);
        if let Some(window) = app.get_webview_window("main") {
            asks = asks.set_parent(&window);
        }
        let yes = asks.show() == rfd::MessageDialogResult::Ok;
        let _ = app.run_on_main_thread(move || {
            let kept = DIALOGS.with(|d| d.borrow_mut().remove(&id));
            if let Some((args, later)) = kept {
                // SAFETY: back in the thread that made them.
                unsafe {
                    if yes {
                        let _ = args.Accept();
                    }
                    let _ = later.Complete();
                }
            }
        });
    });
    Ok(())
}

fn away(view: &WebView, size: (u32, u32)) {
    let _ = view.set_bounds(Rect {
        position: PhysicalPosition::new(AWAY, 0).into(),
        size: PhysicalSize::new(size.0, size.1).into(),
    });
}
fn usual(app: &AppHandle) -> (u32, u32) {
    let ratio = app
        .get_webview_window("main")
        .and_then(|w| w.scale_factor().ok())
        .unwrap_or(1.0);
    ((1280.0 * ratio) as u32, (800.0 * ratio) as u32)
}

impl Engine for WebViews {
    fn open(&self, tab: &TabRef) -> Result<(), String> {
        let ears = Ears {
            app: self.app.clone(),
            browser: self.browser.clone(),
            tab: tab.clone(),
        };
        let data = self.data.clone();
        let size = *self.size.lock().unwrap();
        self.on_main(OPENS, move |done| {
            let size = size.unwrap_or_else(|| usual(&ears.app));
            let made = build(&ears, data, size).map(|view| {
                let old = VIEWS.with(|v| v.borrow_mut().insert(ears.tab, view));
                drop(old);
            });
            let _ = done.send(made);
        })
    }

    fn close(&self, tab: &TabRef) {
        let tab = tab.clone();
        let _ = self.app.run_on_main_thread(move || {
            let old = VIEWS.with(|v| v.borrow_mut().remove(&tab));
            drop(old);
        });
    }

    fn cdp(
        &self,
        tab: &TabRef,
        method: &str,
        params: Value,
        wait: Duration,
    ) -> Result<Value, String> {
        let (tab, method, params) = (tab.clone(), HSTRING::from(method), params.to_string());
        self.on_main(wait, move |done| {
            let Some(web) = web_of(&tab) else {
                let _ = done.send(Err("The page is closed.".into()));
                return;
            };
            let failed = done.clone();
            let on =
                CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |how, said| {
                    let said = match how {
                        Ok(()) => serde_json::from_str(&said).map_err(|e| e.to_string()),
                        Err(e) => Err(if said.is_empty() { e.message() } else { said }),
                    };
                    let _ = done.send(said);
                    Ok(())
                }));
            // SAFETY: in the thread that made it; the texts are copied before it comes back.
            let asked =
                unsafe { web.CallDevToolsProtocolMethod(&method, &HSTRING::from(params), &on) };
            if let Err(e) = asked {
                let _ = failed.send(Err(e.message()));
            }
        })
    }

    fn place(&self, seen: Option<(&TabRef, Spot)>) {
        let seen = seen.map(|(tab, spot)| (tab.clone(), spot));
        if let Some((_, spot)) = &seen {
            let size = (spot.width.max(1.0) as u32, spot.height.max(1.0) as u32);
            *self.size.lock().unwrap() = Some(size);
        }
        let size = *self.size.lock().unwrap();
        let app = self.app.clone();
        let _ = self.app.run_on_main_thread(move || {
            let size = size.unwrap_or_else(|| usual(&app));
            VIEWS.with(|views| {
                let Ok(views) = views.try_borrow() else {
                    return;
                };
                for (tab, view) in views.iter() {
                    match &seen {
                        Some((c, spot)) if c == tab => {
                            let _ = view.set_bounds(Rect {
                                position: PhysicalPosition::new(spot.x as i32, spot.y as i32)
                                    .into(),
                                size: PhysicalSize::new(size.0, size.1).into(),
                            });
                            on_top(view);
                        }
                        _ => away(view, size),
                    }
                }
            });
        });
    }

    fn mute(&self, tab: &TabRef, on: bool) {
        let tab = tab.clone();
        let _ = self.app.run_on_main_thread(move || {
            let web = web_of(&tab).and_then(|w| w.cast::<ICoreWebView2_8>().ok());
            if let Some(web) = web {
                // SAFETY: in the thread that made it.
                let _ = unsafe { web.SetIsMuted(on) };
            }
        });
    }

    fn clear(&self) -> Result<(), String> {
        let tab = TabRef {
            chat: ChatRef {
                of: crate::commands::Who::Claude,
                id: "\0clearing".into(),
            },
            id: 0,
        };
        self.open(&tab)?;
        let its = tab.clone();
        let done = self.on_main(OPENS, move |done| {
            let failed = done.clone();
            let on = ClearBrowsingDataCompletedHandler::create(Box::new(move |how| {
                let _ = done.send(how.map_err(|e| e.message()));
                Ok(())
            }));
            // SAFETY: in the thread that made it.
            let asked = web_of(&its).map(|web| unsafe {
                web.cast::<ICoreWebView2_13>()?
                    .Profile()?
                    .cast::<ICoreWebView2Profile2>()?
                    .ClearBrowsingDataAll(&on)
            });
            if !matches!(asked, Some(Ok(()))) {
                let _ = failed.send(Err("It couldn't be cleared.".into()));
            }
        });
        self.close(&tab);
        done
    }
}

/// Over the window's own page, without taking the keyboard from it.
fn on_top(view: &WebView) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, HWND_TOP, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
    };
    // SAFETY: the view's window is alive while the view is.
    unsafe {
        SetWindowPos(
            view.hwnd().0,
            HWND_TOP,
            0,
            0,
            0,
            0,
            SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE,
        );
    }
}
