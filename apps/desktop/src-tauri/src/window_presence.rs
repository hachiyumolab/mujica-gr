// アプリの窓が見えない所にあるか（最小化・ほかの仮想デスクトップ）を見張り、画面に知らせる。
// 画面はこれを見て、D.P.G.K.モードの描画だけを止める（音や、曲の切り替えの時間の計り方には触らない）。
//
// Windows の画面の部品は、最小化してもほかの仮想デスクトップへ移しても、ページを「隠れた」と扱わない。
// そのため、ここで窓の状態を調べて知らせる。Mac と Linux は、画面の部品が自分で「隠れた」と扱うので、
// 念のため最小化だけを見る。
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

/// 画面に送る合図の名前（中身は、隠れているかの真偽）
const EVENT: &str = "window-hidden";
/// 調べる間隔。仮想デスクトップの切り替えは通知が来ないので、短い間隔で調べ直す
const INTERVAL: Duration = Duration::from_millis(1500);

pub fn watch(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    std::thread::spawn(move || {
        #[cfg(windows)]
        let desktops = virtual_desktop::Manager::new();
        let mut last = false;
        loop {
            let minimized = window.is_minimized().unwrap_or(false);
            #[cfg(windows)]
            let elsewhere = desktops
                .as_ref()
                .is_some_and(|manager| !manager.on_current_desktop(&window));
            #[cfg(not(windows))]
            let elsewhere = false;
            let hidden = minimized || elsewhere;
            if hidden != last {
                last = hidden;
                let _ = window.emit(EVENT, hidden);
            }
            std::thread::sleep(INTERVAL);
        }
    });
}

#[cfg(windows)]
mod virtual_desktop {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED,
    };
    use windows::Win32::UI::Shell::{IVirtualDesktopManager, VirtualDesktopManager};

    /// Windows の仮想デスクトップの管理（この見張りのスレッドの中で作って使う）
    pub struct Manager(IVirtualDesktopManager);

    impl Manager {
        pub fn new() -> Option<Self> {
            unsafe {
                // このスレッドで COM を使えるようにする（すでに使える状態でも、そのまま進める）
                let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
                CoCreateInstance(&VirtualDesktopManager, None, CLSCTX_ALL)
                    .ok()
                    .map(Self)
            }
        }

        /// 窓が今の仮想デスクトップにあるか。調べられないときは「ある」とみなす（描画を止めすぎない）
        pub fn on_current_desktop(&self, window: &tauri::WebviewWindow) -> bool {
            let Ok(handle) = window.hwnd() else {
                return true;
            };
            let hwnd = HWND(handle.0 as _);
            unsafe { self.0.IsWindowOnCurrentVirtualDesktop(hwnd) }
                .map(|on| on.as_bool())
                .unwrap_or(true)
        }
    }
}
