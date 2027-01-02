use crate::{
    capture,
    frame::{grey, same, Frame},
    Result,
};
use serde::Deserialize;
use std::mem::{size_of, zeroed};
use windows_sys::Win32::{
    Foundation::*,
    UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
};

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
pub enum Action {
    Click { x: f64, y: f64 },
    Scroll { x: f64, y: f64, delta: i32 },
}

pub fn execute(frame: Frame, id: u64, action: Action) -> Result<()> {
    let a = frame.area;
    let verify = || frame.check(id, capture::area(a.active, Some((a.window, a.pid)))?);
    verify()?;
    let (x, y, delta) = match action {
        Action::Click { x, y } => (x, y, None),
        Action::Scroll { x, y, delta } if (1..=3).contains(&delta.unsigned_abs()) => {
            (x, y, Some(delta))
        }
        _ => return Err("invalid_action"),
    };
    let (x, y) = a.map(x, y)?;
    let (w, h) = a.size();
    let mut image = capture::read(a)?;
    if !same(&frame.grey, &grey(image.pixels(), w, h)) {
        return Err("stale_frame");
    }
    unsafe {
        let target = || GetAncestor(WindowFromPoint(POINT { x, y }), GA_ROOT);
        let hwnd = target();
        if hwnd.is_null() || hwnd as isize != a.window {
            return Err("target_changed");
        }
        verify()?;
        if [
            VK_CONTROL, VK_MENU, VK_SHIFT, VK_LWIN, VK_RWIN, VK_LBUTTON, VK_RBUTTON,
        ]
        .iter()
        .any(|key| GetAsyncKeyState(*key as i32) < 0)
        {
            return Err("input_busy");
        }
        if SetCursorPos(x, y) == 0 {
            return Err("input_failed");
        }
        let mut point = zeroed();
        if GetCursorPos(&mut point) == 0 || point.x != x || point.y != y || target() != hwnd {
            return Err("target_changed");
        }
        verify()?;
        let mouse = |flags, data| INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 {
                mi: MOUSEINPUT {
                    dwFlags: flags,
                    mouseData: data,
                    ..zeroed()
                },
            },
        };
        let events = if let Some(delta) = delta {
            vec![mouse(MOUSEEVENTF_WHEEL, (delta * 120) as u32)]
        } else {
            vec![mouse(MOUSEEVENTF_LEFTDOWN, 0), mouse(MOUSEEVENTF_LEFTUP, 0)]
        };
        if SendInput(
            events.len() as u32,
            events.as_ptr(),
            size_of::<INPUT>() as i32,
        ) != events.len() as u32
        {
            return Err("input_failed");
        }
    }
    Ok(())
}
