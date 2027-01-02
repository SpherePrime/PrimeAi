use crate::{
    bitmap::Bitmap,
    draw::{self, Shape},
    frame::Area,
    Result,
};
use std::{
    mem::zeroed,
    ptr::null_mut,
    sync::mpsc::{self, SyncSender},
    thread,
    time::{Duration, Instant},
};
use windows_sys::{
    w,
    Win32::{
        Foundation::*,
        Graphics::Gdi::*,
        UI::{HiDpi::*, Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
    },
};

pub struct Window(pub HWND);
impl Drop for Window {
    fn drop(&mut self) {
        unsafe {
            DestroyWindow(self.0);
        }
    }
}
impl Window {
    pub fn new() -> Result<Self> {
        unsafe {
            let hwnd = CreateWindowExW(
                WS_EX_LAYERED
                    | WS_EX_TRANSPARENT
                    | WS_EX_TOPMOST
                    | WS_EX_NOACTIVATE
                    | WS_EX_TOOLWINDOW,
                w!("STATIC"),
                w!("PrimeAI Live"),
                WS_POPUP,
                0,
                0,
                1,
                1,
                null_mut(),
                null_mut(),
                null_mut(),
                null_mut(),
            );
            if hwnd.is_null() {
                return Err("overlay_failed");
            }
            let window = Self(hwnd);
            if SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE) == 0 {
                return Err("exclusion_failed");
            }
            Ok(window)
        }
    }
    pub fn show(&self, a: Area, bitmap: &Bitmap) -> Result<()> {
        unsafe {
            let blend = BLENDFUNCTION {
                BlendOp: AC_SRC_OVER as u8,
                BlendFlags: 0,
                SourceConstantAlpha: 255,
                AlphaFormat: AC_SRC_ALPHA as u8,
            };
            if UpdateLayeredWindow(
                self.0,
                null_mut(),
                &POINT {
                    x: a.left,
                    y: a.top,
                },
                &SIZE { cx: a.w, cy: a.h },
                bitmap.dc,
                &POINT { x: 0, y: 0 },
                0,
                &blend,
                ULW_ALPHA,
            ) == 0
            {
                return Err("overlay_failed");
            }
            ShowWindow(self.0, SW_SHOWNOACTIVATE);
            Ok(())
        }
    }
}

pub struct Drawing {
    pub area: Area,
    pub shapes: Vec<Shape>,
    pub duration: u64,
}
use crate::confirm::{pressed, Pending, Prompt};
pub enum Command {
    Draw(Drawing),
    Clear,
    Confirm(Prompt),
}
type Packet = (Command, SyncSender<Result<()>>);
pub struct Overlay(SyncSender<Packet>);
impl Overlay {
    pub fn start() -> Result<Self> {
        let (ready, rx) = mpsc::sync_channel(0);
        let (tx, requests) = mpsc::sync_channel::<Packet>(0);
        thread::spawn(move || unsafe {
            let Ok(badge) = Window::new() else { return };
            let Ok(canvas) = Window::new() else { return };
            let registered = RegisterHotKey(
                null_mut(),
                1,
                MOD_CONTROL | MOD_ALT | MOD_NOREPEAT,
                VK_ESCAPE as u32,
            ) != 0;
            let dpi = GetDpiForWindow(badge.0).max(96);
            let w = (230 * dpi / 96) as i32;
            let h = (36 * dpi / 96) as i32;
            let Ok(image) = draw::badge(w, h) else { return };
            let location = Area {
                left: GetSystemMetrics(SM_CXSCREEN) - w - 12,
                top: 12,
                w,
                h,
                ..Default::default()
            };
            if badge.show(location, &image).is_err() {
                return;
            }
            if ready.send(()).is_err() {
                return;
            }
            let mut deadline = None;
            let mut pending: Option<Pending> = None;
            let mut serial = 0;
            loop {
                if pressed(VK_CONTROL) && pressed(VK_MENU) && pressed(VK_ESCAPE) {
                    std::process::exit(0)
                }
                if pending.as_ref().is_some_and(Pending::expired) {
                    if let Some(active) = pending.take() {
                        active.finish(0);
                    }
                }
                let mut msg = zeroed();
                while PeekMessageW(&mut msg, null_mut(), 0, 0, PM_REMOVE) != 0 {
                    if msg.message == WM_HOTKEY && msg.wParam != 1 {
                        let key = msg.wParam as i32;
                        if pending.as_ref().is_some_and(|p| p.matches(key)) {
                            if let Some(active) = pending.take() {
                                active.finish(key);
                            }
                        }
                        continue;
                    }
                    if msg.message == WM_HOTKEY || msg.message == WM_QUIT {
                        std::process::exit(0)
                    }
                    TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
                if deadline.is_some_and(|t| Instant::now() >= t) {
                    ShowWindow(canvas.0, SW_HIDE);
                    deadline = None;
                }
                match requests.recv_timeout(Duration::from_millis(12)) {
                    Ok((request, response)) => {
                        if let Some(active) = pending.take() {
                            active.finish(0);
                        }
                        if let Command::Confirm(prompt) = request {
                            serial = (serial + 1) % 20000;
                            let result =
                                Pending::show(prompt, serial, dpi).map(|p| pending = Some(p));
                            if response.send(result).is_err() {
                                break;
                            }
                            continue;
                        }
                        ShowWindow(canvas.0, SW_HIDE);
                        deadline = None;
                        let result = if let Command::Draw(d) = request {
                            let dpi = if d.area.active {
                                GetDpiForWindow(d.area.window as HWND)
                            } else {
                                dpi
                            };
                            draw::render(d.area, &d.shapes, dpi)
                                .and_then(|image| canvas.show(d.area, &image))
                                .map(|_| {
                                    deadline = Some(
                                        Instant::now()
                                            + Duration::from_millis(d.duration.clamp(1, 60000)),
                                    );
                                    SetWindowPos(
                                        badge.0,
                                        HWND_TOPMOST,
                                        0,
                                        0,
                                        0,
                                        0,
                                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                                    );
                                })
                        } else {
                            Ok(())
                        };
                        if response.send(result).is_err() {
                            break;
                        }
                    }
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                    Err(mpsc::RecvTimeoutError::Timeout) => {}
                }
            }
            if registered {
                UnregisterHotKey(null_mut(), 1);
            }
        });
        rx.recv().map_err(|_| "safety_unavailable")?;
        Ok(Self(tx))
    }
    pub fn update(&self, drawing: Command) -> Result<()> {
        let (tx, rx) = mpsc::sync_channel(0);
        self.0.send((drawing, tx)).map_err(|_| "overlay_failed")?;
        rx.recv().map_err(|_| "overlay_failed")?
    }
}
