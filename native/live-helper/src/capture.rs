use crate::{bitmap::Bitmap, frame::Area, Result};
use std::{
    mem::{size_of, zeroed},
    ptr::null_mut,
};
use windows_sys::Win32::{
    Foundation::*,
    Graphics::{Dwm::*, Gdi::*},
    Storage::Xps::PrintWindow,
    UI::WindowsAndMessaging::*,
};

pub fn area(active: bool, bound: Option<(isize, u32)>) -> Result<Area> {
    unsafe {
        let hwnd = GetForegroundWindow();
        let mut pid = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        let mut a = Area {
            window: hwnd as isize,
            pid,
            active,
            ..Default::default()
        };
        if !active {
            a.w = GetSystemMetrics(SM_CXSCREEN);
            a.h = GetSystemMetrics(SM_CYSCREEN);
        } else {
            if pid == 0
                || IsIconic(hwnd) != 0
                || IsWindowVisible(hwnd) == 0
                || bound.is_some_and(|b| b != (a.window, pid))
            {
                return Err("window_inactive");
            }
            let mut outer: RECT = zeroed();
            if GetWindowRect(hwnd, &mut outer) == 0 {
                return Err("window_unavailable");
            }
            let mut visible: RECT = zeroed();
            if DwmGetWindowAttribute(
                hwnd,
                DWMWA_EXTENDED_FRAME_BOUNDS as u32,
                (&mut visible as *mut RECT).cast(),
                size_of::<RECT>() as u32,
            ) != 0
            {
                visible = outer;
            }
            let x = GetSystemMetrics(SM_XVIRTUALSCREEN);
            let y = GetSystemMetrics(SM_YVIRTUALSCREEN);
            a.left = visible.left.max(outer.left).max(x);
            a.top = visible.top.max(outer.top).max(y);
            a.w = visible
                .right
                .min(outer.right)
                .min(x + GetSystemMetrics(SM_CXVIRTUALSCREEN))
                - a.left;
            a.h = visible
                .bottom
                .min(outer.bottom)
                .min(y + GetSystemMetrics(SM_CYVIRTUALSCREEN))
                - a.top;
            a.crop_x = a.left - outer.left;
            a.crop_y = a.top - outer.top;
            a.full_w = outer.right - outer.left;
            a.full_h = outer.bottom - outer.top;
        }
        if a.w < 1 || a.h < 1 {
            return Err("invalid_area");
        }
        Ok(a)
    }
}

pub fn read(a: Area) -> Result<Bitmap> {
    unsafe {
        let (w, h) = a.size();
        let output = Bitmap::new(w, h)?;
        SetStretchBltMode(output.dc, HALFTONE);
        SetBrushOrgEx(output.dc, 0, 0, null_mut());
        let ok = if a.active {
            let mut source = Bitmap::new(a.full_w, a.full_h)?;
            if ![2, 0].into_iter().any(|flags| {
                PrintWindow(a.window as HWND, source.dc, flags) != 0 && has_content(&mut source)
            }) {
                return Err("capture_failed");
            }
            StretchBlt(
                output.dc, 0, 0, w, h, source.dc, a.crop_x, a.crop_y, a.w, a.h, SRCCOPY,
            )
        } else {
            let dc = GetDC(null_mut());
            if dc.is_null() {
                return Err("capture_failed");
            }
            let ok = StretchBlt(output.dc, 0, 0, w, h, dc, a.left, a.top, a.w, a.h, SRCCOPY);
            ReleaseDC(null_mut(), dc);
            ok
        };
        if ok == 0 {
            return Err("capture_failed");
        }
        Ok(output)
    }
}

fn has_content(image: &mut Bitmap) -> bool {
    image
        .pixels()
        .as_chunks::<4>()
        .0
        .iter()
        .any(|pixel| pixel[0] | pixel[1] | pixel[2] != 0)
}
