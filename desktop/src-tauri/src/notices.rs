//! Windows' notices: one per chat, that says it finished or waits for the person. When there is one and what it says is the
//! page's to decide (`desktop/src/notices.ts`); here they are shown, taken back, and it is told which was pressed.

/// As Claude Code's: what doesn't fit isn't read at a glance either.
const LONG: usize = 160;

/// One line, without what would draw something else than what it says.
pub fn plain(text: &str) -> String {
    let unseen = |c: char| {
        c.is_control()
            || matches!(c, '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{2069}' | '\u{feff}')
    };
    // Enough of it: a command may be a whole file.
    let some: String = text
        .chars()
        .take(LONG * 8)
        .map(|c| if unseen(c) { ' ' } else { c })
        .collect();
    let line = some.split_whitespace().collect::<Vec<_>>().join(" ");
    if line.chars().count() <= LONG {
        return line;
    }
    let cut: String = line.chars().take(LONG - 1).collect();
    format!("{}…", cut.trim_end())
}

#[cfg(not(windows))]
pub use none::Notices;
#[cfg(windows)]
pub use windows_notices::{document, Notices};

#[cfg(windows)]
mod windows_notices {
    use super::plain;
    use std::{
        collections::HashMap,
        sync::{Arc, Mutex},
    };
    use windows::{
        core::{Result, HSTRING},
        Data::Xml::Dom::XmlDocument,
        Foundation::TypedEventHandler,
        UI::Notifications::{NotificationSetting, ToastNotification, ToastNotificationManager},
    };

    const GROUP: &str = "chats";
    /// Windows takes no longer names.
    const NAME: usize = 64;

    /// What it says is put in as text, never as XML.
    pub fn document(title: &str, body: &str, quiet: bool) -> Result<XmlDocument> {
        let audio = if quiet {
            r#"<audio silent="true"/>"#
        } else {
            ""
        };
        let document = XmlDocument::new()?;
        document.LoadXml(&HSTRING::from(format!(
            r#"<toast><visual><binding template="ToastGeneric"><text/><text/></binding></visual>{audio}</toast>"#
        )))?;
        let texts = document.GetElementsByTagName(&HSTRING::from("text"))?;
        for (n, text) in [title, body].into_iter().enumerate() {
            let text = document.CreateTextNode(&HSTRING::from(plain(text)))?;
            texts.Item(n as u32)?.AppendChild(&text)?;
        }
        Ok(document)
    }

    pub struct Notices {
        /// How Windows knows the app: the installer writes it in its shortcut.
        app: HSTRING,
        pressed: Arc<dyn Fn(&str) + Send + Sync>,
        /// Kept while they can be pressed: letting go of one, nobody hears it.
        shown: Mutex<HashMap<String, ToastNotification>>,
    }

    impl Notices {
        pub fn new(app: &str, pressed: impl Fn(&str) + Send + Sync + 'static) -> Notices {
            Notices {
                app: HSTRING::from(app),
                pressed: Arc::new(pressed),
                shown: Mutex::default(),
            }
        }

        /// In the place of the one that chat had. False: Windows doesn't show them.
        pub fn show(&self, id: &str, title: &str, body: &str, quiet: bool) -> bool {
            id.encode_utf16().count() <= NAME && self.put(id, title, body, quiet).unwrap_or(false)
        }

        fn put(&self, id: &str, title: &str, body: &str, quiet: bool) -> Result<bool> {
            let windows = ToastNotificationManager::CreateToastNotifierWithId(&self.app)?;
            // Of an app that has never shown one, Windows says it doesn't know it.
            let new = windows.Setting().is_err();
            if !new && windows.Setting()? != NotificationSetting::Enabled {
                return Ok(false);
            }
            let notice =
                ToastNotification::CreateToastNotification(&document(title, body, quiet)?)?;
            notice.SetTag(&HSTRING::from(id))?;
            notice.SetGroup(&HSTRING::from(GROUP))?;
            let (pressed, whose) = (self.pressed.clone(), id.to_owned());
            notice.Activated(&TypedEventHandler::new(move |_, _| {
                pressed(&whose);
                Ok(())
            }))?;
            let mut shown = self.shown.lock().unwrap();
            windows.Show(&notice)?;
            shown.insert(id.to_owned(), notice);
            Ok(windows.Setting().is_ok())
        }

        pub fn drop(&self, id: &str) {
            let mut shown = self.shown.lock().unwrap();
            if shown.remove(id).is_none() {
                return;
            }
            if let Ok(history) = ToastNotificationManager::History() {
                let (tag, group) = (HSTRING::from(id), HSTRING::from(GROUP));
                let _ = history.RemoveGroupedTagWithId(&tag, &group, &self.app);
            }
        }

        /// Also those that were left if the app didn't close well.
        pub fn clear(&self) {
            self.shown.lock().unwrap().clear();
            if let Ok(history) = ToastNotificationManager::History() {
                let _ = history.ClearWithId(&self.app);
            }
        }
    }
}

#[cfg(not(windows))]
mod none {
    pub struct Notices;
    impl Notices {
        pub fn new(_app: &str, _pressed: impl Fn(&str) + Send + Sync + 'static) -> Notices {
            Notices
        }
        pub fn show(&self, _id: &str, _title: &str, _body: &str, _quiet: bool) -> bool {
            false
        }
        pub fn drop(&self, _id: &str) {}
        pub fn clear(&self) {}
    }
}
