use crate::Result;
use std::{
    mem::{size_of, zeroed},
    ptr::null_mut,
};
use windows_sys::Win32::Graphics::Gdi::*;

pub struct Bitmap {
    pub dc: HDC,
    bitmap: HBITMAP,
    original: HGDIOBJ,
    bits: *mut u8,
    len: usize,
}
impl Bitmap {
    pub fn new(w: i32, h: i32) -> Result<Self> {
        unsafe {
            if w <= 0 || h <= 0 || w > 16384 || h > 16384 || w * h > 40_000_000 {
                return Err("invalid_area");
            }
            let mut info: BITMAPINFO = zeroed();
            info.bmiHeader.biSize = size_of::<BITMAPINFOHEADER>() as u32;
            info.bmiHeader.biWidth = w;
            info.bmiHeader.biHeight = -h;
            info.bmiHeader.biPlanes = 1;
            info.bmiHeader.biBitCount = 32;
            let dc = CreateCompatibleDC(null_mut());
            if dc.is_null() {
                return Err("dc_failed");
            }
            let mut bits = null_mut();
            let bitmap = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut bits, null_mut(), 0);
            if bitmap.is_null() {
                DeleteDC(dc);
                return Err("bitmap_failed");
            }
            let original = SelectObject(dc, bitmap);
            if original.is_null() {
                DeleteObject(bitmap);
                DeleteDC(dc);
                return Err("bitmap_failed");
            }
            Ok(Self {
                dc,
                bitmap,
                original,
                bits: bits.cast(),
                len: (w * h * 4) as usize,
            })
        }
    }
    pub fn pixels(&mut self) -> &mut [u8] {
        unsafe {
            GdiFlush();
            std::slice::from_raw_parts_mut(self.bits, self.len)
        }
    }
}
impl Drop for Bitmap {
    fn drop(&mut self) {
        unsafe {
            SelectObject(self.dc, self.original);
            DeleteObject(self.bitmap);
            DeleteDC(self.dc);
        }
    }
}
