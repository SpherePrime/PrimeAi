use crate::{draw, frame::Area, overlay::Window, Result};
use serde_json::json;
use std::{
    ptr::null_mut,
    thread,
    time::{Duration, Instant},
};
use windows_sys::Win32::UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*};

pub struct Prompt {
    pub id: u64,
    pub area: Area,
    pub x: f64,
    pub y: f64,
    pub timeout: u64,
}

pub struct Pending {
    id: u64,
    deadline: Instant,
    approve: i32,
    deny: i32,
    window: Window,
}

pub fn pressed(key: u16) -> bool {
    unsafe { GetAsyncKeyState(key as i32) < 0 }
}

impl Pending {
    pub fn show(p: Prompt, serial: i32, dpi: u32) -> Result<Self> {
        let (x, y) = p.area.map(p.x, p.y)?;
        let unit = |v: i32| v * dpi as i32 / 96;
        let w = unit(490);
        let h = unit(108);
        let left = (x - w / 2).clamp(p.area.left, p.area.left + (p.area.w - w).max(0));
        let above = y > p.area.top + p.area.h / 2;
        let top = if above {
            y - h + unit(26)
        } else {
            y - unit(26)
        };
        let area = Area {
            left,
            top,
            w,
            h,
            ..Default::default()
        };
        let image = draw::prompt(area, x - left, y - top, above, dpi)?;
        let window = Window::new()?;
        window.show(area, &image)?;
        let approve = serial * 2 + 2;
        let deny = approve + 1;
        unsafe {
            let flags = MOD_CONTROL | MOD_ALT | MOD_NOREPEAT;
            if pressed(VK_RETURN)
                || pressed(VK_BACK)
                || RegisterHotKey(null_mut(), approve, flags, VK_RETURN as u32) == 0
            {
                return Err("confirmation_busy");
            }
            if RegisterHotKey(null_mut(), deny, flags, VK_BACK as u32) == 0 {
                UnregisterHotKey(null_mut(), approve);
                return Err("confirmation_busy");
            }
        }
        Ok(Self {
            id: p.id,
            deadline: Instant::now() + Duration::from_millis(p.timeout.min(15000)),
            approve,
            deny,
            window,
        })
    }
    pub fn expired(&self) -> bool {
        Instant::now() >= self.deadline
    }
    pub fn matches(&self, id: i32) -> bool {
        id == self.approve || id == self.deny
    }
    pub fn finish(self, key: i32) {
        unsafe {
            UnregisterHotKey(null_mut(), self.approve);
            UnregisterHotKey(null_mut(), self.deny);
            ShowWindow(self.window.0, SW_HIDE);
        }
        let allow = key == self.approve && !self.expired();
        let id = self.id;
        thread::spawn(move || {
            let released = || ![VK_CONTROL, VK_MENU, VK_RETURN].into_iter().any(pressed);
            if allow {
                for _ in 0..100 {
                    if released() {
                        break;
                    }
                    thread::sleep(Duration::from_millis(10));
                }
            }
            crate::respond(
                id,
                Ok(json!({"allow":allow&&released()&&Instant::now()<self.deadline})),
            );
        });
    }
}

pub struct Offer {
    frame: u64,
    x: f64,
    y: f64,
    expires: Instant,
}
impl Offer {
    pub fn new(frame: u64, x: f64, y: f64, timeout: u64) -> Self {
        Self {
            frame,
            x,
            y,
            expires: Instant::now() + Duration::from_millis(timeout.min(15000)),
        }
    }
    pub fn matches(self, frame: u64, x: f64, y: f64) -> bool {
        self.frame == frame && self.x == x && self.y == y && Instant::now() < self.expires
    }
}
