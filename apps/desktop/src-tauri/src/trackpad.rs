use std::ptr::NonNull;

use block2::RcBlock;
use objc2::MainThreadMarker;
use objc2_app_kit::{NSEvent, NSEventMask, NSEventModifierFlags, NSEventPhase};
use tauri::WebviewWindow;

pub fn install(webview: WebviewWindow) {
    let handler = RcBlock::new(move |event: NonNull<NSEvent>| {
        // AppKit から渡されたイベントはコールバックの間だけ借りる。
        let input = unsafe { event.as_ref() };
        forward(&webview, input);
        event.as_ptr()
    });
    // setup はメインスレッドで動く。モニターは終了まで AppKit が保持する。
    unsafe {
        NSEvent::addLocalMonitorForEventsMatchingMask_handler(NSEventMask::ScrollWheel, &handler)
    };
}

fn forward(webview: &WebviewWindow, input: &NSEvent) {
    if !input.momentumPhase().is_empty()
        || input
            .modifierFlags()
            .intersects(NSEventModifierFlags::Control | NSEventModifierFlags::Command)
    {
        return;
    }
    let phase = match input.phase() {
        NSEventPhase::Began => "begin",
        NSEventPhase::Changed => "move",
        NSEventPhase::Ended => "end",
        NSEventPhase::Cancelled => "cancel",
        _ => return,
    };
    let Some(window) = MainThreadMarker::new().and_then(|main| input.window(main)) else {
        return;
    };
    let Ok(main_window) = webview.ns_window() else {
        return;
    };
    if !std::ptr::eq(
        (&*window as *const objc2_app_kit::NSWindow).cast(),
        main_window,
    ) {
        return;
    }
    let Some(view) = window.contentView() else {
        return;
    };
    let bounds = view.bounds();
    if bounds.size.width <= 0.0 || bounds.size.height <= 0.0 {
        return;
    }
    let point = view.convertPoint_fromView(input.locationInWindow(), None);
    let y = (point.y - bounds.origin.y) / bounds.size.height;
    // DOM と同じ向きの差分と、左上を原点とする相対位置をまとめて渡す。
    let detail = serde_json::json!({
        "phase": phase,
        "x": (point.x - bounds.origin.x) / bounds.size.width,
        "y": if view.isFlipped() { y } else { 1.0 - y },
        "dx": -input.scrollingDeltaX(),
        "dy": -input.scrollingDeltaY(),
    });
    let _ = webview.eval(format!(
        "window.dispatchEvent(new CustomEvent('mujica-mac-trackpad', {{ detail: {detail} }}));"
    ));
}
